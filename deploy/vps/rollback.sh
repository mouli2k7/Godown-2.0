#!/usr/bin/env bash
set -euo pipefail

# Roll back /opt/hp-gas-ops/current to the previous release directory and verify /health.
# Note: Only roll back code to a release compatible with the current DB schema;
# if a migration must be undone, restore from the pre-deploy encrypted backup (`npm run restore`).

APP_ROOT="${APP_ROOT:-/opt/hp-gas-ops}"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
SERVICE_NAME="${SERVICE_NAME:-hp-gas-ops}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/health}"

CURRENT_TARGET="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
TARGET_RELEASE="${1:-}"

if [[ -z "${TARGET_RELEASE}" ]]; then
  TARGET_RELEASE="$(ls -1dt "${RELEASES_DIR}"/* 2>/dev/null | grep -vxF "${CURRENT_TARGET}" | head -n 1 || true)"
fi

if [[ -z "${TARGET_RELEASE}" || ! -d "${TARGET_RELEASE}" ]]; then
  echo "ERROR: No previous release directory found in ${RELEASES_DIR}." >&2
  exit 1
fi

echo "Rolling back ${CURRENT_LINK} -> ${TARGET_RELEASE}..."
ln -sfn "${TARGET_RELEASE}" "${CURRENT_LINK}"
systemctl restart "${SERVICE_NAME}"

for _ in $(seq 1 15); do
  if curl -fsS --max-time 3 "${HEALTH_URL}" | grep -q '"database":"connected"'; then
    echo "Rollback succeeded and /health passed: ${TARGET_RELEASE}"
    exit 0
  fi
  sleep 1
done

echo "ERROR: Health check failed after rollback." >&2
exit 1
