# Спецификация: Test & Prod окружения, упрощённый CI/CD деплой и автоматические миграции

## 1. Цель и мотивация

Сейчас выкатка обновлений имеет сразу несколько проблем:
- после сборки образов в GitHub Actions приходится вручную заходить на сервер, запускать миграции и обновлять контейнеры;
- текущий `.github/workflows/main.yml` раздут (4 почти одинаковых Docker-джоба, лишний `setup-qemu-action`, сборка test-образов на каждый PR с перетиранием `:latest`, нет кэширования слоёв Docker);
- `concurrency` на уровне всего workflow + ручной апрув в GitHub Environments (`Required reviewers`) ставят пуши в `master` на паузу и создают очередь коммитов;
- подтвердить деплой в GitHub Environments невозможно из мобильного приложения GitHub — приходится открывать десктопную/веб-версию;
- в репозитории накопились дублирующие workflow (`release-drafter.yml`, `write-changelog.yml`), которые больше не нужны после перехода на `changelog.d/` (`#608`).

Цель спецификации — организовать простой, воспроизводимый и удобный (в том числе с телефона) процесс доставки изменений:

1. **Build Once, Deploy Everywhere** — образы `fwo-backend` и `fwo-ui` собираются один раз с неизменяемым тегом коммита (`sha-<short>`), одной matrix-джобой с кэшированием слоёв.
2. **Автодеплой на `test` без очередей** — после прохождения CI (`lint`, `test`) и сборки образов новая версия автоматически выкатывается на `test` вместе с миграциями. Пуши в `master` никогда не встают на паузу ожидания.
3. **Продвижение на `prod` кнопкой в Telegram** — после успешного деплоя на `test` CI присылает админу в личку Telegram сообщение с inline-кнопкой. После двухшагового подтверждения `prod`-бот вызывает `workflow_dispatch` отдельного workflow `deploy-prod.yml`, и **тот же самый образ** (`sha-<short>`) выкатывается на `prod`.
4. **Автоматические идемпотентные миграции БД** — миграции выполняются до переключения контейнеров приложения; при ошибке миграции деплой прерывается, а старая версия остаётся работать.
5. **Безопасность прод-данных** — перед применением миграций на `prod` автоматически создаётся бэкап MongoDB (`mongodump`) с ротацией.
6. **Простой откат (Rollback) и fallback** — возможность вручную задеплоить любой предыдущий `image_tag` через `workflow_dispatch` в `deploy-prod.yml` (или `ci.yml` для `test`), в том числе если бот недоступен.
7. **Очистка CI** — удаление дублирующих workflow (`main.yml` → `ci.yml` + `deploy-prod.yml`, удаление `release-drafter.yml` и `write-changelog.yml`).

### Вне скоупа (Non-goals)

- Настройка системного reverse proxy (Nginx / Caddy) и SSL-сертификатов на хосте (описывается только контракт портов/доменов).
- Миграция на Kubernetes / Docker Swarm.
- Автоматический откат данных БД при откате кода (откат данных при необходимости выполняется из сохранённого `mongodump`).

---

## 2. Архитектура пайплайнов (2 независимых workflow)

Пайплайн разделяется на два независимых workflow, чтобы пуши в `master` никогда не блокировались ожиданием прод-деплоя:

```mermaid
flowchart TD
    subgraph CI ["ci.yml (pull_request / push в master / workflow_dispatch)"]
        A["pull_request или push в master"] --> B["check: lint + test"]
        B -->|только push в master| C["buildImages: matrix backend + frontend (sha-XXXXXXX)"]
        C --> D["deployTest (environment: test)"]
        D --> E["Уведомление админу в Telegram с кнопкой prod"]
    end

    subgraph TG ["Telegram (prod-бот, long polling)"]
        E --> F["1-й тап: Выкатить в prod"]
        F --> G["2-й тап: Подтвердить"]
        G --> H["GitHub API: workflow_dispatch deploy-prod.yml"]
    end

    subgraph PROD ["deploy-prod.yml (workflow_dispatch)"]
        H --> P0["Валидация image_tag"]
        P0 --> P1["mongodump бэкап"]
        P1 --> P2["docker compose pull (sha-XXXXXXX)"]
        P2 --> P3["docker compose run --rm server bun run migrate"]
        P3 --> P4["docker compose up -d --remove-orphans"]
        P4 --> P5["Отчёт об успехе или ошибке в Telegram"]
    end
```

### Поведение по событиям

| Workflow | Событие | Что выполняется |
|---|---|---|
| `.github/workflows/ci.yml` | `pull_request` в `master` | Только `check` (`bun run lint`, `bun run test`). **Docker-образы на PR не собираются и не пушатся.** |
| `.github/workflows/ci.yml` | `push` в `master` | `check` → `buildImages` (matrix `backend`, `frontend`, теги `sha-<short>` и `latest`) → `deployTest` → отправка уведомления с кнопкой в Telegram. |
| `.github/workflows/ci.yml` | `workflow_dispatch` (опц. `image_tag`) | Ручная выкатка/откат указанного тега на `test` (если `image_tag` передан, `check` и `buildImages` пропускаются, а `deployTest` запускается через явную проверку `always() && !cancelled()` + статусов `needs`). |
| `.github/workflows/deploy-prod.yml` | `workflow_dispatch` (`image_tag`) | Валидация формата `image_tag` → деплой указанного образа на `prod` (бэкап → `pull` → миграции → `up -d` → проверка) → отчёт в Telegram (`if: always()`). |

### Оптимизации сборки и `concurrency` (1 окружение = 1 workflow = 1 группа)

- **Единый `buildImages` через `strategy.matrix`:** один джоб вместо 4 копипастных, собирает `containers/Dockerfile.backend` и `containers/Dockerfile.frontend` параллельно.
- **Без `docker/setup-qemu-action`:** сборка идёт под нативный `linux/amd64` раннера `ubuntu-latest`, эмуляция не нужна.
- **Кэширование слоёв Docker:** `cache-from: type=gha` и `cache-to: type=gha,mode=max` с отдельным `scope` для `backend` и `frontend`.
- **Простая и детерминированная модель `concurrency` без гонок и ручных гейтов:**
  - В `ci.yml` задаётся единый workflow-level `concurrency`:
    ```yaml
    concurrency:
      group: ${{ github.event_name == 'pull_request' && format('ci-pr-{0}', github.ref) || 'ci-master-test' }}
      cancel-in-progress: ${{ github.event_name == 'pull_request' }}
    ```
    - Для `pull_request`: каждый PR в своей группе `ci-pr-<ref>`, новый коммит в PR сразу отменяет предыдущую проверку.
    - Для `push` в `master` и ручного `workflow_dispatch` на `test`: все запуски сериализуются в одной группе `ci-master-test` с `cancel-in-progress: false`.
    - **Почему это не создаёт прежней «зависшей очереди»:** в `ci.yml` больше нет паузы ручного апрува — полный цикл (`check` → `buildImages` с кэшем → `deployTest`) завершается за ~1.5–2 минуты. При серии быстрых пушей (A, B, C) A спокойно доходит до конца, промежуточный B автоматически вытесняется из слота ожидания, а сразу после A на `test` выкатывается свежий C.
    - **Что это решает архитектурно (без доп. джобов):** новые пуши в `master` никогда не обгоняют друг друга, поэтому старый коммит не может вытеснить свежий из очереди. Дополнительно, чтобы ручной **Re-run all jobs** старого `push`-запуска не откатил `test` и не перетёр `latest`, шаги пуша тега `latest` (в `buildImages`) и выкладки `deployTest` при `github.event_name == 'push'` проверяют, что `${GITHUB_SHA}` совпадает с актуальным `HEAD` ветки `master` (`git ls-remote origin refs/heads/master`); для устаревшего перезапуска `latest` и `deployTest` (включая отправку кнопки в Telegram) пропускаются. Ручной откат через `workflow_dispatch` с `image_tag` эту проверку пропускает.
  - Для `workflow_dispatch` с непустым `image_tag` в `ci.yml` джобы `check` и `buildImages` пропускаются, а у `deployTest` задаётся явное условие (т.к. GitHub Actions по умолчанию пропускает зависимый джоб при `skipped` в `needs`):
    ```yaml
    if: >-
      always() && !cancelled() && github.ref == 'refs/heads/master' && (
        (github.event_name == 'push' && needs.buildImages.result == 'success') ||
        (github.event_name == 'workflow_dispatch' && inputs.image_tag != '' && needs.check.result == 'skipped' && needs.buildImages.result == 'skipped') ||
        (github.event_name == 'workflow_dispatch' && inputs.image_tag == '' && needs.buildImages.result == 'success')
      )
    ```
  - В `deploy-prod.yml` задаётся отдельная группа `concurrency: { group: deploy-prod, cancel-in-progress: false }` (уже идущий прод-деплой с `mongodump` и миграциями никогда не прерывается).
    - Поскольку GitHub Actions держит в очереди максимум 1 запущенный + 1 ожидающий джоб (третья заявка отменяет вторую до старта без выполнения `if: always()`), `prod`-бот сериализует все `deploy:run:*` запросы глобальным in-memory мьютексом (в рамках одного процесса бота), выдерживает короткий cooldown после `204 No Content` и проверяет активные запуски `deploy-prod.yml` через GitHub API (`in_progress` / `queued` / `waiting`) до `dispatches` (подробнее в разделе 3). Это исключает параллельные запуски со стороны одного процесса Telegram-бота и существенно снижает риск вытеснения в очереди. Прямой ручной `workflow_dispatch` (GitHub UI / `gh`) обходит проверку бота, поэтому при ручном запуске/откате админ предварительно проверяет отсутствие активного `deploy-prod` run в Actions.

### Удаление лишних workflow

В рамках реализации удаляются устаревшие и дублирующие файлы:
- `.github/workflows/main.yml` — заменяется на `ci.yml` и `deploy-prod.yml`.
- `.github/workflows/release-drafter.yml` и `.github/release-drafter.yml` — не участвуют в релизе и дублируют `changelog.d/`.
- `.github/workflows/write-changelog.yml` и `.github/prompts/changelog.md` — заменены механизмом `changelog.d/` и автопубликацией при старте сервера (`#608`).

---

## 3. Промоушен на `prod` через Telegram-бота

### Почему `prod`-бот и long polling

- В проекте уже работает `grammy`-бот в режиме long polling (`bot.start()` в `server/bot/index.ts`), поэтому **никакие новые вебхуки, публичные эндпоинты или порты не требуются**.
- Обработчик кнопок включается **только на `prod`-инстансе** (`/opt/fwo-prod/.env`):
  - если сломанный коммит уронит `fwo-test`, `prod`-бот останется стабильным и продолжит принимать команды/уведомления;
  - `test`-окружение вообще не хранит GitHub-токен.

### Первичный запуск (Bootstrap)

После мержа реализации (PR #2) в `master` текущий `prod`-контейнер ещё работает на старом образе без `deployHandler.ts` и не сможет обработать первую кнопку из уведомления. Поэтому первичное включение выполняется в три шага:

1. До мержа (или до первой прод-выкатки) добавить `DEPLOY_ADMIN_IDS` и `GITHUB_DEPLOY_TOKEN` в `/opt/fwo-prod/.env`, а секреты `TG_DEPLOY_BOT_TOKEN` и `TG_DEPLOY_CHAT_ID` — в настройки репозитория GitHub.
2. Первую выкладку образа с `deployHandler.ts` на `prod` выполнить **вручную** через GitHub Actions: `deploy-prod.yml` → **Run workflow** с `image_tag` этого релиза (или `gh workflow run deploy-prod.yml -f image_tag=sha-...`).
3. После перезапуска `prod`-бота на новом образе кнопки промоушена в Telegram начинают работать штатно для всех последующих релизов.

### Сквозной протокол (кнопка → `workflow_dispatch`)

1. **Уведомление из `ci.yml` после `deployTest`:**
   - Шаг отправляет сообщение через `POST https://api.telegram.org/bot${TG_DEPLOY_BOT_TOKEN}/sendMessage` на `TG_DEPLOY_CHAT_ID` (личка админа).
   - Содержимое: тег `sha-<short>`, заголовок коммита, ссылка на commit/run.
   - Inline-кнопка: `🚀 Выкатить в prod (sha-<short>)` с `callback_data: "deploy:ask:<tag>"` (22 байта при лимите Telegram 64 байта — состояние в БД хранить не нужно).
   - Если `TG_DEPLOY_BOT_TOKEN` или `TG_DEPLOY_CHAT_ID` не заданы, шаг мягко пропускается и не ломает `deployTest`.

2. **Двухшаговое подтверждение в боте (`server/bot/deployHandler.ts`):**
   - `deploy:ask:<tag>` — бот редактирует клавиатуру сообщения на две кнопки:
     - `✅ Да, выкатить <tag>` (`deploy:run:<tag>`)
     - `❌ Отмена` (`deploy:cancel:<tag>`)
   - `deploy:cancel:<tag>` — возвращает исходную кнопку `🚀 Выкатить в prod (<tag>)`, чтобы релиз можно было выкатить позже.
   - `deploy:run:<tag>` — захватывает **глобальный in-memory мьютекс** (`deployDispatchInFlight`, общий для всех сообщений и админов, чтобы два подтверждения из разных сообщений не могли пройти проверку параллельно) и проверяет короткий post-dispatch cooldown (~15 сек после предыдущего успешного `204`, закрывающий окно до появления нового run в GitHub API). Если мьютекс занят или действует cooldown — бот сразу отвечает `⏳ Запуск прод-деплоя уже обрабатывается, попробуйте через несколько секунд` и оставляет кнопку.
   - Далее бот проверяет, нет ли уже активного/ожидающего запуска `deploy-prod.yml` через:
     ```http
     GET https://api.github.com/repos/<GITHUB_DEPLOY_REPO>/actions/workflows/deploy-prod.yml/runs?per_page=5
     ```
     Если найден run со статусом `in_progress`, `queued` или `waiting` — бот **не вызывает dispatch**, оставляет кнопку и отвечает админу: `⚠️ Уже выполняется деплой на prod (<html_url>). Дождитесь завершения.` В рамках одного процесса `prod`-бота (один контейнер на VPS) это исключает параллельные запуски со стороны бота и снижает риск вытеснения ожидающего прод-деплоя в очереди GitHub Actions (перезапуск контейнера сбрасывает cooldown, а прямой ручной `workflow_dispatch` из GitHub UI/CLI обходит бота).
   - Если активных запусков нет — бот убирает клавиатуру и вызывает GitHub REST API через встроенный `fetch`:
     ```http
     POST https://api.github.com/repos/<GITHUB_DEPLOY_REPO>/actions/workflows/deploy-prod.yml/dispatches
     Accept: application/vnd.github+json
     Authorization: Bearer <GITHUB_DEPLOY_TOKEN>
     X-GitHub-Api-Version: 2022-11-28
     Content-Type: application/json

     {
       "ref": "master",
       "inputs": {
         "image_tag": "sha-a1b2c3d"
       }
     }
     ```
   - При статусе `204 No Content` бот обновляет сообщение: `⏳ Деплой <tag> поставлен в запуск в GitHub Actions`.
   - При ошибке HTTP/сети (на этапе проверки runs или `dispatches`) бот логирует статус/причину (без вывода токена), возвращает кнопку обратно и сообщает об ошибке в Telegram.

3. **Итоговый отчёт из `deploy-prod.yml`:**
   - Так как `dispatches` возвращает `204 No Content` без `run_id`, финальный статус (`✅ Prod обновлён до <tag>` или `❌ Ошибка деплоя <tag>` + ссылка на `https://github.com/.../actions/runs/${{ github.run_id }}`) отправляет сам `deploy-prod.yml` последним шагом (`if: always()`).

### Модель безопасности (защита от несанкционированного нажатия)

1. **Приватность доставки:** сообщение с кнопкой уходит только в личку админу (`TG_DEPLOY_CHAT_ID`), игроки в каналах и чатах её не видят.
2. **Fail-closed инициализация:** если `DEPLOY_ADMIN_IDS` или `GITHUB_DEPLOY_TOKEN` не заданы/пусты, обработчик отклоняет любые `deploy:*` callback-запросы (на `test` и локально фича отключена).
3. **Серверная проверка `ctx.from.id`:** Telegram подставляет `from.id` на стороне своих серверов — клиент подделать его не может. Обработчик сверяет числовой `ctx.from.id` со списком `DEPLOY_ADMIN_IDS` (проверка строго по числовому ID, **не по `@username`**) и проверяет `ctx.chat?.type === 'private'`. Посторонним отдаётся `answerCallbackQuery({ text: 'Нет доступа', show_alert: true })` с записью предупреждения в лог.
4. **Валидация `image_tag`:** строгий regex `^sha-[0-9a-f]{7,40}$` проверяется и в боте до вызова API, и повторно в первом шаге `deploy-prod.yml`.
5. **Защита от двойного нажатия / гонок:** глобальный in-memory мьютекс (`deployDispatchInFlight`, в рамках одного процесса `prod`-бота) с гарантированной очисткой в `finally` + короткий post-dispatch cooldown (~15 сек) + снятие клавиатуры перед отправкой `dispatches`.
6. **Минимальные права токена (`GITHUB_DEPLOY_TOKEN`):** используется **Fine-grained Personal Access Token**, ограниченный:
   - одним репозиторием (`fwo-online/fwo-tg`);
   - одним правом: `Actions: Read and write` (без `Contents`, `Secrets`, `Administration`).

### Новые переменные окружения сервера (`prod`)

Добавляются в `server/.env.example` (опциональны; заполняются только в `/opt/fwo-prod/.env`):

| Переменная | Назначение |
|---|---|
| `DEPLOY_ADMIN_IDS` | Список числовых Telegram user ID через запятую, которым разрешено запускать деплой |
| `GITHUB_DEPLOY_TOKEN` | Fine-grained PAT с правом `Actions: Read and write` на `fwo-online/fwo-tg` |
| `GITHUB_DEPLOY_REPO` | Репозиторий для dispatch (по умолчанию `fwo-online/fwo-tg`) |

---

## 4. Образы и тегирование (GHCR)

Единые имена репозиториев образов для обоих окружений:

- `ghcr.io/fwo-online/fwo-tg/backend`
- `ghcr.io/fwo-online/fwo-tg/ui`

Теги при сборке коммита `<sha>` (первые 7 символов — `<short_sha>`):

- `sha-<short_sha>` — **основной неизменяемый тег**, который передаётся в `deployTest` и `deploy-prod.yml`.
- `latest` — обновляется при `push` в `master`, если `${GITHUB_SHA}` совпадает с актуальным `HEAD` ветки `master` (защита от ручного **Re-run** старого запуска).

Старые раздельные образы `fwo-ui-test` / `fwo-backend-test` упраздняются: `test` и `prod` используют один и тот же артефакт `sha-<short_sha>`.

---

## 5. Runtime-конфигурация фронтенда (`fwo-ui`)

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
5. Для Socket.IO (`client/src/lib/api.ts`) используется хелпер `getSocketUrl(apiUrl)` из `client/src/lib/config.ts`:
   - HTTP-клиент (`hc`) получает полный `VITE_API_URL` (включая путь вроде `/api` или `https://domain/api`);
   - в `io(...)` передаётся только `origin` абсолютного URL (или `undefined` для относительного пути `/api`), так как `socket.io-client` интерпретирует путь в URL как имя Socket.IO namespace, а сервер принимает подключения на корневом namespace `'/'` по пути `/socket.io/`.

---

## 6. Организация `test` и `prod` на одном сервере

Оба окружения разворачиваются на одном VPS в изолированных директориях и используют **один общий контейнер MongoDB** (экономия RAM/CPU) с двумя изолированными базами данных (`fwo` и `fwo_test`) и отдельными пользователями БД:

```text
/opt/fwo-db/              # опционально: общий контейнер db (или сервис db живёт только в /opt/fwo-prod/)
└── docker-compose.yml    # mongo:8 с --replSet rs0 в общей внешней сети fwo

/opt/fwo-test/
├── docker-compose.yml    # только ui + server (без второго db), управляется локально на VDS
├── .env                  # MONGO -> .../fwo_test (без GITHUB_DEPLOY_TOKEN)
└── .env.release          # IMAGE_TAG=sha-xxxxxxx (обновляется при деплое)

/opt/fwo-prod/
├── docker-compose.yml    # ui + server (+ db, если не вынесена в /opt/fwo-db/), управляется локально на VDS
├── .env                  # MONGO -> .../fwo (+ DEPLOY_ADMIN_IDS, GITHUB_DEPLOY_TOKEN, опц. MONGO_CONTAINER)
├── .env.release          # IMAGE_TAG=sha-xxxxxxx (обновляется при деплое)
└── backups/              # дампы только БД fwo перед миграциями (ротация: 5 последних)
```

### Изоляция окружений

| Параметр | `test` | `prod` |
|---|---|---|
| `COMPOSE_PROJECT_NAME` | `fwo-test` | `fwo-prod` |
| MongoDB (1 общий контейнер `db`) | БД `fwo_test`, пользователь `fwo_test` (`readWrite` только на `fwo_test`, `authSource=admin`) | БД `fwo`, пользователь `fwo_prod` (`readWrite` только на `fwo`, `authSource=admin`) |
| Порт UI (`UI_PORT`, без Traefik) | `127.0.0.1:8081` | `127.0.0.1:8080` |
| Порт Backend (`SERVER_PORT`, без Traefik) | `127.0.0.1:3001` | `127.0.0.1:3000` |
| Порт MongoDB | не публикуется наружу (доступна внутри общей сети `fwo` по имени `db`) | не публикуется наружу |
| Telegram Bot | отдельный test-бот (`BOT_TOKEN`, `BOT_CHATID`, `CHANGELOG_CHAT_ID`) | основной prod-бот (+ `DEPLOY_ADMIN_IDS`, `GITHUB_DEPLOY_TOKEN`) |
| `VITE_API_URL` / `VITE_CHANNEL_URL` | test-домен / test-канал | prod-домен / prod-канал |

> **Важно по серверным переменным бота:** `server/helpers/channelHelper.ts` и `server/bot/index.ts` используют `BOT_CHATID` (для проверки подписки на канал) и `CHANGELOG_CHAT_ID` (для автопубликации changelog). Для `test`-окружения обе переменные должны указывать на тестовый чат/канал, чтобы тестовый бот не обращался к продакшен-каналу.

### `docker-compose.deploy.yml` (пример) и контракт серверного `docker-compose.yml`

`docker-compose.yml` ведётся локально на VDS (CI его не перезаписывает, чтобы не смешивать сервер-специфичные Traefik-лейблы, внешние сети и параметры MongoDB `--keyFile` / `GLIBC_TUNABLES` с репозиторием). В репозитории лежит справочный пример `docker-compose.deploy.yml`.

Контракт серверного `docker-compose.yml` для CI:
- `ui` использует `image: ghcr.io/fwo-online/fwo-tg/ui:${IMAGE_TAG:-latest}` и получает `VITE_API_URL` и `VITE_CHANNEL_URL` из `.env`.
- `server` использует `image: ghcr.io/fwo-online/fwo-tg/backend:${IMAGE_TAG:-latest}` и `env_file: [.env]`.
- `db` запускается с `--replSet rs0` (обязательно для транзакций MongoDB, например `CharacterQuests.claimContract()`); если включена авторизация (`MONGO_INITDB_ROOT_USERNAME` / `MONGO_INITDB_ROOT_PASSWORD`), `scripts/deploy-remote.sh` автоматически передаёт их в `mongosh` и `mongodump`.

---

## 7. Автоматические идемпотентные миграции БД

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
   - Подключается к MongoDB напрямую через `await mongoose.connect(uri)` (не используя `connect()` из `server/models/index.ts`, который логирует и проглатывает ошибку подключения) с явным `serverSelectionTimeoutMS` и fail-fast пробросом ошибки.
   - Считывает уже применённые `_id` из `_migrations`.
   - Последовательно запускает только неприменённые миграции.
   - После успешного `up()` записывает документ в `_migrations`.
   - В блоке `finally` корректно закрывает соединение через `await mongoose.disconnect()` (не используя `closeDatabase()`, которая удаляет базу).
   - Если подключение или любая миграция выбрасывает ошибку — немедленно завершает процесс с кодом `1` (не записывая упавшую миграцию в `_migrations`).
   - Если новых миграций нет — логирует `No pending migrations` и завершается с кодом `0`.

### Порядок выполнения при деплое

На каждом окружении деплой выполняет шаги строго в следующем порядке (с `set -euo pipefail`):

1. **Валидация `IMAGE_TAG` и защита от Re-run старого пуша:**
   - проверка `[[ "${IMAGE_TAG}" =~ ^sha-[0-9a-f]{7,40}$ ]]` до любых SSH-команд;
   - *(только `deployTest` при `github.event_name == 'push'`)* проверка, что `${GITHUB_SHA}` равен актуальному `HEAD` (`git ls-remote origin refs/heads/master`) — если перезапущен устаревший `push`-run, выкладка на `test` и отправка кнопки в Telegram пропускаются.
2. **Авторизация в GHCR** (`docker login ghcr.io` через `GITHUB_TOKEN`).
3. **Проверка наличия локального `docker-compose.yml` и `.env` в `${DEPLOY_PATH}`** и экспорт `export IMAGE_TAG="<tag>"` в текущей оболочке скрипта (`.env.release` обновляется только после успешного запуска новых контейнеров; `docker-compose.yml` на сервере не перезаписывается).
4. **Загрузка образов:** `docker compose --env-file .env pull` (если указанного тега нет в GHCR — деплой падает на этом шаге до любых изменений на сервере).
5. **Проверка MongoDB и replica set `rs0`:**
   - Если в текущем `docker-compose.yml` есть локальный сервис `db` (например, в `prod`): выполняется `docker compose --env-file .env up -d db`, ожидание `ping` (~30s), идемпотентная инициализация `rs0` при коде `94` (`NotYetInitialized`, с fallback на localhost exception для свежего `--keyFile`) и ожидание `PRIMARY` (~30s).
   - Если локального сервиса `db` нет, но в `.env` задан `MONGO_CONTAINER` (вынесенный `/opt/fwo-db/`): проверяется `ping` и `PRIMARY` внешнего контейнера через `docker exec -i "$MONGO_CONTAINER"`.
   - Если в `test` используется внешняя общая MongoDB без локального `db` и без `MONGO_CONTAINER`: шаг пропускается, а доступность БД проверяется при запуске `bun run migrate`.
6. **Бэкап прод-БД (только `prod`):**
   - Дампится **только прод-БД** (`--db="${MONGO_DB}"`, имя извлекается из `MONGO` в `.env`, по умолчанию `fwo`), чтобы не затрагивать `fwo_test`:
   ```bash
   mkdir -p backups
   DUMP_FILE=""
   trap '[ -n "${DUMP_FILE:-}" ] && rm -f "${DUMP_FILE}.tmp"' EXIT
   DUMP_FILE="backups/dump-$(date -u +%Y%m%dT%H%M%SZ)-${IMAGE_TAG}.gz"
   # exec_db — docker compose exec -T db или docker exec -i "$MONGO_CONTAINER"
   exec_db mongodump --db="${MONGO_DB}" --archive --gzip ... > "${DUMP_FILE}.tmp"
   mv "${DUMP_FILE}.tmp" "${DUMP_FILE}"
   DUMP_FILE=""
   ls -1t backups/dump-*.gz | tail -n +6 | xargs -r rm -f
   ```
   - Если в `prod` нет ни локального `db`, ни `MONGO_CONTAINER`, деплой завершается с ошибкой до миграций (защита от выкатки без бэкапа).
7. **Прогон миграций в новом образе до перезапуска приложения:**
   ```bash
   docker compose --env-file .env run --rm --no-deps server bun run migrate
   ```
   Если миграция падает — шаг возвращает ненулевой код, workflow завершается с ошибкой, а **старый контейнер `server` и `.env.release` остаются без изменений**.
8. **Обновление сервисов и фиксация релиза:**
   ```bash
   docker compose --env-file .env up -d --remove-orphans
   printf 'IMAGE_TAG=%s\n' "${IMAGE_TAG}" > .env.release
   ```
9. **Базовая проверка запуска:** проверка, что контейнеры `server` и `ui` в состоянии `running`, и проверка `http://127.0.0.1:3000/health` внутри контейнера `server` (работает и за Traefik без проброса портов на хост).

---

## 8. Настройка GitHub Environments и секретов

В настройках репозитория (**Settings → Environments**) настраиваются два окружения **только для изоляции секретов** (без `Required reviewers` и пауз в пайплайне):

| Environment | Protection rules | Секреты / переменные |
|---|---|---|
| `test` | Нет (опц.: deployment branch `master`) | `SSH_HOST`, `SSH_USER`, `SSH_KEY`, `SSH_PORT` (опц., default `22`), `DEPLOY_PATH` (`/opt/fwo-test`) |
| `prod` | Без `Required reviewers` (опц.: deployment branch `master`) | `SSH_HOST`, `SSH_USER`, `SSH_KEY`, `SSH_PORT` (опц., default `22`), `DEPLOY_PATH` (`/opt/fwo-prod`) |

Общие секреты репозитория:
- `TG_DEPLOY_BOT_TOKEN` — токен `prod`-бота для отправки уведомлений о деплое и кнопки промоушена.
- `TG_DEPLOY_CHAT_ID` — числовой Telegram ID админа для получения уведомлений о деплое.

Для работы с GHCR (`ghcr.io/fwo-online/fwo-tg/*`) используется встроенный `GITHUB_TOKEN` (`packages: write` в `buildImages`, `packages: read` в `deployTest` / `deployProd`) — отдельный `GHCR_TOKEN` не нужен.

Для деплоя по SSH используется отдельный сервисный пользователь на сервере (в группе `docker`, без `sudo`), с выделенным SSH-ключом только для CI/CD.

---

## 9. Откат (Rollback) и Fallback

Если нужно откатить `prod` (или `prod`-бот временно недоступен):

1. В GitHub Actions открыть workflow `deploy-prod` → **Run workflow** (или выполнить `gh workflow run deploy-prod.yml -f image_tag=sha-a1b2c3d`).
2. Указать `image_tag` предыдущего стабильного релиза (например, `sha-a1b2c3d`).
3. Для отката `test` — аналогично запустить `ci.yml` через **Run workflow** с указанием `image_tag`.
4. При необходимости восстановления данных прод-БД (без затрагивания `fwo_test`) — на сервере выполнить:
   ```bash
   docker compose --env-file .env exec -T db \
     mongorestore --archive --gzip --nsInclude="fwo.*" --drop \
     -u <root_user> -p <root_pass> --authenticationDatabase admin \
     < backups/dump-<timestamp>-<tag>.gz
   ```
   *(Если `db` вынесена в отдельный контейнер, заменить `docker compose --env-file .env exec -T db` на `docker exec -i <MONGO_CONTAINER>`.)*

---

## 10. План реализации (PR #2)

После апрува этой спецификации реализация выполняется отдельным PR:

1. **Runtime-конфиг клиента:** `client/src/lib/config.ts`, `<script src="/config.js">` в `client/src/app.html`, обновление `api.ts` и `arena/+page.svelte`, entrypoint `/docker-entrypoint.d/40-fwo-config.sh` в `containers/Dockerfile.frontend`.
2. **Migration runner:** `server/cli/migrate.ts`, `server/migrations/` (с базовой структурой и unit-тестами раннера), скрипт `migrate` в `package.json` и `server/package.json`.
3. **Compose для деплоя:** `docker-compose.deploy.yml` и пример `.env.deploy.example`.
4. **Telegram deploy handler:** `server/bot/deployHandler.ts`, подключение в `server/bot/index.ts`, переменные в `server/.env.example`, unit-тесты (проверка `DEPLOY_ADMIN_IDS` / fail-closed / `private` chat, валидация `image_tag`, двухшаговое подтверждение, проверка активных runs перед `dispatches`, обработка ошибок `fetch` и защита от двойного нажатия).
5. **Упрощение и очистка GitHub Actions:**
   - заменить `.github/workflows/main.yml` на `.github/workflows/ci.yml` и `.github/workflows/deploy-prod.yml`;
   - удалить лишние `.github/workflows/release-drafter.yml`, `.github/release-drafter.yml`, `.github/workflows/write-changelog.yml`, `.github/prompts/changelog.md`.
6. **Документация и первичная выкатка (Bootstrap):** краткая инструкция по настройке `/opt/fwo-test`, `/opt/fwo-prod`, GitHub Environments, fine-grained PAT (`Actions: Read and write`) и ручному первому запуску `deploy-prod.yml` для активации `deployHandler.ts` на `prod`.
