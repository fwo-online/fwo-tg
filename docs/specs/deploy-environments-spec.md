# Спецификация: Test & Prod окружения, CI/CD деплой и автоматические миграции

## 1. Цель и мотивация

Сейчас выкатка обновлений требует ручных действий на сервере: после сборки образов в GitHub Actions нужно самостоятельно заходить на сервер, запускать миграции и обновлять контейнеры через `docker compose pull && docker compose up -d`.

Цель спецификации — организовать единый, воспроизводимый и безопасный процесс доставки изменений из GitHub:

1. **Build Once, Deploy Everywhere** — образы `fwo-backend` и `fwo-ui` собираются один раз с неизменяемым тегом коммита (`sha-<short>`).
2. **Автодеплой на `test`** — после прохождения CI (`lint`, `test`) и сборки образов новая версия автоматически выкатывается в `test`-окружение вместе с миграциями.
3. **Продвижение на `prod` по подтверждению человека** — через встроенный механизм **GitHub Environments (Required reviewers)** пайплайн ставится на паузу; после проверки `test` человек нажимает *Approve and deploy* в GitHub UI, и **тот же самый образ** выкатывается на `prod`.
4. **Автоматические идемпотентные миграции БД** — миграции выполняются до переключения контейнеров приложения; при ошибке миграции деплой прерывается, а старая версия остаётся работать.
5. **Безопасность прод-данных** — перед применением миграций на `prod` автоматически создаётся бэкап MongoDB (`mongodump`) с ротацией.
6. **Простой откат (Rollback)** — возможность вручную задеплоить любой предыдущий `IMAGE_TAG` через `workflow_dispatch`.

### Вне скоупа (Non-goals)

- Настройка системного reverse proxy (Nginx / Caddy) и SSL-сертификатов на хосте (описывается только контракт портов/доменов).
- Миграция на Kubernetes / Docker Swarm.
- Автоматический откат данных БД при откате кода (откат данных при необходимости выполняется из сохранённого `mongodump`).

---

## 2. Архитектура пайплайна

```mermaid
flowchart TD
    A["push в master / workflow_dispatch"] --> B["buildAndLint (lint + test)"]
    B --> C["mergeChangelog (только push в master)"]
    B --> D["buildImages (fwo-backend + fwo-ui, тег sha-XXXXXXX)"]
    D --> E["deployTest (environment: test)"]
    E --> F{"Ручное подтверждение<br/>GitHub Environment: prod"}
    F -->|Approve| G["deployProd (environment: prod)"]
    G --> G1["mongodump бэкап"]
    G1 --> G2["docker compose pull (sha-XXXXXXX)"]
    G2 --> G3["docker compose run --rm server bun run migrate"]
    G3 --> G4["docker compose up -d --remove-orphans"]
```

### Поведение по событиям

| Событие | Что выполняется |
|---|---|
| `pull_request` в `master` | Только `buildAndLint` (образы не пушатся, деплой не запускается). |
| `push` в `master` | `buildAndLint` → `mergeChangelog` → `buildImages` → `deployTest` → *(пауза на аппрув)* → `deployProd`. |
| `workflow_dispatch` | Ручной запуск с параметрами: `image_tag` (опционально — если указан, шаг `buildImages` пропускается и деплоится существующий тег) и `target` (`test-and-prod` \| `test-only` \| `prod-only`). |

> **Примечание по `mergeChangelog`:** чтобы коммит `docs(changelog): update CHANGELOG.md` не запускал лишний цикл деплоя, `GITHUB_TOKEN` по умолчанию не триггерит новые workflow runs, а `buildImages` формирует актуальный `CHANGELOG.md` тем же скриптом `bun run changelog:merge` (как уже сделано в `main.yml`).

---

## 3. Образы и тегирование (GHCR)

Единые имена репозиториев образов для обоих окружений:

- `ghcr.io/cathd/fwo-backend`
- `ghcr.io/cathd/fwo-ui`

Теги при сборке коммита `<sha>` (первые 7 символов — `<short_sha>`):

- `sha-<short_sha>` — **основной неизменяемый тег**, который передаётся в `deployTest` и `deployProd`.
- `latest` — обновляется при сборке с `master`.

Старые раздельные образы `fwo-ui-test` / `fwo-backend-test` упраздняются: `test` и `prod` используют один и тот же артефакт `sha-<short_sha>`.

---

## 4. Runtime-конфигурация фронтенда (`fwo-ui`)

Сейчас клиент использует две переменные окружения:
- `VITE_API_URL` (`client/src/lib/api.ts`)
- `VITE_CHANNEL_URL` (`client/src/routes/(app)/lobby/arena/+page.svelte`)

Так как `test` и `prod` имеют разные домены API и разные Telegram-каналы, но должны использовать **один и тот же образ `fwo-ui`**, конфигурация передаётся в runtime:

1. В `containers/Dockerfile.frontend` добавляется entrypoint-скрипт `/docker-entrypoint.d/40-fwo-config.sh` (официальный механизм `nginx:stable-alpine-slim`).
2. При старте контейнера скрипт генерирует `/usr/share/nginx/html/config.js`:
   ```js
   window.__FWO_CONFIG__ = {
     VITE_API_URL: "...",
     VITE_CHANNEL_URL: "..."
   };
   ```
   значения берутся из env-переменных контейнера `ui` (из `.env` соответствующего окружения).
3. В `client/src/app.html` подключается `<script src="/config.js"></script>` до основного бандла.
4. В клиенте добавляется хелпер `client/src/lib/config.ts`:
   ```ts
   export function getRuntimeEnv(key: 'VITE_API_URL' | 'VITE_CHANNEL_URL'): string | undefined {
     return window.__FWO_CONFIG__?.[key] || import.meta.env[key];
   }
   ```
   При локальной разработке (`bun run dev`) `config.js` отсутствует, и используется стандартный fallback на `import.meta.env`.

---

## 5. Организация `test` и `prod` на одном сервере

Оба окружения разворачиваются на одном VPS в изолированных директориях:

```text
/opt/fwo-test/
├── docker-compose.yml    # копируется из репозитория (docker-compose.deploy.yml)
├── .env                  # секреты и конфиг test-окружения
└── .env.release          # IMAGE_TAG=sha-xxxxxxx (обновляется при деплое)

/opt/fwo-prod/
├── docker-compose.yml    # копируется из репозитория (docker-compose.deploy.yml)
├── .env                  # секреты и конфиг prod-окружения
├── .env.release          # IMAGE_TAG=sha-xxxxxxx (обновляется при деплое)
└── backups/              # дампы MongoDB перед миграциями (ротация: 5 последних)
```

### Изоляция окружений

| Параметр | `test` | `prod` |
|---|---|---|
| `COMPOSE_PROJECT_NAME` | `fwo-test` | `fwo-prod` |
| Docker volume MongoDB | `fwo-test_db` | `fwo-prod_db` |
| Порт UI (localhost) | `127.0.0.1:8081` | `127.0.0.1:8080` |
| Порт Backend (localhost) | `127.0.0.1:3001` | `127.0.0.1:3000` |
| Порт MongoDB | не публикуется наружу (только внутри compose-сети) | не публикуется наружу |
| Telegram Bot | отдельный test-бот | основной prod-бот |
| `VITE_API_URL` / `VITE_CHANNEL_URL` | test-домен / test-канал | prod-домен / prod-канал |

### `docker-compose.deploy.yml`

В репозиторий добавляется `docker-compose.deploy.yml` (отдельно от локального `docker-compose.yml` с `build:`):
- `ui` использует `image: ghcr.io/cathd/fwo-ui:${IMAGE_TAG:?IMAGE_TAG is required}`, пробрасывает `127.0.0.1:${UI_PORT}:80`, получает `VITE_API_URL` и `VITE_CHANNEL_URL` из `.env`.
- `server` использует `image: ghcr.io/cathd/fwo-backend:${IMAGE_TAG:?IMAGE_TAG is required}`, пробрасывает `127.0.0.1:${SERVER_PORT}:3000`, `depends_on: db (service_healthy)`.
- `db` использует `image: mongo:8.0`, volume `db:/data/db`, healthcheck и логирование `json-file` (`max-size: 10m`, `max-file: 3`).

---

## 6. Автоматические идемпотентные миграции БД

### Контракт миграций

1. Директория: `server/migrations/`.
2. Именование файлов: `<YYYYMMDD>_<NNN>_<slug>.ts` (например, `20260401_001_migrate_active.ts`), сортируются лексикографически.
3. Каждый файл экспортирует:
   ```ts
   export const id = '20260401_001_migrate_active';
   export async function up(): Promise<void> { ... }
   ```
4. В MongoDB создаётся коллекция `_migrations` с документами:
   ```ts
   { _id: string /* id миграции */, appliedAt: Date }
   ```
5. Скрипт-раннер `server/cli/migrate.ts` (команда `bun run migrate` в корневом и `server/package.json`):
   - Подключается к MongoDB через существующий `connectDB()`.
   - Считывает уже применённые `_id` из `_migrations`.
   - Последовательно запускает только неприменённые миграции.
   - После успешного `up()` записывает документ в `_migrations`.
   - Если любая миграция выбрасывает ошибку — немедленно завершает процесс с кодом `1` (не записывая её в `_migrations`).
   - Если новых миграций нет — логирует `No pending migrations` и завершается с кодом `0`.

### Порядок выполнения при деплое

На каждом окружении деплой выполняет шаги строго в следующем порядке:

1. **Авторизация в GHCR** (`docker login ghcr.io`).
2. **Обновление `docker-compose.yml`** (копируется актуальный `docker-compose.deploy.yml` из репозитория) и запись `IMAGE_TAG=<tag>` в `.env.release`.
3. **Загрузка образов:** `docker compose --env-file .env --env-file .env.release pull`.
4. **Бэкап БД (только `prod`):**
   ```bash
   mkdir -p backups
   docker compose exec -T db mongodump --archive --gzip > "backups/dump-$(date -u +%Y%m%dT%H%M%SZ)-${IMAGE_TAG}.gz"
   ls -1t backups/dump-*.gz | tail -n +6 | xargs -r rm -f
   ```
   *(Если `db` ещё не запущен при первичном деплое, сначала выполняется `docker compose up -d db` и ожидание `healthy`.)*
5. **Прогон миграций в новом образе до перезапуска приложения:**
   ```bash
   docker compose --env-file .env --env-file .env.release run --rm --no-deps server bun run migrate
   ```
   Если миграция падает — шаг возвращает ненулевой код, workflow завершается с ошибкой, а **старый контейнер `server` продолжает работать**.
6. **Обновление сервисов:**
   ```bash
   docker compose --env-file .env --env-file .env.release up -d --remove-orphans
   ```
7. **Базовая проверка запуска:** проверка, что контейнеры `server` и `ui` в состоянии `running` (и при наличии `/health` — HTTP 200).

---

## 7. Настройка GitHub Environments и секретов

В настройках репозитория (**Settings → Environments**) настраиваются два окружения:

| Environment | Protection rules | Секреты / переменные |
|---|---|---|
| `test` | Без обязательных ревьюеров | `SSH_HOST`, `SSH_USER`, `SSH_KEY`, `SSH_PORT` (опц., default `22`), `DEPLOY_PATH` (`/opt/fwo-test`) |
| `prod` | **Required reviewers** (владелец / мейнтейнеры) | `SSH_HOST`, `SSH_USER`, `SSH_KEY`, `SSH_PORT` (опц., default `22`), `DEPLOY_PATH` (`/opt/fwo-prod`) |

Общий секрет репозитория (или окружений):
- `GHCR_TOKEN` (или `secrets.ghcr_token`, как сейчас) — токен с правами `read:packages` / `write:packages`.

Для деплоя по SSH используется отдельный сервисный пользователь на сервере (в группе `docker`, без `sudo`), с выделенным SSH-ключом только для CI/CD.

---

## 8. Откат (Rollback)

1. В GitHub Actions открыть workflow `main` → **Run workflow**.
2. Указать:
   - `image_tag`: предыдущий стабильный тег (например, `sha-a1b2c3d`).
   - `target`: `prod-only` (или `test-only`).
3. Подтвердить деплой в `environment: prod`.
4. При необходимости восстановления данных БД — на сервере выполнить:
   ```bash
   docker compose exec -T db mongorestore --archive --gzip --drop < backups/dump-<timestamp>-<tag>.gz
   ```

---

## 9. План реализации (PR #2)

После апрува этой спецификации реализация выполняется отдельным PR:

1. **Runtime-конфиг клиента:** `client/src/lib/config.ts`, `<script src="/config.js">` в `client/src/app.html`, обновление `api.ts` и `arena/+page.svelte`, entrypoint `/docker-entrypoint.d/40-fwo-config.sh` в `containers/Dockerfile.frontend`.
2. **Migration runner:** `server/cli/migrate.ts`, `server/migrations/` (с базовой структурой и unit-тестами раннера), скрипт `migrate` в `package.json` и `server/package.json`.
3. **Compose для деплоя:** `docker-compose.deploy.yml` и пример `.env.deploy.example`.
4. **GitHub Actions workflow:** обновление `.github/workflows/main.yml` (`buildImages` → `deployTest` → `deployProd`, поддержка `workflow_dispatch`).
5. **Документация:** краткая инструкция по первичной настройке `/opt/fwo-test`, `/opt/fwo-prod` и GitHub Environments.
