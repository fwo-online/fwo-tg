#!/usr/bin/env bash
set -euo pipefail

: "${IMAGE_TAG:?IMAGE_TAG is required}"
: "${DEPLOY_PATH:?DEPLOY_PATH is required}"
: "${DEPLOY_ENV:?DEPLOY_ENV is required}"

if [[ ! "${IMAGE_TAG}" =~ ^sha-[0-9a-f]{7,40}$ ]]; then
  echo "Invalid IMAGE_TAG: ${IMAGE_TAG}" >&2
  exit 1
fi

if [[ "${DEPLOY_ENV}" != "test" && "${DEPLOY_ENV}" != "prod" ]]; then
  echo "Invalid DEPLOY_ENV: ${DEPLOY_ENV}" >&2
  exit 1
fi

if [[ ! -d "${DEPLOY_PATH}" ]]; then
  echo "DEPLOY_PATH does not exist: ${DEPLOY_PATH}" >&2
  exit 1
fi

cd "${DEPLOY_PATH}"

if [[ ! -f docker-compose.yml && ! -f docker-compose.yaml && ! -f compose.yml && ! -f compose.yaml ]]; then
  echo "Missing compose file (docker-compose.yml / compose.yml) in ${DEPLOY_PATH}" >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  echo "Missing .env in ${DEPLOY_PATH}" >&2
  exit 1
fi

export IMAGE_TAG

read_env_var() {
  local key="$1"
  local raw
  raw=$(grep -E "^${key}=" .env | tail -n 1 | cut -d= -f2- || true)
  raw="${raw#"${raw%%[![:space:]]*}"}"
  raw="${raw%"${raw##*[![:space:]]}"}"
  raw="${raw%\"}"
  raw="${raw#\"}"
  raw="${raw%\'}"
  raw="${raw#\'}"
  printf '%s' "${raw}"
}

MONGO_CONTAINER=$(read_env_var "MONGO_CONTAINER")
if [[ -n "${MONGO_CONTAINER}" && ! "${MONGO_CONTAINER}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  echo "Invalid MONGO_CONTAINER: ${MONGO_CONTAINER}" >&2
  exit 1
fi

MONGO_DB=$(read_env_var "MONGO_DB")
if [[ -z "${MONGO_DB}" ]]; then
  mongo_uri=$(read_env_var "MONGO")
  mongo_no_query="${mongo_uri%%\?*}"
  mongo_path="${mongo_no_query#*://}"
  if [[ "${mongo_path}" == */* ]]; then
    MONGO_DB="${mongo_path#*/}"
    MONGO_DB="${MONGO_DB%%/*}"
  fi
fi
MONGO_DB="${MONGO_DB:-fwo}"

if [[ ! "${MONGO_DB}" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "Invalid MONGO_DB: ${MONGO_DB}" >&2
  exit 1
fi

has_local_db=false
if docker compose --env-file .env config --services < /dev/null | grep -qx "db"; then
  has_local_db=true
fi

# Always redirect stdin from /dev/null so child docker commands never consume
# remaining script lines when invoked via `ssh ... bash -s < deploy-remote.sh`.
exec_db() {
  if [[ "${has_local_db}" == "true" ]]; then
    docker compose --env-file .env exec -T db "$@" < /dev/null
  elif [[ -n "${MONGO_CONTAINER}" ]]; then
    docker exec "${MONGO_CONTAINER}" "$@" < /dev/null
  else
    echo "No local 'db' service and MONGO_CONTAINER is not set" >&2
    return 1
  fi
}

wait_for_db_ping() {
  local ping_ok=false
  for _ in $(seq 1 30); do
    if exec_db mongosh --quiet --eval "db.runCommand({ ping: 1 }).ok" 2>/dev/null | grep -q "1"; then
      ping_ok=true
      break
    fi
    sleep 1
  done
  if [[ "${ping_ok}" != "true" ]]; then
    echo "MongoDB did not respond to ping within 30s" >&2
    exit 1
  fi
}

wait_for_db_primary() {
  local primary_ok=false
  for _ in $(seq 1 30); do
    if exec_db mongosh --quiet --eval "quit(rs.hello().isWritablePrimary ? 0 : 1)" >/dev/null 2>&1; then
      primary_ok=true
      break
    fi
    sleep 1
  done
  if [[ "${primary_ok}" != "true" ]]; then
    echo "MongoDB replica set did not become PRIMARY within 30s" >&2
    exit 1
  fi
}

echo "==> Pulling images for ${IMAGE_TAG} (${DEPLOY_ENV})"
docker compose --env-file .env pull < /dev/null

if [[ "${has_local_db}" == "true" ]]; then
  echo "==> Starting local MongoDB and ensuring replica set rs0 is PRIMARY"
  docker compose --env-file .env up -d db < /dev/null
  wait_for_db_ping

  # Wait until mongod finishes initial standalone initdb (code 76 NoReplicationEnabled)
  # and reports either initialized (0) or NotYetInitialized (94).
  rs_code=""
  for _ in $(seq 1 30); do
    rs_code=$(exec_db sh -eu -c '
      if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD:-}" ]; then
        out=$(mongosh --quiet -u "${MONGO_INITDB_ROOT_USERNAME}" -p "${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin --eval "try { rs.status(); print(0); } catch (e) { print(e.code || 1); }" 2>/dev/null || true)
        code=$(printf "%s\n" "$out" | tail -n 1 | tr -d "\r[:space:]")
        if [ "$code" = "0" ] || [ "$code" = "94" ]; then
          printf "%s\n" "$code"
          exit 0
        fi
      fi
      mongosh --quiet --eval "try { rs.status(); print(0); } catch (e) { print(e.code || 1); }" 2>/dev/null || true
    ' | tail -n 1 | tr -d '\r[:space:]')

    if [[ "${rs_code}" == "0" || "${rs_code}" == "94" ]]; then
      break
    fi
    sleep 1
  done

  if [[ "${rs_code}" == "94" ]]; then
    echo "==> Initializing replica set rs0"
    exec_db sh -eu -c '
      if mongosh --quiet --eval '\''rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "db:27017" }] })'\'' >/dev/null 2>&1; then
        exit 0
      fi
      if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD:-}" ]; then
        exec mongosh --quiet -u "${MONGO_INITDB_ROOT_USERNAME}" -p "${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin --eval '\''rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "db:27017" }] })'\''
      fi
      exit 1
    '
  elif [[ "${rs_code}" != "0" ]]; then
    echo "Unexpected rs.status() result after 30s: '${rs_code}'" >&2
    exit 1
  fi

  wait_for_db_primary
elif [[ -n "${MONGO_CONTAINER}" ]]; then
  echo "==> Verifying external shared MongoDB container '${MONGO_CONTAINER}' is PRIMARY"
  wait_for_db_ping
  wait_for_db_primary
else
  echo "==> Using external shared MongoDB (no local db service in compose)"
fi

if [[ "${DEPLOY_ENV}" == "prod" ]]; then
  if [[ "${has_local_db}" != "true" && -z "${MONGO_CONTAINER}" ]]; then
    echo "Prod deploy requires either a local 'db' service or MONGO_CONTAINER in .env to create a backup before migrations" >&2
    exit 1
  fi

  echo "==> Creating MongoDB backup for database '${MONGO_DB}' before migrations"
  mkdir -p backups
  DUMP_FILE=""
  trap '[ -n "${DUMP_FILE:-}" ] && rm -f "${DUMP_FILE}.tmp"' EXIT
  DUMP_FILE="backups/dump-$(date -u +%Y%m%dT%H%M%SZ)-${IMAGE_TAG}.gz"
  exec_db sh -eu -c '
    if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD:-}" ]; then
      exec mongodump --db="$1" --archive --gzip -u "${MONGO_INITDB_ROOT_USERNAME}" -p "${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin
    else
      exec mongodump --db="$1" --archive --gzip
    fi
  ' _ "${MONGO_DB}" > "${DUMP_FILE}.tmp"
  mv "${DUMP_FILE}.tmp" "${DUMP_FILE}"
  DUMP_FILE=""
  ls -1t backups/dump-*.gz | tail -n +6 | xargs -r rm -f
fi

echo "==> Running database migrations in ${IMAGE_TAG} (db: ${MONGO_DB})"
docker compose --env-file .env run --rm --no-deps server bun run migrate < /dev/null

echo "==> Updating services to ${IMAGE_TAG}"
docker compose --env-file .env up -d --remove-orphans < /dev/null
printf 'IMAGE_TAG=%s\n' "${IMAGE_TAG}" > .env.release

echo "==> Verifying running containers"
running_services=$(docker compose --env-file .env ps --status running --services < /dev/null)
for svc in server ui; do
  if ! printf '%s\n' "${running_services}" | grep -qx "${svc}"; then
    echo "Service '${svc}' is not running after deploy" >&2
    docker compose --env-file .env ps < /dev/null >&2
    exit 1
  fi
done

echo "==> Checking server /health endpoint inside container"
health_ok=false
for _ in $(seq 1 15); do
  if docker compose --env-file .env exec -T server \
    bun -e 'const r = await fetch("http://127.0.0.1:3000/health"); process.exit(r.ok ? 0 : 1)' \
    < /dev/null >/dev/null 2>&1; then
    health_ok=true
    break
  fi
  sleep 1
done
if [[ "${health_ok}" != "true" ]]; then
  echo "Health check failed on server:3000/health" >&2
  exit 1
fi

echo "==> Deploy complete: ${DEPLOY_ENV} is now running ${IMAGE_TAG}"
