# Deployment Readiness Guide (Host-Neutral)

> This guide describes everything any hosting setup needs—cloud VPS, managed Node/PostgreSQL host, or an on-premise dealership PC/server—without choosing a specific vendor yet (**hosting service remains TBD**).

## 1. Runtime & Database Requirements

- **Node.js:** v20 LTS or newer (verified on Node.js 24/20+).
- **PostgreSQL:** 14 or newer (tested locally on PostgreSQL 16 with `pg_dump` / `psql`).
- **System Clock / Timezone:** Server stores timestamps in UTC (`TIMESTAMPTZ`), while business day calculations use **`Asia/Kolkata` (IST)** explicitly in code regardless of host OS timezone.

---

## 2. Required Environment Variables (`.env`)

Copy `.env.example` to `.env` on the host and set real production values:

| Variable | Production Requirement | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Activates `Secure` cookies, HSTS, strict secret checks, and blocks `SCANNER_MODE=simulator` and `seed:demo`. |
| `PORT` | `3000` (or reverse-proxy upstream port) | Port Express binds to. |
| `TRUST_PROXY` | `1` (when behind nginx, Caddy, Cloudflare, or cloud LB) | Ensures real client IP is used for login rate limiting and `req.secure` detects HTTPS. Set `false` if directly exposed. |
| `DATABASE_URL` | PostgreSQL connection URL for restricted app user | Use the non-superuser role from `npm run db:app-user`. Never commit credentials. |
| `SESSION_SECRET` | Random 32+ character string | Server refuses to boot in production if shorter than 32 chars or set to default placeholders. |
| `BIOMETRIC_ENCRYPTION_KEY` | Random 32+ character string | Dedicated AES-256-GCM key for biometric template storage at rest. |
| `BACKUP_ENCRYPTION_KEY` | Random 32+ character string | Encrypts/decrypts daily `pg_dump` archives. Store a recovery copy safely offline. |
| `BACKUP_DIR` | `./backups` (or mounted backup disk) | Directory for encrypted `.sql.enc` archives. |
| `BACKUP_RETENTION_DAYS` | `30` | Prunes server-side backups older than 30 days. |
| `SCANNER_MODE` | `none` (until hardware SDK exists) or `device` | **`simulator` is hard-blocked in `NODE_ENV=production`.** |
| `ADMIN_NAME` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Strong owner credentials | `npm run seed` refuses the default `change-me-1234` password in production. |

---

## 3. First-Time Database Setup (Single Migration Command)

Run migrations with a PostgreSQL superuser or schema-owner connection (e.g. `MIGRATION_DATABASE_URL`):

```bash
npm install --omit=dev
DATABASE_URL="$MIGRATION_DATABASE_URL" npm run migrate
DATABASE_URL="$MIGRATION_DATABASE_URL" npm run seed
DATABASE_URL="$MIGRATION_DATABASE_URL" APP_DB_USER=hpg_app_user APP_DB_PASSWORD="<strong-password>" npm run db:app-user
```

Then configure `.env` `DATABASE_URL` to use **`hpg_app_user`** before starting the app!

> **Never run `npm run seed:demo` on a live dealership database.** `seed-demo.js` automatically aborts if `NODE_ENV=production`.

---

## 4. HTTPS & Reverse Proxy

Production cookies use `Secure` (`httpOnly: true`, `sameSite: "lax"`), which browsers only send over HTTPS (or `http://localhost` during local setup):

1. Terminate TLS (HTTPS) in nginx, Caddy, or your host's load balancer and proxy traffic to `http://127.0.0.1:3000`.
2. Pass standard forwarding headers (`X-Forwarded-Proto`, `X-Forwarded-For`, `Host`) and set `TRUST_PROXY=1` in `.env`.
3. Configure uptime monitoring against **`GET /health`**, which returns HTTP `200` (`{ "status": "ok", "database": "connected" }`) when healthy or `503` when PostgreSQL is unreachable.

---

## 5. Automated Daily Backups

Schedule `npm run backup` daily at ~23:30 IST (after closing physical count) via cron or host scheduler, followed by syncing the encrypted `.sql.enc` and `.sha256` files off the server. See [docs/backup-recovery.md](backup-recovery.md).

---

## 6. Open Hosting Decision

- **Host choice remains open (TBD):** This setup runs identically on a managed Node+Postgres host, a Linux VPS with Caddy/nginx + PostgreSQL, or a local PC/mini-server inside the office/godown network depending on scanner connectivity requirements discovered in hardware validation.
