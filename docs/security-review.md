# Security Review & Hardening (Phase 7a)

> Audited and updated for the HP Gas Dealership Operations Management System (Node.js / Express / PostgreSQL).

## Summary of Controls Verified & Fixed

| Area | Status | Implementation Details |
|---|---|---|
| Session cookies | Verified | Cookie `hpg_sid` set with `httpOnly: true`, `sameSite: "lax"`, `secure: true` when `NODE_ENV=production`, 12h TTL; random 256-bit token hashed with HMAC-SHA256 before storing in `sessions`. |
| CSRF protection | Added | `createCsrfProtection` (`backend/src/middleware/security.js`): checks `Sec-Fetch-Site` (blocks `cross-site`), validates `Origin`/`Referer` host match, rejects non-JSON state-changing bodies (`form-urlencoded`/`text/plain`), and validates constant-time double-submit token (`hpg_csrf` cookie + `X-CSRF-Token` header via `GET /api/auth/csrf`, sent automatically by `assets/js/api.js`). |
| Security headers | Added | `securityHeaders` disables `X-Powered-By`, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Content-Security-Policy` (`frame-ancestors 'none'`, `object-src 'none'`, `connect-src 'self'`), and `Strict-Transport-Security` over HTTPS in production. |
| Reverse proxy & IP trust | Added | `TRUST_PROXY` parsed in `backend/src/config.js` and applied with `app.set("trust proxy", ...)` so login rate limiting and `req.secure` reflect actual client IP / HTTPS behind nginx or Caddy. |
| SQL injection protection | Verified | Every query across `backend/src/` uses parameterized `$1, $2, ...` bindings through `pg` pool (`pool.query` / `client.query`). Zero string-concatenated user SQL values. |
| Input validation & caps | Verified + Hardened | Server validates integer quantities, enum categories, IST dates, and permission ownership on every route. JSON request body limit capped at `256kb`. |
| Login rate limiting & generic errors | Fixed | `createLoginRateLimiter` limits failed logins (`5` failed attempts per 15 min window). `POST /api/auth/login` runs `bcrypt.compare` against a dummy hash when the username is missing so timing cannot enumerate accounts, returning generic `"Invalid username or password."` before checking `active`. |
| Demo credentials & production guards | Fixed | `backend/src/config.js` rejects `SCANNER_MODE=simulator` and weak/short `SESSION_SECRET` (<32 chars) in `NODE_ENV=production`. `backend/scripts/seed.js` rejects default `"change-me-1234"` in production. `backend/scripts/seed-demo.js` refuses `NODE_ENV=production`. `pages/login.html`, `index.html`, and `assets/js/ui.js` remove/hide `.proto-only` and sample credentials in HTTP/HTTPS server mode. |
| Secrets hygiene | Verified | Secrets (`DATABASE_URL`, `SESSION_SECRET`, `BIOMETRIC_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `APP_DB_PASSWORD`) live exclusively in `.env` (git-ignored). |
| Biometric templates at rest & in APIs | Hardened | `backend/src/routes/employees.js` combines keyed HMAC-SHA256 protection with AES-256-GCM encryption (`enc-v1:...` envelope in `backend/src/utils/cryptoBox.js`) before writing `fingerprint_templates.template_hash`. No API selects or returns `template_hash` or raw biometric templates. |
| Append-only ledger & restricted DB role | Hardened | PostgreSQL triggers prevent `UPDATE`/`DELETE` on `audit_log` and `stock_ledger_entries` and block unauthorized edits on confirmed trips. In addition, `backend/scripts/setup-app-db-user.js` creates a restricted non-superuser role (`hpg_app_user`, `NOSUPERUSER NOCREATEDB NOCREATEROLE`) granted **only `SELECT, INSERT`** on `audit_log`, `stock_ledger_entries`, and `trip_revisions` (and no `DELETE` on any business table except `sessions`). |
| Error logging & responses | Fixed | Global error handler in `backend/src/app.js` logs only `{ method, path, code, message }` and returns generic messages in HTTP responses—never stack traces, passwords, cookies, or tokens. |

## `npm audit` Check

- Run on **2026-12-16**:
  - `npm audit --omit=dev`: **0 vulnerabilities** (`found 0 vulnerabilities`).
  - `npm audit` (including dev dependencies): **0 vulnerabilities** (`found 0 vulnerabilities`).
- Re-run `npm audit` monthly or before every release.

## Remaining Environment / Post-7a Items

1. **Real fingerprint scanner template handling:** When a physical scanner SDK is chosen later (`SCANNER_MODE=device`), verify whether vendor matching happens on-device/in-helper or via encrypted stored template bytes so raw fingerprint images are still never accepted or stored.
2. **Hosting TLS termination:** HTTPS certificate setup and firewall rules remain open until a hosting provider or local-server hardware setup is selected.
3. **Restricted app DB role in production:** Ensure production `.env` `DATABASE_URL` uses the restricted `hpg_app_user` credentials (`npm run db:app-user`) rather than a PostgreSQL superuser, keeping superuser credentials only for migrations and backups.
