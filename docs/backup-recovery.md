# Backup and Recovery Procedure (Phase 7a)

> Protects ledger entries, trips, attendance records, physical counts, and staff accounts against server disk failure or accidental loss.

## Proposed Policy Defaults (For Owner Confirmation)

| Setting | Default | Config Variable |
|---|---|---|
| **Backup frequency** | Daily (recommended at 23:30 IST after closing physical count) | Scheduled via cron / host job |
| **Retention on server** | 30 days (`BACKUP_RETENTION_DAYS=30`) | `BACKUP_RETENTION_DAYS` |
| **Off-server copy** | Required after each daily run (encrypted external drive, NAS, or private object storage bucket) | External sync step |
| **Encryption** | Mandatory AES-256-GCM (`.sql.enc`) + SHA-256 checksum (`.sha256`) | `BACKUP_ENCRYPTION_KEY` |
| **Restore drill** | Monthly restore test into a scratch/test PostgreSQL database | `npm run restore` |

---

## Scripts

### Create an Encrypted Backup

```bash
npm run backup
```

What `backend/scripts/backup.js` does:
1. Verifies `DATABASE_URL` and `BACKUP_ENCRYPTION_KEY` (minimum 16 characters; fails immediately if missing).
2. Runs `pg_dump --clean --if-exists --no-owner --no-privileges` against `DATABASE_URL`.
3. Encrypts the SQL dump using **AES-256-GCM** (`enc-v1:<iv>:<tag>:<ciphertext>`) via `backend/src/utils/cryptoBox.js`.
4. Writes `<BACKUP_DIR>/hp_gas_backup_<timestamp>.sql.enc` (mode `0600`) and a matching `.sha256` manifest.
5. Automatically prunes backup artifacts in `BACKUP_DIR` older than `BACKUP_RETENTION_DAYS` (default `30` days).

> **Keep `BACKUP_ENCRYPTION_KEY` in a safe offline location** (separate from the backup files themselves, such as a printed sealed copy with the owner or a password manager). Without that key, encrypted backups cannot be restored.

### Copy Off the Server

Because backups stored only on the same machine do not survive disk or hardware loss, copy `backups/*.sql.enc` and `backups/*.sha256` off the server immediately after each daily run (e.g., to encrypted cloud bucket or off-site NAS/external SSD).

---

## Restore Into a Fresh Database

```bash
createdb hp_gas_restore_test
npm run restore -- --file ./backups/hp_gas_backup_<timestamp>.sql.enc --target-url postgresql://localhost:5432/hp_gas_restore_test
```

What `backend/scripts/restore.js` does:
1. Reads the `.sha256` manifest (if present) and verifies the encrypted file has not been corrupted or altered.
2. Decrypts the payload using `BACKUP_ENCRYPTION_KEY`.
3. Pipes the decrypted SQL into `psql -v ON_ERROR_STOP=1 <target-url>`.

### Post-Restore Verification Checklist (Monthly Drill)

After restoring into a fresh test database:
1. Run `SELECT movement_type, SUM(quantity) FROM stock_ledger_entries GROUP BY movement_type;` or start the app pointing to the test DB and confirm `stock.html` / `/api/stock/balances` match the live system.
2. Sign in with an existing admin or staff account (`POST /api/auth/login`) to confirm password hashes and `users` restored cleanly.
3. Check `GET /health` returns HTTP `200` with `"status": "ok"`.
4. Drop the temporary verification database (`dropdb hp_gas_restore_test`).
