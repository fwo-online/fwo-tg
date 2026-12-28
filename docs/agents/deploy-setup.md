# Первичная настройка окружений `test` и `prod` (CI/CD деплой)

Краткий runbook для первичного развёртывания по спецификации [`docs/specs/deploy-environments-spec.md`](../specs/deploy-environments-spec.md).

## 1. Подготовка VPS

1. Создать сервисного пользователя деплоя (в группе `docker`, без `sudo`) и добавить публичный SSH-ключ CI в `~/.ssh/authorized_keys`.
2. Создать директории окружений и выдать права сервисному пользователю:
   ```bash
   sudo mkdir -p /opt/fwo-test /opt/fwo-prod/backups
   sudo chown -R <deploy-user>:<deploy-user> /opt/fwo-test /opt/fwo-prod
   ```
3. Убедиться, что существует общая внешняя Docker-сеть `fwo`, и подготовить `docker-compose.yml` локально на VDS в `/opt/fwo-test/` и `/opt/fwo-prod/` (CI **не перезаписывает** `docker-compose.yml`, поэтому Traefik-лейблы, внешние сети, `--keyFile`, `GLIBC_TUNABLES` и лимиты памяти остаются только на сервере; как минимальный стартовый шаблон без auth можно использовать `docker-compose.deploy.yml`):
   ```bash
   docker network inspect fwo >/dev/null 2>&1 || docker network create fwo
   ```
   - **Общая MongoDB (рекомендуется для 1 VPS):** оставьте ровно один контейнер `db` (в `/opt/fwo-prod/docker-compose.yml` или отдельно в `/opt/fwo-db/docker-compose.yml`), подключённый к внешней сети `fwo`, а из `/opt/fwo-test/docker-compose.yml` уберите сервис `db`, `links: ["db"]`, `depends_on: [db]` и `volumes: db:`.
   - **Сеть `fwo` обязательна в обоих окружениях (`test` и `prod`):** сервисы `server` (и `ui` при работе за Traefik) в `/opt/fwo-test/docker-compose.yml` и `/opt/fwo-prod/docker-compose.yml` должны быть подключены к той же внешней сети `fwo`, иначе `server` в `test` не сможет разрешить хост `db:27017`.
   - **Авторизация MongoDB для изоляции `fwo` и `fwo_test`:** в конфигурации `db` обязательно включите `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`, `--replSet rs0` и `--keyFile` (в базовом шаблоне `docker-compose.deploy.yml` они не заданы; без включённой авторизации роли `readWrite` не обеспечивают изоляцию).
   - Если `db` вынесена в отдельный `/opt/fwo-db/`, укажите имя её контейнера в `/opt/fwo-prod/.env` как `MONGO_CONTAINER=<имя_контейнера>` (нужно для автобэкапа `mongodump` перед миграциями).
   - Обязательный контракт для CI — имена сервисов `ui`, `server` и теги образов:
     ```yaml
     ui:
       image: ghcr.io/fwo-online/fwo-tg/ui:${IMAGE_TAG:-latest}
     server:
       image: ghcr.io/fwo-online/fwo-tg/backend:${IMAGE_TAG:-latest}
     ```
     *(У `ui` должно быть `env_file: [.env]` или проброс `VITE_API_URL`/`VITE_CHANNEL_URL`, а метку Watchtower для `ui`/`server` лучше убрать, чтобы не конфликтовать с CI.)*
4. Скопировать `.env.deploy.example` в `/opt/fwo-test/.env` и `/opt/fwo-prod/.env` и заполнить значения (Compose читает `env_file: [.env]` при любом запуске, поэтому `.env` нужно создать **до** старта `db`):
   - `test`: `COMPOSE_PROJECT_NAME=fwo-test`, `MONGO=mongodb://fwo_test:<test_pass>@db:27017/fwo_test?replicaSet=rs0&authSource=admin`, отдельные test-бот и test-чат (`BOT_TOKEN`, `BOT_CHATID`, `CHANGELOG_CHAT_ID`), `DEPLOY_ADMIN_IDS` и `GITHUB_DEPLOY_TOKEN` **не задавать**.
   - `prod`: `COMPOSE_PROJECT_NAME=fwo-prod`, `MONGO=mongodb://fwo_prod:<prod_pass>@db:27017/fwo?replicaSet=rs0&authSource=admin`, основной prod-бот + `DEPLOY_ADMIN_IDS` + `GITHUB_DEPLOY_TOKEN` (+ `MONGO_CONTAINER`, если `db` вынесена в `/opt/fwo-db/`).
5. **До первого деплоя `test` или `prod`** поднять общий контейнер `db`, инициализировать `rs0` и создать изолированных пользователей в базе `admin` (в `NODE_ENV=production` сервер использует `authSource: 'admin'`):
   ```bash
   # 1) Запустить общий db (в /opt/fwo-db или /opt/fwo-prod; Compose автоматически подхватит .env, если он есть)
   docker compose up -d db
   # 2) Инициализировать rs0 (при заданных MONGO_INITDB_ROOT_* root-пользователь уже создан
   #    образом при initdb, поэтому вход выполняется с -u/-p; без auth флаги -u/-p не нужны)
   docker exec <db_container> mongosh --quiet \
     -u <root_user> -p <root_pass> --authenticationDatabase admin \
     --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "db:27017" }] })'
   # 3) После выбора PRIMARY создать пользователей fwo_prod и fwo_test
   docker exec -i <db_container> mongosh --quiet \
     -u <root_user> -p <root_pass> --authenticationDatabase admin <<'EOF'
   use admin
   db.createUser({ user: "fwo_prod", pwd: "<prod_pass>", roles: [{ role: "readWrite", db: "fwo" }] })
   db.createUser({ user: "fwo_test", pwd: "<test_pass>", roles: [{ role: "readWrite", db: "fwo_test" }] })
   EOF
   ```
6. Настроить маршрутизацию трафика на хосте (Traefik-лейблы в серверном `docker-compose.yml` или Nginx/Caddy на локальные порты).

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
- БД (восстанавливает только прод-БД `fwo`, не затрагивая `fwo_test`; если `db` вынесена в отдельный контейнер, используйте `docker exec -i <MONGO_CONTAINER>`):
  ```bash
  cd /opt/fwo-prod
  docker compose --env-file .env exec -T db \
    mongorestore --archive --gzip --nsInclude="fwo.*" --drop \
    -u <root_user> -p <root_pass> --authenticationDatabase admin \
    < backups/dump-<timestamp>-<tag>.gz
  ```
