#!/usr/bin/env bash
set -euo pipefail

# Daily server health, backup freshness (<26h), and disk-space monitor.
# Run as root or hpg via systemd timer or cron; exits non-zero on failure.

HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/health}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/hp-gas-ops}"
MAX_DISK_PERCENT="${MAX_DISK_PERCENT:-85}"
MAX_BACKUP_AGE_MINUTES="${MAX_BACKUP_AGE_MINUTES:-1560}" # 26 hours

# 1. Application & DB health check
HEALTH_BODY="$(curl -fsS --max-time 10 "${HEALTH_URL}")" || {
  echo "ALERT: Health check failed on ${HEALTH_URL}" >&2
  exit 1
}
if ! grep -q '"database":"connected"' <<<"${HEALTH_BODY}"; then
  echo "ALERT: Database unhealthy in /health response: ${HEALTH_BODY}" >&2
  exit 1
fi

# 2. Check newest encrypted backup is under 26 hours old
RECENT_BACKUP="$(find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'hp_gas_backup_*.sql.enc' -mmin "-${MAX_BACKUP_AGE_MINUTES}" 2>/dev/null | head -n 1 || true)"
if [[ -z "${RECENT_BACKUP}" ]]; then
  echo "ALERT: No encrypted backup newer than 26 hours found in ${BACKUP_DIR}." >&2
  exit 1
fi

# 3. Check root disk utilization
DISK_USED="$(df -P / | awk 'NR==2 {gsub(/%/,"",$5); print $5}')"
if [[ -z "${DISK_USED}" || "${DISK_USED}" -ge "${MAX_DISK_PERCENT}" ]]; then
  echo "ALERT: Disk usage on / is ${DISK_USED}% (threshold ${MAX_DISK_PERCENT}%)." >&2
  exit 1
fi

echo "OK: health=connected newest_backup=$(basename "${RECENT_BACKUP}") disk=${DISK_USED}%"
