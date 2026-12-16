#!/usr/bin/env bash
set -euo pipefail

# Copy newest encrypted backup (.sql.enc and .sha256) off the VPS.
# Keep BACKUP_ENCRYPTION_KEY offline and separate from the remote copy.

BACKUP_DIR="${BACKUP_DIR:-/var/backups/hp-gas-ops}"
OFFSITE_MODE="${OFFSITE_MODE:-none}"
OFFSITE_DEST="${OFFSITE_DEST:-}"

LATEST_ENC="$(ls -1t "${BACKUP_DIR}"/hp_gas_backup_*.sql.enc 2>/dev/null | head -n 1 || true)"
if [[ -z "${LATEST_ENC}" ]]; then
  echo "ERROR: No encrypted backup (.sql.enc) found in ${BACKUP_DIR}." >&2
  exit 1
fi
LATEST_SHA="${LATEST_ENC%.sql.enc}.sha256"

case "${OFFSITE_MODE}" in
  rclone)
    # Option 1 (recommended): sync to encrypted private object storage / Google Drive using rclone
    # Configure rclone once as user hpg (`rclone config`), then set in /etc/hp-gas-ops/.env:
    #   OFFSITE_MODE=rclone
    #   OFFSITE_DEST=myremote:hp-gas-ops-backups
    if [[ -z "${OFFSITE_DEST}" ]]; then
      echo "ERROR: Set OFFSITE_DEST (e.g. myremote:hp-gas-ops-backups) for OFFSITE_MODE=rclone." >&2
      exit 1
    fi
    rclone copy "${LATEST_ENC}" "${OFFSITE_DEST}/" --transfers 1
    [[ -f "${LATEST_SHA}" ]] && rclone copy "${LATEST_SHA}" "${OFFSITE_DEST}/" --transfers 1
    echo "Copied backup to rclone destination: ${OFFSITE_DEST}"
    ;;

  rsync_ssh)
    # Option 2: push over SSH to an office NAS or separate backup server
    # Set in /etc/hp-gas-ops/.env:
    #   OFFSITE_MODE=rsync_ssh
    #   OFFSITE_DEST=backupuser@office-backup.example:/srv/hp-gas-backups/
    #   OFFSITE_SSH_KEY=/etc/hp-gas-ops/backup_id_ed25519
    if [[ -z "${OFFSITE_DEST}" ]]; then
      echo "ERROR: Set OFFSITE_DEST (user@host:/path/) for OFFSITE_MODE=rsync_ssh." >&2
      exit 1
    fi
    SSH_CMD="ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
    if [[ -n "${OFFSITE_SSH_KEY:-}" ]]; then
      SSH_CMD="${SSH_CMD} -i ${OFFSITE_SSH_KEY}"
    fi
    rsync -az -e "${SSH_CMD}" "${LATEST_ENC}" "${LATEST_SHA}" "${OFFSITE_DEST}"
    echo "Synced backup via SSH rsync to: ${OFFSITE_DEST}"
    ;;

  none|*)
    echo "NOTE: OFFSITE_MODE is not configured (set OFFSITE_MODE=rclone or OFFSITE_MODE=rsync_ssh in .env)."
    echo "Latest local encrypted backup ready for off-server copy: ${LATEST_ENC}"
    ;;
esac
