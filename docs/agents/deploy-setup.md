# Первичная настройка окружений `test` и `prod` (CI/CD деплой)

Краткий runbook для первичного развёртывания по спецификации [`docs/specs/deploy-environments-spec.md`](../specs/deploy-environments-spec.md).

## 1. Подготовка VPS

1. Создать сервисного пользователя деплоя (в группе `docker`, без `sudo`) и добавить публичный SSH-ключ CI в `~/.ssh/authorized_keys`.
2. Создать директории окружений и выдать права сервисному пользователю:
   ```bash
   sudo mkdir -p /opt/fwo-test /opt/fwo-prod/backups
   sudo chown -R <deploy-user>:<deploy-user> /opt/fwo-test /opt/fwo-prod
   ```
3. Подготовить `docker-compose.yml` локально на VDS в `/opt/fwo-test/` и `/opt/fwo-prod/` (CI **не перезаписывает** `docker-compose.yml`, поэтому Traefik-лейблы, внешние сети, `--keyFile`, `GLIBC_TUNABLES` и лимиты памяти остаются только на сервере; как стартовый шаблон можно использовать `docker-compose.deploy.yml`). Обязательный контракт для CI — имена сервисов `ui`, `server`, `db` и теги образов:
   ```yaml
   ui:
     image: ghcr.io/fwo-online/fwo-tg/ui:${IMAGE_TAG:-latest}
   server:
     image: ghcr.io/fwo-online/fwo-tg/backend:${IMAGE_TAG:-latest}
   ```
   *(У `ui` должно быть `env_file: [.env]` или проброс `VITE_API_URL`/`VITE_CHANNEL_URL`, а метку Watchtower для `ui`/`server` лучше убрать, чтобы не конфликтовать с CI.)*
4. Скопировать `.env.deploy.example` в `/opt/fwo-test/.env` и `/opt/fwo-prod/.env` и заполнить значения:
   - `test`: `COMPOSE_PROJECT_NAME=fwo-test`, отдельные test-бот и test-чат (`BOT_TOKEN`, `BOT_CHATID`, `CHANGELOG_CHAT_ID`), `DEPLOY_ADMIN_IDS` и `GITHUB_DEPLOY_TOKEN` **не задавать**.
   - `prod`: `COMPOSE_PROJECT_NAME=fwo-prod`, основной prod-бот + `DEPLOY_ADMIN_IDS` (числовые Telegram ID админов через запятую) + `GITHUB_DEPLOY_TOKEN`.
5. Настроить маршрутизацию трафика на хосте (Traefik-лейблы в серверном `docker-compose.yml` или Nginx/Caddy на локальные порты).

## 2. Fine-grained PAT для кнопки в Telegram (`GITHUB_DEPLOY_TOKEN`)

1. Открыть **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Resource owner: `fwo-online`, Repository access: **Only select repositories** → `fwo-online/fwo-tg`.
3. Repository permissions: **Actions → Read and write** (все остальные права — `No access`).
4. Положить токен в `/opt/fwo-prod/.env` как `GITHUB_DEPLOY_TOKEN`.

## 3. GitHub Environments и секреты

В **Settings → Environments** создать два окружения **без `Required reviewers`** (рекомендуется ограничить deployment branch веткой `master`):

- **`test`**: секреты `SSH_HOST`, `SSH_USER`, `SSH_KEY`, опционально `SSH_PORT` (`22`) и `DEPLOY_PATH` (`/opt/fwo-test`).
- **`prod`**: секреты `SSH_HOST`, `SSH_USER`, `SSH_KEY`, опционально `SSH_PORT` (`22`) и `DEPLOY_PATH` (`/opt/fwo-prod`).

Общие секреты репозитория (**Settings → Secrets and variables → Actions**):
- `TG_DEPLOY_BOT_TOKEN` — токен `prod`-бота (для отправки кнопки промоушена и итогов деплоя).
- `TG_DEPLOY_CHAT_ID` — числовой Telegram ID админа.

Для публикации и скачивания образов (`ghcr.io/fwo-online/fwo-tg/backend`, `ghcr.io/fwo-online/fwo-tg/ui`) используется встроенный `GITHUB_TOKEN` (отдельный `GHCR_TOKEN` не требуется).

## 4. Первичный запуск (Bootstrap)

1. Убедиться, что `/opt/fwo-prod/.env` содержит `DEPLOY_ADMIN_IDS` и `GITHUB_DEPLOY_TOKEN`, а в GitHub настроены `TG_DEPLOY_BOT_TOKEN` и `TG_DEPLOY_CHAT_ID`.
2. После мержа PR в `master` `ci.yml` соберёт образы `sha-<short>` и выкатит релиз на `test`.
3. Первую выкладку образа с обработчиком кнопки на `prod` запустить **вручную**: **Actions → Deploy Prod → Run workflow** и указать `image_tag` (например, `sha-a1b2c3d`).
4. После перезапуска `prod`-бота кнопки промоушена в Telegram работают штатно для всех последующих релизов.

## 5. Откат (Rollback)

- Код: **Actions → Deploy Prod → Run workflow** с предыдущим `image_tag` (для `test` — **CI & Test Deploy → Run workflow** с `image_tag`).
- БД (при необходимости; при включённой авторизации MongoDB добавить `-u <user> -p <pass> --authenticationDatabase admin`):
  ```bash
  cd /opt/fwo-prod
  docker compose --env-file .env --env-file .env.release exec -T db \
    mongorestore --archive --gzip --drop < backups/dump-<timestamp>-<tag>.gz
  ```
