# Vercel Test-Only Deployment Guide

> **TEST-ONLY ENVIRONMENT:** This guide sets up a remote test preview of the **Rajahmundry Gas Company** HP Gas Dealership Operations system on Vercel using an external PostgreSQL database.
> Production behavior and security guards remain unchanged (`NODE_ENV=production`, DB-stored sessions, CSRF checks, strict RBAC on `/pages/*`, and blocked simulator/demo seeds). For production hosting, follow [deployment-vps.md](deployment-vps.md).

---

## Architecture on Vercel

- **Serverless Express Entry:** `api/index.js` reuses a cached Express app (`backend/src/app.js`) and pooled PostgreSQL `pg.Pool` (`backend/src/db.js`) across warm invocations.
- **Full Route & RBAC Preservation:** `vercel.json` routes `/assets/*` (CSS, JS, fonts, images) directly from Vercel's Edge Network with long `immutable` cache headers (`1y` on `?v=` assets, `30d` on fonts), while all HTML (`/pages/*`, `/index.html`), `/health`, and `/api/*` go through `api/index.js` so unauthenticated requests to `/pages/staff.html` or `/pages/dashboard.html` still hit Express `requireAuth` / `requireRole` instead of bypassing auth via static CDN serving.
- **Database-Backed Sessions & SSL:** Sessions live strictly in PostgreSQL (`sessions`, `portal_tab_sessions`, `session_portal_switches`), never in server memory. `createPool()` in `backend/src/db.js` automatically enables TLS/SSL and serverless pool limits (`PG_POOL_MAX`, default `3`, `allowExitOnIdle: true`) when `VERCEL=1` or when `DATABASE_URL` points to an external host.

---

## Step-by-Step Setup

### 1. Provision External PostgreSQL (with SSL)
1. Create a managed PostgreSQL database (for example Neon, Supabase PostgreSQL, Render PostgreSQL, or AWS RDS).
2. Copy the **pooled** connection string with SSL enabled (for example `?sslmode=require`).
3. Verify the database is clean and reachable from your machine over TLS.

### 2. Run Migrations & Seed One Test Admin (from your laptop)
Never run `npm run seed:demo` (it is blocked in `NODE_ENV=production` anyway). From the project root on your laptop:

1. Apply all SQL migrations to the external database:
   ```bash
   DATABASE_URL="postgresql://<ADMIN_USER>:<ADMIN_PASS>@<EXTERNAL_HOST>:5432/<DB>?sslmode=require" npm run migrate
   ```
2. *(Recommended)* Create the restricted application DB user (`hpg_app_user`) with append-only permissions on `audit_log`, `stock_ledger_entries`, and `trip_revisions`:
   ```bash
   DATABASE_URL="postgresql://<ADMIN_USER>:<ADMIN_PASS>@<EXTERNAL_HOST>:5432/<DB>?sslmode=require" \
   APP_DB_USER="hpg_app_user" \
   APP_DB_PASSWORD="<STRONG_12_PLUS_CHAR_PASSWORD>" \
   npm run db:app-user
   ```
   Then set Vercel's `DATABASE_URL` to connect as `hpg_app_user`.
3. Seed **one test administrator** using the real seed script with a strong password (`NODE_ENV=production`):
   ```bash
   NODE_ENV=production \
   DATABASE_URL="postgresql://<ADMIN_OR_APP_USER>:<PASS>@<EXTERNAL_HOST>:5432/<DB>?sslmode=require" \
   SESSION_SECRET="$(openssl rand -hex 32)" \
   ADMIN_NAME="Test Owner" \
   ADMIN_USERNAME="admin" \
   ADMIN_PASSWORD="<STRONG_TEST_ADMIN_PASSWORD>" \
   npm run seed
   ```

### 3. Configure Vercel Project & Environment Variables
Import the private GitHub repository into Vercel (do **not** commit secrets or `.env` files to the repository).

In **Vercel Project Settings -> Environment Variables**, configure:

| Variable | Required Value (Test Deployment) | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Refuses `SCANNER_MODE=simulator` and `seed:demo`; enables `Secure` cookies & HSTS |
| `DATABASE_URL` | `postgresql://...?sslmode=require` | Pooled external PostgreSQL connection string (`hpg_app_user` recommended) |
| `SESSION_SECRET` | `openssl rand -hex 32` | Must be `>= 32` random characters |
| `BIOMETRIC_ENCRYPTION_KEY` | `openssl rand -hex 32` | Dedicated 32+ char key for AES-256-GCM at-rest encryption |
| `TRUST_PROXY` | `1` | Required behind Vercel's HTTPS reverse proxy for `req.secure`, CSRF origin checks, and client IP headers |
| `SCANNER_MODE` | `none` | Production guard blocks `simulator` |
| `REQUIRE_TRUSTED_KIOSK` | `true` | Keep `true` for real security testing (admin can register a test browser under **Staff accounts -> Trusted kiosk devices**) |
| `ADMIN_IDLE_TIMEOUT_MINUTES` | `30` | Idle session timeout for Admin |
| `ADMIN_SESSION_HOURS` | `4` | Max Admin session lifetime |
| `PG_POOL_MAX` | `5` | *(Optional)* Caps connections per serverless function instance |
| `PG_SSL_REJECT_UNAUTHORIZED` | `true` | *(Optional)* Set `true` if your PostgreSQL host certificate verifies against standard root CAs |

Keep **Build Command** empty/default (no build step required) and deploy.

### 4. Post-Deploy Verification
1. Open `https://<your-vercel-app>.vercel.app/health` — confirm HTTP `200` with `{"status":"ok","database":"connected","scannerMode":"none"}`.
2. Open `https://<your-vercel-app>.vercel.app/pages/staff.html` in an incognito window — confirm HTTP `401 Sign in required` (proving Vercel routes `/pages/*` through Express RBAC).
3. Sign in on `/pages/login.html` with your seeded test admin (`ADMIN_USERNAME` / `ADMIN_PASSWORD`), verify cookie flags (`HttpOnly`, `Secure`, `SameSite=Lax`), set up Admin 2FA on **My profile**, and test operations cleanly.

---

## What Does NOT Work on Vercel

Because Vercel is stateless serverless hosting rather than a single Ubuntu server:

1. **Encrypted Backups & Restore (`npm run backup` / `npm run restore`):**
   - Serverless functions do not include `pg_dump` or `psql` client binaries and only have ephemeral `/tmp` storage.
   - `deploy/vps/hp-gas-backup.timer` (`23:30 IST` schedule) and off-server `rsync`/`scp` scripts cannot run on Vercel.
   - Rely on your external PostgreSQL provider's automated snapshots/backups while testing on Vercel.
2. **CLI & Maintenance Scripts (`npm run migrate`, `npm run seed`, `npm run db:app-user`, `npm run perf:check`, `npm run cleanup:simulator`):**
   - These scripts must be executed from a developer/operator terminal against the external `DATABASE_URL`, not triggered inside Vercel HTTP requests.
3. **Physical Fingerprint Scanner (`SCANNER_MODE=device`):**
   - USB/serial fingerprint hardware connected at the godown office PC cannot attach to remote Vercel serverless functions. Only `SCANNER_MODE=none` (manual/admin-override flows) can run on Vercel.
4. **Shared Login Brute-Force Rate Limiting (`express-rate-limit`):**
   - `backend/src/middleware/rateLimit.js` uses default in-memory `MemoryStore`. On serverless instances, cold starts or horizontal scaling reset/split the counter per instance rather than sharing a single global IP counter. *(Admin TOTP 2FA lockouts **are** persisted in PostgreSQL `users` rows and remain strictly enforced across instances.)*
5. **VPS Daemon & Host Hardening (`deploy/vps/`):**
   - `systemd` service auto-restart, Caddy/nginx TLS termination, UFW firewall, fail2ban, and host health/disk monitors (`hp-gas-monitor.service`) apply only to the Ubuntu VPS.

---

## What Must Be Re-Tested on the Real VPS Before Go-Live

Before switching dealership operations to live traffic on the Ubuntu LTS VPS ([deployment-vps.md](deployment-vps.md)):

1. **Restricted PostgreSQL Role (`npm run db:app-user`):** Confirm the live app connects as `hpg_app_user` and cannot `UPDATE`/`DELETE`/`TRUNCATE` `audit_log`, `stock_ledger_entries`, or `trip_revisions`.
2. **Automated Encrypted Backup & Restore Drill:** Run `npm run backup` at `23:30 IST` via `hp-gas-backup.timer`, verify off-server encrypted copy + `.sha256` checksum, and prove a full restore into a scratch DB with matching stock balances and login.
3. **Persistent Rate Limiting & Firewall:** Re-test 5 failed login attempts -> HTTP `429` against the single stateful Node process behind Caddy/nginx (`TRUST_PROXY=1`), plus SSH key-only login, UFW (`22/80/443`), and `fail2ban`.
4. **Godown Hardware & Kiosk Flow:** Test real phones/tablets at the godown, register real kiosk browsers (`REQUIRE_TRUSTED_KIOSK=true`), and verify the physical fingerprint scanner adapter (`SCANNER_MODE=device`) end-to-end.
