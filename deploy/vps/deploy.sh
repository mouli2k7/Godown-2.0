#!/usr/bin/env bash
set -euo pipefail

# Host-neutral release deploy script for Ubuntu VPS.
# Usage (run with sudo or deployment user having systemd restart & DB migration access):
#   REPO_URL=git@github.com:OWNER/PRIVATE-REPO.git MIGRATION_DATABASE_URL=postgresql://hpg_migrator:...@127.0.0.1:5432/hp_gas_ops ./deploy/vps/deploy.sh

APP_ROOT="${APP_ROOT:-/opt/hp-gas-ops}"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
SERVICE_NAME="${SERVICE_NAME:-hp-gas-ops}"
BRANCH="${BRANCH:-main}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/health}"
ENV_FILE="${ENV_FILE:-/etc/hp-gas-ops/.env}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

: "${REPO_URL:?Set REPO_URL to your private GitHub repository SSH/HTTPS URL}"
: "${MIGRATION_DATABASE_URL:?Set MIGRATION_DATABASE_URL (admin/migrator role used only during deploy)}"

PREV_TARGET=""
if [[ -L "${CURRENT_LINK}" ]]; then
  PREV_TARGET="$(readlink -f "${CURRENT_LINK}")"
fi

STAMP="$(date -u +%Y%m%d-%H%M%S)"
NEW_RELEASE="${RELEASES_DIR}/${STAMP}"
mkdir -p "${RELEASES_DIR}"

echo "[1/6] Cloning ${REPO_URL} (${BRANCH}) into ${NEW_RELEASE}..."
git clone --depth 1 --branch "${BRANCH}" "${REPO_URL}" "${NEW_RELEASE}"

echo "[2/6] Installing production dependencies (npm ci --omit=dev)..."
cd "${NEW_RELEASE}"
npm ci --omit=dev

echo "[3/6] Testing pending migrations against a temporary copy of the database..."
VERIFY_DB="hp_gas_ops_mig_verify_${STAMP//[^0-9]/}"
ADMIN_BASE_URL="$(node -e 'const u = new URL(process.argv[1]); u.pathname = "/postgres"; console.log(u.toString());' "${MIGRATION_DATABASE_URL}")"
VERIFY_URL="$(node -e 'const u = new URL(process.argv[1]); u.pathname = "/" + process.argv[2]; console.log(u.toString());' "${MIGRATION_DATABASE_URL}" "${VERIFY_DB}")"

cleanup_verify_db() {
  psql "${ADMIN_BASE_URL}" -v ON_ERROR_STOP=0 -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup_verify_db EXIT

psql "${ADMIN_BASE_URL}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${VERIFY_DB}\";" >/dev/null
pg_dump --no-owner --no-privileges "${MIGRATION_DATABASE_URL}" | psql -v ON_ERROR_STOP=1 "${VERIFY_URL}" >/dev/null
DATABASE_URL="${VERIFY_URL}" node "${NEW_RELEASE}/backend/scripts/migrate.js"
cleanup_verify_db
trap - EXIT
echo "Migration verification passed on temporary copy."

echo "[4/6] Applying migrations to live database..."
DATABASE_URL="${MIGRATION_DATABASE_URL}" node "${NEW_RELEASE}/backend/scripts/migrate.js"

echo "[5/6] Switching symlink ${CURRENT_LINK} -> ${NEW_RELEASE} and restarting ${SERVICE_NAME}..."
ln -sfn "${NEW_RELEASE}" "${CURRENT_LINK}"
systemctl restart "${SERVICE_NAME}"

echo "[6/6] Verifying ${HEALTH_URL}..."
OK=0
for _ in $(seq 1 15); do
  if curl -fsS --max-time 3 "${HEALTH_URL}" | grep -q '"database":"connected"'; then
    OK=1
    break
  fi
  sleep 1
done

if [[ "${OK}" -ne 1 ]]; then
  echo "ERROR: Health check failed after deploy! Rolling back automatically..." >&2
  if [[ -n "${PREV_TARGET}" && -d "${PREV_TARGET}" ]]; then
    ln -sfn "${PREV_TARGET}" "${CURRENT_LINK}"
    systemctl restart "${SERVICE_NAME}" || true
  fi
  exit 1
fi

# Re-apply restricted app user grants in case new tables were added by migrations
if [[ -n "${APP_DB_USER:-}" && -n "${APP_DB_PASSWORD:-}" ]]; then
  DATABASE_URL="${MIGRATION_DATABASE_URL}" APP_DB_USER="${APP_DB_USER}" APP_DB_PASSWORD="${APP_DB_PASSWORD}" \
    node "${CURRENT_LINK}/backend/scripts/setup-app-db-user.js"
fi

# Prune older releases, keeping the newest ${KEEP_RELEASES}
ls -1dt "${RELEASES_DIR}"/* 2>/dev/null | tail -n +"$((KEEP_RELEASES + 1))" | xargs -r rm -rf

echo "Deploy succeeded: ${NEW_RELEASE}"
