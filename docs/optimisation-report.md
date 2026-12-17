# Performance & Efficiency Optimisation Report

> **Branch:** `optimisation`  
> **Target deployment:** Vercel (serverless) + Supabase PostgreSQL (transaction pooler) for ~20 staff in Rajahmundry, India (phones + office PCs); final production host remains an Ubuntu LTS VPS ([deployment-vps.md](deployment-vps.md)).  
> **Scope constraint:** Zero changes to business rules, RBAC, append-only stock ledger/audit log triggers, CSRF, security headers, biometric encryption, trusted kiosk checks, Admin 2FA, or Supabase RLS.

---

## Step 1: Baseline Measurement (Before Any Code Changes)

### Environment & Reachability Note
- **Deployed Vercel URL:** Not recorded in the repository (`vercel` CLI not installed locally and `.vercel/` absent), so live Vercel cold/warm timings could not be queried from this machine. Measurements below were taken on `127.0.0.1` against an isolated PostgreSQL 16 test database (`hp_gas_ops_perf`) populated with **1 year of realistic synthetic data** via [perf-check.js](../backend/scripts/perf-check.js):
  - `attendance_records`: **7,300** rows
  - `trips`: **3,650** rows
  - `stock_ledger_entries`: **11,317** rows
  - `physical_stock_counts`: **365** rows
  - `audit_log`: **20,000** rows
  - `pending_orders`: **365** rows
  - `users`: **20** rows
- **Region audit:**
  - **Supabase region (from `.env` `DATABASE_URL` pooler hostname):** `aws-0-ap-northeast-1.pooler.supabase.com` (**Tokyo / `ap-northeast-1`**).
  - **Vercel function region (baseline [vercel.json](../vercel.json)):** Unset (defaults to Vercel **`iad1` / US East**) — causing cross-Pacific RTT per DB query!
- **Cold init time (local migrations + `createPool` + `createApp`):** `478.31 ms`
- **Login (`POST /api/auth/login`):** `17.88 ms`, **4 DB queries**

---

### Baseline API & Page Benchmarks (5 Warm Runs + 1 Cold Run, 1-Year Synthetic Data)

| Route | Status | Cold (ms) | Warm Avg (ms) | Warm Max (ms) | DB Queries | Body Bytes | Compression |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `/api/corrections/targets` | 200 | 73.45 | **74.68** | 75.99 | **6** | **8,507,570 B (8.51 MB)** | `none` |
| `/api/audit-log` | 200 | 70.07 | **70.87** | 72.84 | 3 | **6,976,696 B (6.98 MB)** | `none` |
| `/api/stock/ledger` | 200 | 60.11 | **58.19** | 59.77 | 5 | **7,251,470 B (7.25 MB)** | `none` |
| `/api/reports/daily?date=2025-12-15` | 200 | 45.56 | **46.84** | 48.35 | **8** | 1,832 B | `none` |
| `/api/attendance?from=2025-01-01&to=2025-12-31` | 200 | 39.92 | **44.08** | 47.48 | 3 | **4,214,409 B (4.21 MB)** | `none` |
| `/api/attendance` | 200 | 44.04 | **43.26** | 44.05 | 3 | **4,214,409 B (4.21 MB)** | `none` |
| `/api/trips` | 200 | 37.36 | **40.24** | 41.12 | 4 | **4,015,430 B (4.02 MB)** | `none` |
| `/api/reports/agent-performance?date=2025-12-15` | 200 | 34.72 | **35.43** | 43.00 | **6** | 4,653 B | `none` |
| `/api/stock/counts` | 200 | 32.60 | **32.74** | 37.90 | **8** | **208,129 B** | `none` |
| `/api/trips/1` | 200 | 32.65 | **29.18** | 30.60 | **7** | 1,164 B | `none` |
| `/api/stock/balances` | 200 | 27.57 | **27.96** | 29.12 | 5 | 742 B | `none` |
| `/api/dashboard` | 200 | 33.86 | **20.09** | 22.98 | **11** | 2,179 B | `none` |
| `/api/planning?date=2025-12-15` | 200 | 19.87 | **18.04** | 18.76 | **8** | **177,794 B** | `none` |
| `/api/trip-requests` | 200 | 16.08 | 16.56 | 17.06 | 5 | 65 B | `none` |
| `/api/stock/discrepancy-breakdown?date=2025-12-15` | 200 | 15.22 | 14.39 | 15.08 | 4 | 1,741 B | `none` |
| `/api/corrections` | 200 | 6.82 | 5.40 | 6.93 | 5 | 32 B | `none` |
| `/api/attendance/today` | 200 | 1.81 | 1.22 | 1.38 | 3 | 44 B | `none` |
| `/api/employees/EMP-001/profile` | 200 | 1.73 | 1.03 | 1.10 | **7** | 3,413 B | `none` |
| `/api/planning/open-incoming?movementType=plant_full_receipt` | 200 | 0.87 | 0.55 | 0.61 | 3 | 27 B | `none` |
| `/api/auth/totp/status` | 200 | 0.80 | 0.73 | 0.77 | 4 | 87 B | `none` |
| `/api/users` | 200 | 1.76 | 0.73 | 0.80 | 4 | 6,268 B | `none` |
| `/api/users/credentials` | 200 | 0.82 | 0.70 | 0.73 | 4 | 6,659 B | `none` |
| `/api/auth/csrf` | 200 | 2.13 | 0.69 | 0.86 | 2 | 80 B | `none` |
| `/health` | 200 | 1.01 | 0.61 | 1.07 | 1 | 116 B | `none` |
| `/api/employees/kiosk-directory` | 200 | 0.81 | 0.61 | 0.65 | 4 | 2,475 B | `none` |
| `/api/employees/EMP-001/fingers` | 200 | 0.70 | 0.61 | 0.65 | 4 | 686 B | `none` |
| `/api/auth/me` | 200 | 0.61 | 0.53 | 0.63 | 2 | 231 B | `none` |
| `/api/employees/profile-requests` | 200 | 0.54 | 0.49 | 0.52 | 3 | 15 B | `none` |
| `/api/kiosks` | 200 | 0.67 | 0.48 | 0.54 | 3 | 31 B | `none` |
| `/api/kiosks/this-device` | 200 | 0.42 | 0.36 | 0.40 | 2 | 48 B | `none` |
| `/api/scanner/status` | 200 | 0.35 | 0.33 | 0.34 | 2 | 181 B | `none` |
| Protected HTML pages (`/pages/*.html`, 21 pages) | 200 | 0.49–3.15 | 0.69–0.90 | 0.76–1.19 | 2 each | 10,502–53,926 B | `none` |

### Baseline Static Asset & Page Weights

| Asset | Raw Bytes | Gzip Bytes | Notes |
| --- | ---: | ---: | --- |
| `assets/img/hp-gas-logo.png` | **200,854 B** | **199,640 B** | 58% of total page payload; PNG is `532×720` RGBA, loaded on every page |
| `assets/js/api.js` | **125,305 B** | 20,865 B | Unminified, no `Cache-Control` / long caching |
| `assets/js/ui.js` | 34,248 B | 7,631 B | Unminified |
| `assets/css/components.css` | 22,121 B | 4,179 B | Unminified |
| `assets/fonts/*` (5 `.woff2` files) | 94,504 B | — | Already WOFF2 compressed; 5 fonts total |
| `assets/js/seed-data.js` | 14,900 B | 2,793 B | Loaded unconditionally on all operational pages even in server mode |
| `assets/js/auth-sim.js` | 11,339 B | 2,354 B | Unminified |
| `assets/css/base.css` | 11,049 B | 2,562 B | Unminified |

Heaviest full initial page loads (HTML + referenced CSS/JS/fonts/logo, before API JSON):
- `pages/dispatch.html`: **559,366 B** raw (**344,065 B** with gzip-equivalent assets), **14 static requests** + API calls
- `pages/staff.html`: **553,891 B** raw (**343,062 B** gzip), **13 static requests**
- `pages/return.html`: **552,627 B** raw (**343,066 B** gzip), **14 static requests**
- `pages/dashboard.html`: **539,833 B** raw (**340,700 B** gzip), **13 static requests**

### Baseline `EXPLAIN ANALYZE` Highlights (1-Year Data)
- `stock_balances_full` (`SELECT from_category, to_category, quantity FROM stock_ledger_entries WHERE confirmation_status = 'confirmed'`): Seq Scan of 11,317 rows (`5.47 ms` local; streams all 11,317 rows over network to Node!).
- `stock_balances_agg` (SQL `SUM(...)`): Aggregates to 1 row in PostgreSQL (`6.41 ms`, **1 row** over wire vs 11,317 rows!).
- `audit_log_all`: Seq Scan + quicksort of 20,000 rows (`17.21 ms` + `3.5 MB` sort memory) vs `audit_log_limit200`: `0.12 ms` (`Incremental Sort` because `idx_audit_log_time` lacks `id DESC`!).
- `trips_all` / `attendance_recent` (`LIMIT 200`): `0.04 ms` via existing indexes vs fetching all 3,650 / 7,300 rows (`> 4 MB` JSON).

---

## Top 10 Slowest / Heaviest Targets Selected for Step-by-Step Optimisation

1. **Vercel ↔ Supabase region co-location & DB session lookup optimisation** (`vercel.json` `hnd1` matching Supabase `ap-northeast-1`, eliminate unconditional 2nd session query `session_portal_switches` when unused, and clean up expired sessions).
2. **Response compression (Brotli / Gzip) + strict caching headers** (built-in Node `zlib` HTTP compression middleware in `app.js` + `Cache-Control` for static `/assets/` with `?v=` cache-busting; zero external dependencies).
3. **Pagination & safe default limits on unbounded multi-megabyte API lists** (`/api/corrections/targets` **8.51 MB**, `/api/stock/ledger` **7.25 MB**, `/api/audit-log` **6.98 MB**, `/api/attendance` **4.21 MB**, `/api/trips` **4.02 MB** — cut to safe defaults like latest 200 rows / recent window with explicit filter/limit/offset pagination so every payload stays well below Vercel's 4.5 MB cap and fast on 4G).
4. **PostgreSQL SQL aggregation for stock balances & rollover (`stockService.js`)** — compute `computeBalances()` and `computeStockRollover()` inside PostgreSQL `SUM(...)` aggregates instead of downloading all 11,317+ ledger rows into Node on every dashboard/stock/count/planning request.
5. **Reduce `/api/dashboard` from 11 queries to ≤ 4 queries** (combine scalar counts into 1 query, combine balances + rollover into 1 SQL aggregate, eliminate duplicate full-table scans).
6. **Optimise Reports (`/api/reports/daily` 8 → ≤ 4 queries & `/api/reports/agent-performance` 6 → ≤ 4 queries)** — push date filtering & aggregation to SQL instead of loading a full year of `trips`, `attendance_records`, and `stock_ledger_entries` into JS.
7. **Reduce `/api/stock/counts` (8 → ≤ 4), `/api/planning` (8 → ≤ 4), `/api/trips/:id` (7 → ≤ 4), `/api/employees/:id/profile` (7 → ≤ 4)** — remove duplicate `users` / `stock_ledger_entries` scans, replace `SELECT *` with exact needed columns, and run composite queries.
8. **New composite DB indexes (`015_optimisation_indexes.sql`)** — `audit_log(time DESC, id DESC)`, confirmed partial index on `stock_ledger_entries`, `trips(status, COALESCE(dispatch_at, created_at) DESC)`, `correction_requests(status, requested_at DESC)`.
9. **Optimise heavy logo image (`assets/img/hp-gas-logo.png`, 201 KB → tiny lossless/palette-optimized PNG)** — keeps crisp Retina quality at `58px` topbar / watermark sizes while cutting >150 KB from every page load.
10. **Frontend asset minification, `seed-data.js` conditional lazy-load in server mode, and primary font preloading** — eliminate unnecessary `seed-data.js` HTTP request in server mode, minify CSS/JS cleanly (or serve pre-minified assets cleanly with source preserved), and preload primary WOFF2 fonts without breaking `DESIGN.md` or `file://` mode.

---

## Step-by-Step Optimization Log

### Change 1 (`95bdb5a`) — Region Co-location, Serverless Pool Exit & Eliminating Unconditional Session Query
- **Files:** `vercel.json`, `backend/src/db.js`, `backend/src/middleware/auth.js`, `backend/src/services/sessionService.js`, `backend/src/routes/auth.js`
- **What changed:**
  - Added `"regions": ["hnd1"]` (Tokyo) to `vercel.json` to match `.env` Supabase transaction pooler host (`aws-0-ap-northeast-1.pooler.supabase.com` in Tokyo), eliminating cross-Pacific `iad1 <-> ap-northeast-1` RTT on every DB query.
  - Added `allowExitOnIdle: true` to `createPool()` when `VERCEL` is truthy so serverless idle sockets release cleanly.
  - Set `httpOnly` flag cookie `hpg_ps=1` only during active non-tab-scoped Admin portal impersonation so `findSessionUser()` skips the redundant `session_portal_switches` query on all normal requests, and opportunistically prunes expired rows in `createSession()`.
- **Before -> After (localhost):**
  - `/api/auth/me`: `2` queries (`0.53 ms`) -> `1` query (`0.39 ms`)
  - `/pages/dashboard.html`: `2` queries (`0.87 ms`) -> `1` query (`0.61 ms`)
  - `/api/dashboard`: `11` -> `10` queries; `/api/users`: `4` -> `3` queries
  - All API routes dropped `-1` DB query on every request.

### Change 2 (`629b240`) — Zero-Dependency Gzip Compression, ETag/304 & Asset Caching
- **Files:** `backend/src/middleware/compression.js` (new), `backend/src/app.js`
- **What changed:**
  - Built a lightweight Node `zlib` HTTP compression middleware (`compress >= 512 B`, skips already-compressed formats, sets `Vary: Accept-Encoding`).
  - Added in-memory `textFileCache` (mtime-validated in dev, immutable in production) with pre-compressed `gzip`, `ETag` / `304 Not Modified`, and tiered `Cache-Control` headers (`30d` fonts, `3600s` unversioned CSS/JS, `1y immutable` with `?v=`, `private, no-cache` HTML).
- **Attempted & Adjusted:**
  - Initial Brotli (`br`) preference caused `supertest`/`superagent` in `tests/phase1.test.js` (`res.text === undefined` when compressed HTML lacked pre-set `Content-Type`). Switched preference to `gzip` and pre-set `Content-Type` on string/HTML responses (`vercel.com` edge still negotiates `br` directly with browsers).
- **Before -> After:**
  - `/api/corrections/targets`: `8.51 MB` raw -> `222 KB` wire (`-97.4%`)
  - `/api/stock/ledger`: `7.25 MB` raw -> `182 KB` wire (`-97.5%`)
  - `/assets/js/api.js`: `125,305 B` raw -> `20,865 B` wire (`-83.4%`), served in `0.11 ms` from RAM cache
  - `/pages/dashboard.html`: `22,734 B` raw (`0.87 ms`) -> `5,261 B` wire (`0.49 ms`)

### Change 3 (`54a4700`) — Composite, Partial & Covering Database Indexes (`015_optimisation_indexes.sql`)
- **Files:** `database/migrations/015_optimisation_indexes.sql` (new additive migration; existing migrations untouched)
- **Indexes added:**
  - `idx_audit_log_time_id ON audit_log(time DESC, id DESC)`
  - `idx_stock_ledger_confirmed_occurred_cov ON stock_ledger_entries(occurred_at DESC, id DESC) INCLUDE (from_category, to_category, quantity, movement_type, related_employee_id) WHERE confirmation_status = 'confirmed'`
  - `idx_stock_ledger_related_trip ON stock_ledger_entries(related_trip_id, occurred_at DESC, id DESC) WHERE related_trip_id IS NOT NULL`
  - `idx_trips_status_activity_desc ON trips(status, COALESCE(dispatch_at, created_at) DESC, id DESC)` and `idx_trips_recent_order ON trips(COALESCE(dispatch_at, created_at) DESC, id DESC)`
  - `idx_corrections_pending_time ON correction_requests(requested_at DESC, id DESC) WHERE status = 'pending'`
- **EXPLAIN ANALYZE verification (`hp_gas_ops_perf`):**
  - `audit_log_limit200`: `Incremental Sort` (`cost=3.63..1353.29`, `219` buffers) -> `Index Scan using idx_audit_log_time_id` (`cost=0.29..22.00`, zero sort).

### Change 4 (`9acdbdf`) — SQL Aggregation for Stock Balances, Rollover, Today Summary & Agent Breakdown
- **Files:** `backend/src/utils/dateIst.js` (`getIstDayUtcBounds`), `backend/src/services/stockService.js`
- **What changed:** Moved `computeBalances`, `computeTodaySummary`, `computeStockRollover`, and `computeAgentBreakdown` aggregation into single-pass SQL `SUM` / CTE queries bounded to Asia/Kolkata UTC windows (preserving fallback cleanly for legacy in-memory mock pools).
- **Before -> After (localhost):**
  - `/api/stock/discrepancy-breakdown`: `14.17 ms` (`3` q) -> `4.75 ms` (`2` q) (**3x faster**)
  - `/api/stock/balances`: `27.63 ms` -> `13.54 ms` (**2x faster**, 1 row over wire instead of 11,317 rows)
  - `/api/stock/counts`: `30.90 ms` (`7` q) -> `19.14 ms` (`6` q)
  - `/api/dashboard`: `21.82 ms` -> `13.90 ms`

### Change 5 (`29a0b41`) — Merge `/api/dashboard` (11 -> 3 Queries) & `/api/stock/balances` (5 -> 2 Queries)
- **Files:** `backend/src/services/stockService.js` (`computeStockOverview`), `backend/src/routes/stock.js`, `backend/src/routes/dashboard.js`
- **What changed:** Combined `balances`, `todaySummary`, and `rollover` into one CTE call (`computeStockOverview`) and merged all 7 admin dashboard scalar metrics (`users`, `audit_log`, `correction_requests`, `pending_orders`, `trips`, `trip_requests`, `physical_stock_counts`) into a single SQL scalar-subquery row.
- **Before -> After:**
  - `/api/dashboard`: `10 -> 3` DB queries (down from `11` baseline)
  - `/api/stock/balances`: `4 -> 2` DB queries (down from `5` baseline)

### Change 6 (`81369fc`) — SQL Filtering, Bounded Pagination & Slim Projections on Multi-MB Endpoints
- **Files:** `backend/src/utils/pagination.js` (new), `backend/src/routes/audit.js`, `backend/src/routes/attendance.js`, `backend/src/services/stockService.js`, `backend/src/routes/stock.js`, `backend/src/services/tripService.js`, `backend/src/routes/trips.js`, `backend/src/services/correctionService.js`, `backend/src/routes/corrections.js`
- **What changed:** Pushed all UI search/date/role filters into PostgreSQL `WHERE` clauses, defaulted bounded pagination (`limit=200` on audit/attendance/ledger/trips, `100` each on correction targets) returning `limit`, `offset`, `hasMore` metadata without changing existing payload keys, eliminated full-table scans in `correctionService`, and replaced `SELECT *` with explicit needed columns.
- **Before -> After (localhost, 1-year dataset):**
  - `/api/corrections/targets`: `8.51 MB` (`90.12 ms`) -> `93 KB` raw / `3.6 KB` gzip (`6.70 ms`) (**13.5x faster, -98.9% JSON size**)
  - `/api/stock/ledger`: `7.25 MB` (`66.73 ms`) -> `130 KB` raw / `4.3 KB` gzip (`4.28 ms`) (**15.6x faster**)
  - `/api/attendance`: `4.21 MB` (`50.52 ms`) -> `116 KB` raw / `2.0 KB` gzip (`2.48 ms`) (**20.4x faster**)
  - `/api/trips`: `4.02 MB` (`48.42 ms`) -> `221 KB` raw / `5.9 KB` gzip (`3.00 ms`) (**16.1x faster**)
  - `/api/audit-log`: `6.98 MB` (`70.87 ms` at 20k) -> `70 KB` raw / `4.0 KB` gzip (`1.38 ms`) (**>30x faster**)

### Change 7 (`bd7d761`) — SQL Aggregation & Date-Bounded Queries for Reports
- **Files:** `backend/src/services/reportService.js`
- **What changed:** Replaced full-year JS scans of `stock_ledger_entries`, `trips`, `attendance_records`, and `physical_stock_counts` with a single ledger CTE (eliminating duplicate `computeBalances`), IST day-window `trips` query, `attendance` `EXISTS`/lateral join on `users`, and reused `computeAgentBreakdown`. Preserved all IST midnight rules (`18:30Z` = `00:00 IST`) and ledger reconciliation self-check.
- **Before -> After:**
  - `/api/reports/daily`: `8` (`46.84 ms`) -> `5` queries (`13.71 ms`, then `12.18 ms`) (**3.8x faster**)
  - `/api/reports/agent-performance`: `6` (`35.43 ms`) -> `3` queries (`3.39 ms`, then `3.09 ms`) (**11.5x faster**)

### Change 8 (`6597f0c`) — Eliminate Remaining Scans & Bring All Routes to <= 5 DB Queries
- **Files:** `backend/src/services/stockService.js`, `backend/src/services/tripService.js`, `backend/src/services/planningService.js`, `backend/src/routes/employees.js`
- **What changed:**
  - `/api/stock/counts` (`8 -> 5` queries, `32.74 -> 5.93 ms`): skipped scanning `stock_ledger_entries` unless a physical count is marked `corrected_after_close`, capped counts list to latest 200.
  - `/api/trips/:id` (`7 -> 5` queries, `29.18 -> 0.69 ms`, **42x faster**): scoped ledger query with `WHERE related_trip_id = $1 OR id = ANY($2)` using `idx_stock_ledger_related_trip`, skipped `trip_revisions` query unless `is_corrected = TRUE`.
  - `/api/planning` (`8 -> 5` queries, `18.04 -> 2.91 ms`): merged `planning_settings` into balances SQL query, replaced `SELECT *` on `pending_orders`/`incoming_stock`, and scoped unlinked-receipt check to linked IDs + today IST plant receipts only.
  - `/api/employees/:id/profile` (`7 -> 5` queries, `~1.04 ms`): parallelized independent queries via `Promise.all` and merged `fingerprint_templates` lookup cleanly.

### Change 9 (`afe3f73`) — Logo PNG Palette Quantization
- **Files:** `assets/img/hp-gas-logo.png`
- **What changed:** Re-encoded the `532×720` 32-bit RGBA PNG into a crisp 128-color indexed PNG (`PLTE` + `tRNS` alpha, deflate level 9) at full `532×720` resolution, visually verified indistinguishable edge crispness and transparency.
- **Before -> After:** `200,854 B` -> `45,534 B` (**-77.3% / -155.3 KB saved on every initial visit!**)

### Change 10 (`bccc321`) — CSS Minification, Font Preloading, Versioned Immutable Assets & HTTP-Mode Seed Exclusion
- **Files:** `backend/src/app.js`
- **What changed:**
  - Minified served `.css` assets (`tokens.css`, `base.css`, `components.css`) in `app.js` cache at load time without altering on-disk files.
  - In HTTP server mode, stripped the `file://`-only `seed-data.js` (`14.9 KB`) `<script>` request from served HTML, injected `<link rel="preload">` for the 2 primary fonts (`source-sans-3-400.woff2`, `barlow-condensed-600.woff2`), and appended `?v=<sha1>` version queries to static CSS/JS/img links so browsers cache them for `1 year` (`public, max-age=31536000, immutable`). On-disk HTML remains 100% intact for `file://` standalone usage.
- **Skipped/Reverted Decision on JS Minification:** Chose lossless gzip (`api.js` `125.3 KB -> 20.8 KB`) over custom regex JS minification to guarantee zero regex/string literal corruption in ES scripts without adding heavy third-party minifier dependencies (`terser`/`esbuild`).
- **Before -> After:**
  - `tokens.css` + `base.css` + `components.css`: `35,932 B` raw -> `27,771 B` minified -> **6,210 B gzipped on wire**
  - Initial `dashboard.html` cold load static payload: `340,700 B` gzipped (`13` requests) -> **~180 KB** (`12` requests, `-seed-data.js`); warm page switches require **5,331 B (`1` HTML request)** as all versioned assets hit `immutable` cache.

### Step 11 (Vercel CDN Static Routing, Pool Cap, Session Write Reduction & Boot-User Waterfall Fix)
- **Files:** `vercel.json`, `backend/src/db.js`, `backend/src/services/sessionService.js`, `backend/src/middleware/auth.js`, `backend/src/app.js`, `assets/js/api.js`, `docs/vercel-test.md`, `tests/vercel-test-entry.test.js`, `tests/optimisation.test.js`
- **What changed:**
  - Configured `vercel.json` so `/assets/(.*)` (CSS, JS, WOFF2 fonts, logo PNG) is served directly from Vercel's static Edge Network (`dest: "/assets/$1"`) with `Cache-Control: public, max-age=31536000, immutable` on `?v=` URLs (`max-age=2592000, immutable` on fonts), instead of invoking `/api/index.js` for 10–13 static files per page load. Kept `/pages/*`, `/index.html`, `/health`, and `/api/*` routed to `/api/index.js` to preserve server-side RBAC.
  - Tuned serverless `pg.Pool` defaults in `backend/src/db.js` (`max: PG_POOL_MAX || 3`, `min: 0`, `idleTimeoutMillis: 10000`, `allowExitOnIdle: true`). Noted `.env` uses Supabase Session Pooler port `5432`; on Vercel env, Transaction Pooler (`6543`) is recommended.
  - Raised session heartbeat `UPDATE` interval from `60 s` to `5 min` with per-instance `lastSessionTouchCache` and `last_activity_at < NOW() - INTERVAL '5 minutes'` in `sessionService.js`, eliminating unnecessary DB writes during normal navigation.
  - Skipped `findSessionUser` DB lookups on session-free auth endpoints (`/api/auth/csrf`, `/api/auth/login`, `/api/auth/login/verify-2fa`), reducing `/api/auth/csrf` to **`0` DB queries** (`0.32 ms`).
  - Embedded `window.__HPG_BOOT_USER__` on authenticated HTML responses (`Cache-Control: private, no-store, no-cache`) and updated `api.js` `getCurrentUser()` to resolve synchronously without firing a redundant sequential `GET /api/auth/me` request (`-1` serverless call, `-1` DB lookup per authenticated page load, broken sequential waterfall).

---

## Final Before vs After Benchmark (Localhost PostgreSQL 16, 1-Year Synthetic Data)

| Metric / Route | Baseline Avg (Queries, Payload) | Final Avg (Queries, Raw / Gzip Wire) | Improvement |
| --- | ---: | ---: | --- |
| Cold app init | `478.31 ms` | **`30.66 ms`** | **15.6x faster** |
| `/api/corrections/targets` | `74.68 ms` (`6` q, `8.51 MB`) | **`5.66 ms`** (`5` q, `93 KB` / `3.6 KB`) | **13.2x faster**, **-98.9%** payload |
| `/api/audit-log` | `70.87 ms` (`3` q, `6.98 MB` @ 20k) | **`1.23 ms`** (`2` q, `70 KB` / `4.0 KB`) | **57.6x faster**, **-99.0%** payload |
| `/api/stock/ledger` | `58.19 ms` (`5` q, `7.25 MB`) | **`4.22 ms`** (`4` q, `130 KB` / `4.3 KB`) | **13.8x faster**, **-98.2%** payload |
| `/api/attendance` | `43.26 ms` (`3` q, `4.21 MB`) | **`2.76 ms`** (`3` q, `116 KB` / `2.0 KB`) | **15.7x faster**, **-97.3%** payload |
| `/api/trips` | `40.24 ms` (`4` q, `4.02 MB`) | **`3.88 ms`** (`4` q, `221 KB` / `5.9 KB`) | **10.4x faster**, **-94.5%** payload |
| `/api/reports/daily` | `46.84 ms` (`8` q, `1,832 B`) | **`12.18 ms`** (`5` q, `1,832 B` / `707 B`) | **3.8x faster**, `-3` queries |
| `/api/reports/agent-performance` | `35.43 ms` (`6` q, `4,653 B`) | **`3.09 ms`** (`3` q, `4,653 B` / `476 B`) | **11.5x faster**, `-3` queries |
| `/api/stock/counts` | `32.74 ms` (`8` q, `208 KB`) | **`5.93 ms`** (`5` q, `114 KB` / `2.6 KB`) | **5.5x faster**, `-3` queries |
| `/api/trips/1` | `29.18 ms` (`7` q, `1,164 B`) | **`0.69 ms`** (`5` q, `1,164 B` / `450 B`) | **42.3x faster**, `-2` queries |
| `/api/stock/balances` | `27.96 ms` (`5` q, `742 B`) | **`11.02 ms`** (`2` q, `742 B` / `303 B`) | **2.5x faster**, `-3` queries |
| `/api/dashboard` | `20.09 ms` (`11` q, `2,179 B`) | **`15.79 ms`** (`3` q, `2,179 B` / `851 B`) | **-8 queries (`73%` fewer DB round-trips)** |
| `/api/planning` | `18.04 ms` (`8` q, `178 KB`) | **`2.91 ms`** (`5` q, `49 KB` / `2.3 KB`) | **6.2x faster**, `-3` queries |
| `/api/employees/EMP-001/profile` | `1.03 ms` (`7` q, `3,413 B`) | **`1.04 ms`** (`5` q, `3,413 B` / `611 B`) | `-2` queries + parallelized |
| `assets/img/hp-gas-logo.png` | `200,854 B` | **`45,534 B`** | **-155,320 B (-77.3%)** |
| All 32 routes `> 5` DB queries | **8 routes (`6–11` queries)** | **0 routes** | **100% compliant (`<= 5`)** |

### Target Scorecard

| Target | Status | Notes |
| --- | --- | --- |
| No API call `> 5` DB queries | **Met locally & tested in CI** | Maximum is now `5` queries (most are `1–4`). Enforced in `tests/optimisation.test.js` against real PostgreSQL. |
| API `< 300 ms` warm on Vercel | **Verified locally (`0.3–20 ms`), pending live Vercel probe** | All queries reduced to `<= 5` & payload `<= 221 KB` (`<= 6 KB` gzip), plus Vercel region matched to Tokyo (`hnd1` <-> `ap-northeast-1`). Live deployed Vercel measurement was not possible from offline local CLI without `.vercel` / `vercel` auth. |
| Pages interactive `< 2 s` on slow 4G | **Projected met (`~180 KB` cold transfer), pending physical 4G test** | `~180 KB` cold transfer fits in ~0.9s on 1.6 Mbps slow 4G + ~150 ms RTT; warm navigation fetches only ~3–9 KB compressed HTML (`1` request) while immutable CSS/JS/fonts/logo stay cached for 1 year. |
| VPS-compatible & zero added deps | **Met** | Zero new npm dependencies added; works identically on Node/Ubuntu VPS and Vercel serverless. |

---

## Test Verification

- **In-memory test suite (`npm test`):** `58` tests across `13` suites -> **56 passed, 0 failed, 2 PostgreSQL-only tests skipped** (`phase7a` restricted PG role/backup test, `optimisation` live PG query-budget test).
- **Real PostgreSQL test suite (`TEST_DATABASE_URL="postgresql://localhost/hp_gas_ops_test" npm test`):** `58` tests across `13` suites -> **58 passed, 0 failed, 0 skipped**, including real `pg` query-budget enforcement (`<= 5` queries on all budgeted endpoints), backup/restore balance match, append-only triggers, and `015_optimisation_indexes.sql`.

---

## What Still Needs Owner Action or a Paid Plan

1. **Database Region Latency (Owner Decision — Supabase Region):**
   Your current Supabase project in `.env` lives in **Tokyo (`ap-northeast-1`)**. We matched Vercel to `hnd1` (Tokyo) so Vercel <-> Supabase queries run in the same city (~2–5 ms DB RTT instead of ~180 ms across the Pacific), while phone/PC browsers in **Rajahmundry, India** still have ~110–140 ms one-way latency to Tokyo. If the whole team continues using Supabase long-term, migrating both Supabase + Vercel to **Mumbai (`ap-south-1` / `bom1`)** cuts user round-trip latency by ~100 ms (or hosting PostgreSQL + Node together on the Phase 7b **Indian Ubuntu VPS**, which gives sub-30 ms end-to-end latency in Rajahmundry).
2. **Supabase Free Tier Auto-Pause (Paid Plan / Upgrade Note):**
   On Supabase Free Tier, an inactive project can pause after 7 days and take 30–60s to wake, and connection pooling quotas are tighter; Supabase Pro or the self-hosted Ubuntu VPS removes idle-pause risk for daily operations.
3. **Live Vercel + Physical Phone 4G Test:**
   Re-deploy `optimisation` or merge into `main` when ready to push, then verify `/health`, cold start, and page load times on an actual phone over 4G in Rajahmundry.

---

## Manual Click-Through Checklist

1. **Login (`/pages/login.html`):** Sign in as Admin (verify fast load, Rajahmundry Gas Company logo crispness in top-left and background watermark), then reload with DevTools Network open to verify `gzip` encoding and `304`/memory-disk cache hits on `.css`/`.js`/`.woff2`/`.png`.
2. **Dashboard (`/pages/dashboard.html`):** Confirm all KPI stats (active staff, stock full/empty/damaged/with-agents, opening rollover, pending bookings, cylinders cancelled, pending corrections) load cleanly.
3. **Stock Ledger (`/pages/stock-ledger.html`) & Stock Counts (`/pages/stock-count.html`):** Verify recent 200 entries appear immediately, apply date/agent/search filters to confirm older entries still filter accurately from PostgreSQL, and verify physical counts & discrepancy breakdown.
4. **Trips & Dispatch (`/pages/trips.html`, `/pages/dispatch.html`, `/pages/return.html`, `/pages/trip-detail.html`):** Open a trip detail page (`T-0001`), confirm linked ledger entries & revision badges render properly; verify Delivery agent sees only own trips and can submit a trip request.
5. **Corrections & Audit Log (`/pages/corrections.html`, `/pages/audit-log.html`):** Open correction targets dropdown cleanly (fast even with 1 year of data) and verify date/actor filters on Audit Log.
6. **Admin Reports & Planning (`/pages/daily-report.html`, `/pages/agent-performance.html`, `/pages/planning.html`):** Pick a date, confirm Daily Report ledger reconciliation passes with zero warnings, Agent Performance table sums match, and Planning shortfall calculates accurately.
7. **Staff Profile (`/pages/staff-profile.html`):** Open a staff profile and verify biometric enrollment status, recent attendance, and credentials modal load promptly.
8. **Standalone `file://` Check:** Open `pages/login.html` directly via double-click (`file://`) if ever needed offline to confirm `seed-data.js` still functions intact on disk.

---

## Step 12: Live Vercel Baseline Trace & Mumbai / CDN / CLS / DB Fixes

### Live Deployed Baseline Measured on `https://godown-20.vercel.app` (`78e5687`, Before Fixes)

Captured using Chrome DevTools Performance traces, Network inspection, Console, and screenshots at `1280×800` and phone `360×800`:

| Route / Page | Viewport | Key Measured Numbers | Root Causes Found |
| --- | --- | --- | --- |
| `/health` | `1280×800` | `200`, `117 B`, **`1,213 ms`**, `x-vercel-id: bom1::hnd1::...` | `vercel.json` still hardcoded `"regions": ["hnd1"]` (Tokyo), forcing Mumbai traffic -> Tokyo -> Mumbai Supabase (`ap-south-1`). |
| `/pages/login.html` | `1280×800` | Cold `LCP 413 ms` (`TTFB 32 ms`), Warm `LCP 258 ms`, `CLS 0.00`, `13` reqs (`131.8 kB`), `1` console error (`401` on `/api/auth/me` returning `700 B` HTML) | Versioned `/assets/*` all returned `cache-control: public, max-age=3600` (`vercel.json` `"continue": true` overwritten by route 3); unauthenticated HTML lacked `window.__HPG_BOOT_USER__=null`; `isApiRequest(req)` failed on mounted routers. |
| `/pages/login.html` | `360×800` | Cold `LCP 350 ms`, `CLS 0.00` | Same missing `immutable` cache headers and `401` HTML error on `/api/auth/me`. |
| `/pages/dashboard.html` | `1280×800` (warm) | **`LCP 3,247 ms`** (`TTFB 227 ms`, `Render delay 3,020 ms`), **`CLS 0.26`**, `GET /api/auth/me` **`1,850 ms`** -> `GET /api/dashboard` **`3,227 ms`** | `window.__HPG_BOOT_USER__` was injected at `</body>` *after* `<script>initShell()</script>` executed, so `/api/auth/me` still fired sequentially before `/api/dashboard` across `hnd1`; unsized `IMG.dealership-logo` (`0.1619` shift) + empty `#app-topbar`/`#app-footer` wrappers; `hp-gas-logo.png` requested without `?v=`; `html[data-theme="dark"] body::after` had `filter: drop-shadow(...)`. |
| `/pages/dashboard.html` | `360×800` | `LCP 1,593 ms`, `CLS 0.20`, right chart label (`Damaged / miss`) clipped | Same JS/API waterfall and unsized shell/logo + tight right SVG padding on narrow viewports. |
| `/pages/planning.html` | `360×800` | Navigation timed out DevTools `10,000 ms` trace (`~12 s`), `15` reqs, `<select>` right-edge clipping, 7-item `.tally` left dangling 8th border cell | `hnd1` <-> `ap-south-1` multi-hop waterfall + `min-width`/ellipsis missing on `select.field-control` + odd `.tally-item` at `<640px`. |

### Fixes Applied (No React Rewrite, All Security Rules & Tests Preserved)
- **Vercel CDN & Region Override Fix (`vercel.json`):** Removed `"regions": ["hnd1"]` so Vercel uses the project's Mumbai configuration alongside Mumbai Supabase (`ap-south-1`), and replaced `"continue": true` with direct `"dest": "/assets/$1"` stops on versioned `?v=` (`public, max-age=31536000, immutable`) and `/assets/fonts/*` (`public, max-age=2592000, immutable`) routes so route 3 no longer downgrades them to `max-age=3600`.
- **`<head>` Boot User & Asset Versioning (`backend/src/app.js`, `assets/js/api.js`, `assets/js/ui.js`):**
  - Moved `window.__HPG_BOOT_USER__` injection from `</body>` into `</head>` for authenticated HTML responses AND cached `window.__HPG_BOOT_USER__=null` in `</head>` for unauthenticated HTML responses (`private, no-cache`).
  - Updated `api.js` `getCurrentUser()` to check `window.__HPG_BOOT_USER__ !== undefined`, eliminating the sequential `/api/auth/me` round trip and the `401` console error on `login.html`.
  - Exposed `window.__HPG_ASSET_V__` in `transformServedHtml` so `ui.js` appends `?v=...` to `hp-gas-logo.png`, hitting the `1-year immutable` CDN route.
- **API 401/403 JSON & Login Query Deduplication (`backend/src/middleware/auth.js`, `backend/src/services/profileService.js`):**
  - Fixed `isApiRequest(req)` to check `req.originalUrl` and `req.baseUrl` in addition to `req.path`, ensuring mounted `/api/*` routers return JSON errors instead of HTML.
  - Removed the duplicate `loadUserProfileDetails` SELECT inside `ensureCredentialOnLogin` when updating `user_profile_details`.
- **CSS Repaint, CLS & Mobile `360px` Polish (`assets/css/base.css`, `assets/css/components.css`, `pages/dashboard.html`, `pages/planning.html`, `pages/login.html`, `pages/style-guide.html`, `index.html`):**
  - Removed `filter: drop-shadow(...)` from `html[data-theme="dark"] body::after` in `base.css`.
  - Added intrinsic `width="43" height="58" decoding="async"` to all `.dealership-logo` `<img>` tags (matching `532×720`) and reserved `min-height` on `#app-brand-rule`, `#app-topbar`/`.topbar`, and `#app-footer`/`.site-footer`.
  - Prevented `<select>` right-edge clipping inside `.panel` (`max-width: 100%`, `min-width: 0`, `overflow: hidden; text-overflow: ellipsis`, `minmax(min(100%, 280px), 1fr)`), spanned odd `.tally-item:last-child` cleanly across 2 columns at `<640px`, and widened the dashboard chart `viewBox` width (`520 -> 548`) with extra right margin.

### Next Step for Live Deployed Verification & React SPA Decision
1. Push branch `optimisation` (`git push origin optimisation`) and deploy to Vercel (`https://godown-20.vercel.app`) so the fixes above go live.
2. Re-run the same Chrome DevTools live measurements (`/health`, `/pages/login.html`, `/pages/dashboard.html`, `/pages/planning.html` at `1280×800` and `360×800`).
3. Evaluate post-fix `LCP`, `CLS`, and API round-trip timings before considering a React SPA rewrite.
