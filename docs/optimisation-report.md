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

*(To be updated after each measured step on branch `optimisation`.)*
