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

run_mongosh() {
  local script="$1"
  docker compose --env-file .env exec -T db sh -eu -c '
    if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD:-}" ]; then
      exec mongosh --quiet -u "${MONGO_INITDB_ROOT_USERNAME}" -p "${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin --eval "$1"
    else
      exec mongosh --quiet --eval "$1"
    fi
  ' _ "${script}"
}

echo "==> Pulling images for ${IMAGE_TAG} (${DEPLOY_ENV})"
docker compose --env-file .env pull

echo "==> Starting MongoDB and ensuring replica set rs0 is PRIMARY"
docker compose --env-file .env up -d db

ping_ok=false
for _ in $(seq 1 30); do
  if run_mongosh "db.runCommand({ ping: 1 }).ok" 2>/dev/null | grep -q "1"; then
    ping_ok=true
    break
  fi
  sleep 1
done
if [[ "${ping_ok}" != "true" ]]; then
  echo "MongoDB did not respond to ping within 30s" >&2
  exit 1
fi

rs_code=$(run_mongosh "try { rs.status(); print(0); } catch (e) { print(e.code || 1); }" \
  | tail -n 1 | tr -d '\r[:space:]')

if [[ "${rs_code}" == "94" ]]; then
  echo "==> Initializing replica set rs0"
  run_mongosh 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "db:27017" }] })'
elif [[ "${rs_code}" != "0" ]]; then
  echo "Unexpected rs.status() error code: ${rs_code}" >&2
  exit 1
fi

primary_ok=false
for _ in $(seq 1 30); do
  if run_mongosh "quit(rs.hello().isWritablePrimary ? 0 : 1)" >/dev/null 2>&1; then
    primary_ok=true
    break
  fi
  sleep 1
done
if [[ "${primary_ok}" != "true" ]]; then
  echo "MongoDB replica set did not become PRIMARY within 30s" >&2
  exit 1
fi

if [[ "${DEPLOY_ENV}" == "prod" ]]; then
  echo "==> Creating MongoDB backup before migrations"
  mkdir -p backups
  DUMP_FILE=""
  trap '[ -n "${DUMP_FILE:-}" ] && rm -f "${DUMP_FILE}.tmp"' EXIT
  DUMP_FILE="backups/dump-$(date -u +%Y%m%dT%H%M%SZ)-${IMAGE_TAG}.gz"
  docker compose --env-file .env exec -T db sh -eu -c '
    if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD:-}" ]; then
      exec mongodump --archive --gzip -u "${MONGO_INITDB_ROOT_USERNAME}" -p "${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin
    else
      exec mongodump --archive --gzip
    fi
  ' > "${DUMP_FILE}.tmp"
  mv "${DUMP_FILE}.tmp" "${DUMP_FILE}"
  DUMP_FILE=""
  ls -1t backups/dump-*.gz | tail -n +6 | xargs -r rm -f
fi

echo "==> Running database migrations in ${IMAGE_TAG}"
docker compose --env-file .env run --rm --no-deps server bun run migrate

echo "==> Updating services to ${IMAGE_TAG}"
docker compose --env-file .env up -d --remove-orphans
printf 'IMAGE_TAG=%s\n' "${IMAGE_TAG}" > .env.release

echo "==> Verifying running containers"
running_services=$(docker compose --env-file .env ps --status running --services)
for svc in server ui; do
  if ! printf '%s\n' "${running_services}" | grep -qx "${svc}"; then
    echo "Service '${svc}' is not running after deploy" >&2
    docker compose --env-file .env ps >&2
    exit 1
  fi
done

echo "==> Checking server /health endpoint inside container"
health_ok=false
for _ in $(seq 1 15); do
  if docker compose --env-file .env exec -T server \
    bun -e 'const r = await fetch("http://127.0.0.1:3000/health"); process.exit(r.ok ? 0 : 1)' \
    >/dev/null 2>&1; then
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
