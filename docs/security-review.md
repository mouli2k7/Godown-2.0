# Security Review & Hardening (Phase 7a)

> Audited and updated for the HP Gas Dealership Operations Management System (Node.js / Express / PostgreSQL).

## Summary of Controls Verified & Fixed

| Area | Status | Implementation Details |
|---|---|---|
| Session cookies | Verified | Cookie `hpg_sid` set with `httpOnly: true`, `sameSite: "lax"`, `secure: true` when `NODE_ENV=production`, 12h TTL; random 256-bit token hashed with HMAC-SHA256 before storing in `sessions`. |
| CSRF protection | Added | `createCsrfProtection` (`backend/src/middleware/security.js`): checks `Sec-Fetch-Site` (blocks `cross-site`), validates `Origin`/`Referer` host match, rejects non-JSON state-changing bodies (`form-urlencoded`/`text/plain`), and validates constant-time double-submit token (`hpg_csrf` cookie + `X-CSRF-Token` header via `GET /api/auth/csrf`, sent automatically by `assets/js/api.js`). |
| Security headers | Added | `securityHeaders` disables `X-Powered-By`, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Content-Security-Policy` (`frame-ancestors 'none'`, `object-src 'none'`, `connect-src 'self'`), and `Strict-Transport-Security` over HTTPS in production. |
| Reverse proxy & IP trust | Added | `TRUST_PROXY` parsed in `backend/src/config.js` and applied with `app.set("trust proxy", ...)` (defaulting to `1` automatically when `VERCEL=1` and `TRUST_PROXY` is unset) so rate limiting and `req.secure` reflect actual client IP / HTTPS behind Vercel, nginx, or Caddy. |
| SQL injection protection | Verified | Every query across `backend/src/` uses parameterized `$1, $2, ...` bindings through `pg` pool (`pool.query` / `client.query`). Zero string-concatenated user SQL values. |
| Input validation & caps | Verified + Hardened | Server validates integer quantities, enum categories, IST dates, email syntax, string lengths (`<= 128` char password bound, `<= 120` char name/designation, `<= 64` char username, `<= 500` char reason), and rejects ASCII control characters/NUL bytes. JSON request body limit capped at `256kb`. |
| Login & API rate limiting | Fixed + Expanded | `createLoginRateLimiter` limits failed logins (`5` / `15 min`), `createAuthChallengeRateLimiter` limits `/api/auth/login/verify-2fa`, `/api/auth/totp/*`, and `/api/auth/impersonate` (`25` / `15 min`), and `createApiRateLimiter` enforces an overall `/api` cap (`300` / `min`). `POST /api/auth/login` uses constant-path `bcrypt.compare` against a dummy hash when missing and returns generic errors. |
| CORS & cross-origin guard | Hardened | `createCorsGuard()` (`backend/src/middleware/security.js`) blocks cross-origin `Origin` headers on all `/api/*` methods (`GET`, `POST`, `OPTIONS`) with `403`, never sends `Access-Control-Allow-Origin: *`, and sets `Cross-Origin-Resource-Policy: same-origin` plus `X-Permitted-Cross-Domain-Policies: none`. |
| Session revocation on password change | Fixed | Changing a user's password via `/api/users/:id`, `/api/employees/:id/profile`, or `/api/employees/profile-requests/:reqId/approve` revokes all existing sessions for that user (preserving only the changer's current session when updating own profile). |
| Demo credentials & production guards | Fixed | `backend/src/config.js` rejects `SCANNER_MODE=simulator`, weak/placeholder `SESSION_SECRET` / `BIOMETRIC_ENCRYPTION_KEY`, and `<32`-char keys in `NODE_ENV=production`. Hardcoded cryptographic key fallbacks removed from `profileService.js` and `employees.js`. `backend/scripts/seed.js` rejects default `"change-me-1234"` in production and `seed-demo.js` refuses `NODE_ENV=production`. |
| Secrets & exposed files hygiene | Verified + Hardened | `.env` is git-ignored and was never committed in git history; `.vercelignore` excludes `.env*`, `.env.example`, `.git/`, `docs/`, `deploy/`, `tests/`, `DESIGN.md`, `README.md`; `express.static(..., { dotfiles: "ignore" })` blocks dotfiles; HTTP routes return `404` for `/.env`, `/.git/*`, `/backend/*`, `/database/*`, `/package.json`. |
| Biometric templates at rest & in APIs | Hardened | `backend/src/routes/employees.js` combines keyed HMAC-SHA256 protection with AES-256-GCM encryption (`enc-v1:...` envelope in `backend/src/utils/cryptoBox.js`) before writing `fingerprint_templates.template_hash`. No API selects or returns `template_hash` or raw biometric templates. |
| Append-only ledger & restricted DB role | Hardened | PostgreSQL triggers prevent `UPDATE`/`DELETE` on `audit_log` and `stock_ledger_entries` and block unauthorized edits on confirmed trips. In addition, `backend/scripts/setup-app-db-user.js` creates a restricted non-superuser role (`hpg_app_user`, `NOSUPERUSER NOCREATEDB NOCREATEROLE`) granted **only `SELECT, INSERT`** on `audit_log`, `stock_ledger_entries`, and `trip_revisions` (and no `DELETE` on any business table except `sessions`). |
| Error logging & responses | Fixed | Global error handler in `backend/src/app.js` logs only `{ method, path, code, message }` and returns generic messages in HTTP responses—never stack traces, passwords, cookies, or tokens. |

## `npm audit` Check

- Run on **2026-12-18**:
  - `npm audit --omit=dev`: **0 vulnerabilities** (`found 0 vulnerabilities`).
  - `npm audit` (including dev dependencies): **0 vulnerabilities** (`found 0 vulnerabilities`).
  - Major updates intentionally held at latest compatible semver (`express` 4.22.3, `express-rate-limit` 7.5.1, `bcryptjs` 2.4.3, `dotenv` 16.6.1) to preserve Express 4 / CommonJS route compatibility.
- Re-run `npm audit` monthly or before every release.

## Remaining Environment / Post-7a Items

1. **Real fingerprint scanner template handling:** When a physical scanner SDK is chosen later (`SCANNER_MODE=device`), verify whether vendor matching happens on-device/in-helper or via encrypted stored template bytes so raw fingerprint images are still never accepted or stored.
2. **Hosting TLS termination:** Covered in Phase 7b setup via [docs/deployment-vps.md](deployment-vps.md) (Caddy or nginx + Let's Encrypt); provider selection remains open until deployment.
3. **Restricted app DB role in production:** Ensure production `.env` `DATABASE_URL` uses the restricted `hpg_app_user` credentials (`npm run db:app-user`) rather than a PostgreSQL superuser, keeping `hpg_migrator` only for migrations and backups.

---

## Phase 7b VPS & Remote-Access Controls

| Control | Status | Details |
|---|---|---|
| Admin two-step verification (TOTP) | Implemented | RFC 6238 SHA-1 TOTP (`backend/src/utils/totp.js`, 30s step, ±1 step window, anti-replay `totp_last_used_step`), TOTP secrets encrypted at rest with AES-256-GCM (`enc-v1:...`). |
| Recovery codes | Implemented | 8 single-use codes (`XXXX-XXXX-XXXX`), HMAC-SHA256 hashed in `totp_recovery_codes`, atomically marked `used_at` on use, regenerable by Admin with password + TOTP code. |
| 2FA brute-force lockout & Admin timeout | Implemented | 5 consecutive failed 2FA attempts lock the admin account for 15 minutes (`HTTP 423`, logged as `admin_2fa_lockout`). Admin sessions enforce 30-minute inactivity timeout (`last_activity_at` + `max_idle_minutes`) and 4-hour max lifetime. |
| Trusted kiosk device boundary | Implemented | `trusted_kiosk_devices` table stores HMAC-SHA256 hashed device tokens. `POST /api/attendance/scan`, `POST /api/trips/:id/confirm-dispatch`, and `POST /api/trips/:id/confirm-return` require an active scoped kiosk token (`httpOnly` `hpg_kiosk` cookie or `X-Kiosk-Token`) when `NODE_ENV=production` or `REQUIRE_TRUSTED_KIOSK=true`. Registration and revocation write to `audit_log`. |
| VPS network & host isolation | Documented & Scripted | Ubuntu LTS setup (`docs/deployment-vps.md`, `deploy/vps/`): SSH keys only (no root/password login), UFW `22/80/443`, `fail2ban`, `unattended-upgrades`, localhost-only PostgreSQL, non-root `systemd` unit, `.env` mode `0600`. |
