# Roles and Permissions Matrix

> **Source:** [README.md Section 3](../README.md#3-roles-and-permissions), Phase 1 least-privilege baseline, and Phase 0 owner answers.  
> **Rule:** Original wording is preserved beside updated decisions. Items marked **Proposed (pending confirmation)** require explicit owner confirmation before implementation in Phase 2 / Phase 3.  
> **Security note (Core Principle 5):** In server mode (`http://localhost`), Express enforces every API route and page route on the backend (`401` when unauthenticated, `403` when unauthorized). In `file://` prototype mode, UI blocking is demonstration-only.
> **Phase 3 update:** Stock ledger model approved in [docs/inventory-model.md](inventory-model.md) and enforced on server and UI. Pending owner confirmation items remain clearly marked **Proposed (pending confirmation)**.

---

## 1. Roles Overview

| Role | Description | Confirmed & Proposed Scope |
|---|---|---|
| **Admin** | Business owner / primary administrator | Full visibility across staff, attendance, trips, stock ledger, approvals, audit logs, daily reports, and planning. Enters forgotten check-outs manually (logged with who, when, why as "entered by admin") and approves manual attendance entries made on scanner failure. Important admin actions are logged. |
| **Office staff** | Perform office-related work | *v1.0: TBD. Phase 1 baseline:* Own attendance only (`My attendance`). **Proposed (pending confirmation):** May also enter manual attendance for others when the scanner fails (stays `pending` until Admin approves; entry feature built in Phase 2). |
| **Delivery staff** | Deliver cylinders to customers | Own attendance, delivery history, trip records, and personal statistics only. Cannot see other agents' histories or full dealership reports. |
| **Drivers** | Transport gas from filling plant to office/godown | Own attendance tracking only in the initial version. Additional features **TBD**. |
| **Godown staff** | Record dispatches and returns at the godown | Own attendance, view relevant cylinder movements, record dispatches/returns, and submit correction requests. Cannot edit confirmed records. |
| **Godown manager** *(Proposed, pending confirmation)* | Manages godown stock & physical counts | Everything `Godown staff` can do, plus classifying damaged or missing cylinders and recording start/end-of-day physical counts. *(Proposed in Phase 0, pending owner confirmation)* |

---

## 2. Permission Matrix

| Permission | Admin | Office Staff | Delivery Staff | Drivers | Godown Staff | Godown Manager *(Proposed)* |
|---|---|---|---|---|---|---|
| View own attendance | Yes | Yes *(was TBD)* | Yes | Yes | Yes *(was TBD)* | Yes *(Proposed)* |
| View all attendance | Yes | No *(was TBD)* | No | No | No *(was No, unless authorized)* | No *(Proposed)* |
| Enter manual attendance on scanner failure | Yes (and approves pending) | **Proposed: Yes (for others, stays pending until Admin approves; was No)** | No | No | No | No *(Proposed)* |
| Enter forgotten check-out manually | Yes (logged as "entered by admin"; was TBD) | No | No | No | No | No *(Proposed)* |
| View own delivery history | Yes | No *(was TBD)* | Yes | Not applicable initially | Relevant operational records | Relevant operational records *(Proposed)* |
| View other agents' histories | Yes | No *(was TBD)* | No | Not applicable | Relevant operational records | Relevant operational records *(Proposed)* |
| View cylinder movements | Yes | No *(was TBD)* | No *(was TBD)* | No *(was TBD)* | Yes | Yes *(Proposed)* |
| Record physical counts & classify damaged/missing | Yes | No | No | No | No | **Proposed: Yes** |
| Edit confirmed records | **Locked for all roles** (via Correction Request only) | No *(was TBD)* | No *(was TBD)* | No *(was TBD)* | No | No *(Proposed)* |
| Submit correction request | Yes *(same mechanism)* | **Default: Yes** *(was TBD)* | **Default: Own trips only** *(was TBD)* | No *(was TBD)* | Yes | Yes *(Proposed)* |
| Approve / reject corrections | Yes | No | No | No | No | No *(Proposed)* |
| View complete dealership reports | Yes | No *(was No, unless authorized)* | No | No | No *(was No, unless authorized)* | No *(Proposed)* |

---

## 3. Remaining Open Questions (Future Phases)

- **Confirm proposed roles & permissions:** Owner confirmation needed for adding the `Godown manager` role and allowing `Office staff` to enter manual attendance for others on scanner failure.
- **Dispatch and return creation (Phase 4):** *Original: TBD.* **Default enforced (pending owner confirmation):** `admin`, `godown_manager`, and `godown` staff can create dispatches and returns; every dispatch and return requires the delivery agent's fingerprint (or admin manual confirmation with a written reason).
- **Dispatch/return failed fingerprint scan (Phase 4):** *Original: TBD.* **Default enforced:** Failed scans show `"Not confirmed. Nothing was saved."` and leave stock unchanged; `admin` may confirm manually with a written reason (logged to `audit_log`).
- **One active trip per agent (Phase 4):** *Original multiple-trip rules: TBD.* **Owner decision:** An agent returns from a trip before starting the next one (one `pending` or `open` trip per delivery agent at a time; many trips a day, one after another; full cylinders returned undelivered go back into godown full stock and can be dispatched again to any agent).
- **Assigned customer orders (Phase 4):** **TBD** (not built yet).
- **Correction requests & read-only office/delivery visibility (Phase 5):** *Original: TBD.* **Default enforced (pending owner confirmation):** `admin`, `godown_manager`, `godown`, `office`, and `delivery` can submit correction requests (`delivery` for their own trips only; `office` gets read-only access to trips and ledger entries to select records); only `admin` can approve or reject. No role (including `admin`) can directly edit or delete confirmed records.
- **Attendance corrections (Phase 5):** **TBD** (attendance keeps its own Phase 2 manual-entry and approval flow).
- **Daily dashboard limited view (Phase 6):** Admin only initially; whether Godown staff or Godown manager receive a limited view later is **TBD**.

---

## 4. Phase 1 & Phase 2 Server & Page Access Enforcement (Currently Active)

| Route / Endpoint | Admin | Office Staff | Godown Staff | Godown Manager | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /pages/login.html`, `POST /api/auth/login`, `POST /api/auth/logout` | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| `GET /pages/dashboard.html`, `GET /api/dashboard`, `GET /api/auth/me` | Yes | Yes | Yes | Yes | Yes | Yes | `401` |
| `GET /pages/staff.html`, `/api/users/*` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/staff-profile.html`, `GET /api/employees/:id/profile` | All profiles | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | `401` |
| `GET /pages/finger-enrollment.html`, `/api/employees/:id/fingers` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/attendance-kiosk.html`, `POST /api/attendance/scan`, `GET /api/attendance/today`, `GET /api/employees/kiosk-directory` | Yes | Yes | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/attendance.html`, `GET /api/attendance` | All staff | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | Own only (`403` others) | `401` |
| `POST /api/attendance/manual` (scanner failure entry) | Yes (approved) | Yes (`pending`) | `403` | `403` | `403` | `403` | `401` |
| `POST /api/attendance/:id/checkout`, `POST /api/attendance/:id/approve`, `POST /api/attendance/:id/reject` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/audit-log.html`, `GET /api/audit-log` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |

---

## 5. Phase 3 Server & Page Access Enforcement (Cylinder Stock Ledger, Proposed Defaults)

| Route / Endpoint | Admin | Godown Manager *(Proposed)* | Godown Staff | Office Staff | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /pages/stock.html`, `GET /pages/stock-ledger.html`, `GET /pages/stock-count.html` | Yes | Yes | Yes *(view-only)* | `403` | `403` | `403` | `401` |
| `GET /api/stock/balances`, `GET /api/stock/ledger`, `GET /api/stock/counts`, `GET /api/stock/discrepancy-breakdown` | Yes | Yes | Yes *(view-only)* | `403` | `403` | `403` | `401` |
| `POST /api/stock/movements` (operational receipts, plant refills, agent dispatches/returns, `damaged_marked`, `missing_disputed`) | Yes | Yes | `403` | `403` | `403` | `403` | `401` |
| `POST /api/stock/movements` (`opening_stock` at go-live and `approved_adjustment` for discrepancies) | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `POST /api/stock/counts` (start/end-of-day physical counts) | Yes | Yes | `403` | `403` | `403` | `403` | `401` |

---

## 6. Phase 4 Server & Page Access Enforcement (Delivery Trips & Confirmation, Proposed Defaults)

| Route / Endpoint | Admin | Godown Manager *(Proposed)* | Godown Staff | Office Staff | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /pages/dispatch.html`, `GET /pages/return.html` | Yes | Yes | Yes | `403` | `403` | `403` | `401` |
| `GET /pages/trips.html`, `GET /pages/trip-detail.html` | Yes | Yes | Yes | `403` | Own trips only (`403` others) | `403` | `401` |
| `GET /api/trips`, `GET /api/trips/:id` | All trips | All trips | All trips | `403` | Own trips only (`403` others) | `403` | `401` |
| `GET /api/trips/agents`, `POST /api/trips/dispatch-pending`, `POST /api/trips/:id/confirm-dispatch`, `POST /api/trips/:id/confirm-return` | Yes | Yes | Yes | `403` | `403` | `403` | `401` |
| `POST /api/trips/:id/cancel` (pending dispatch only) | Yes | Creator only | Creator only | `403` | `403` | `403` | `401` |
| `GET /api/trip-requests` (delivery agent self-entered trip requests) | All requests | All requests | `403` | `403` | Own requests & context | `403` | `401` |
| `POST /api/trip-requests` (1st trip full taken; 2nd+ empties/full brought back + next full) | `403` | `403` | `403` | `403` | Yes (own account) | `403` | `401` |
| `PATCH /api/trip-requests/:id`, `POST /api/trip-requests/:id/approve`, `/decline` | Yes | Yes | `403` | `403` | `403` | `403` | `401` |

---

## 7. Phase 5 Server & Page Access Enforcement (Corrections & Audit Timeline, Proposed Defaults)

| Route / Endpoint | Admin | Godown Manager *(Proposed)* | Godown Staff | Office Staff | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /pages/stock.html`, `GET /pages/stock-ledger.html`, `GET /api/stock/balances`, `GET /api/stock/ledger` | Yes | Yes | Yes *(view-only)* | Yes *(view-only)* | `403` | `403` | `401` |
| `GET /pages/trips.html`, `GET /pages/trip-detail.html`, `GET /api/trips`, `GET /api/trips/:id` | All trips | All trips | All trips | Yes *(view-only)* | Own trips only (`403` others) | `403` | `401` |
| `GET /pages/corrections.html`, `GET /api/corrections`, `GET /api/corrections/targets` | All requests & targets | Own requests & all targets | Own requests & all targets | Own requests & all targets | Own requests & own trips only (`403` ledger / others) | `403` | `401` |
| `POST /api/corrections` (submit correction request with reason) | Yes *(may choose immediate approve)* | Yes | Yes | Yes | Own trips only (`403` others / ledger) | `403` | `401` |
| `POST /api/corrections/:id/approve`, `POST /api/corrections/:id/reject` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `PUT` / `PATCH` / `DELETE` on `/api/trips/:id`, `/api/stock/ledger/:id`, `/api/stock/movements/:id` | `403` *(locked)* | `403` *(locked)* | `403` *(locked)* | `403` *(locked)* | `403` *(locked)* | `403` *(locked)* | `401` |
| `GET /pages/audit-log.html`, `GET /api/audit-log` (date, person, type, entity filters) | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| Manual dispatch/return confirmation without fingerprint (`manualConfirm=true`) | Yes *(with reason)* | `403` | `403` | `403` | `403` | `403` | `401` |

---

## 8. Phase 6 Server & Page Access Enforcement (Daily Dashboard, Agent Performance & Planning, Proposed Defaults)

> *Original README note:* Initial access is **admin only**; whether `godown_manager` / `godown` receive a limited view later remains **TBD**.

| Route / Endpoint | Admin | Godown Manager *(Proposed)* | Godown Staff | Office Staff | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /pages/daily-report.html`, `GET /api/reports/daily` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/agent-performance.html`, `GET /api/reports/agent-performance` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /pages/planning.html`, `GET /api/planning` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /api/planning/open-incoming` (minimal read-only open list: code, expected date, qty) | Yes | Yes | `403` | `403` | `403` | `403` | `401` |
| `POST /api/planning/orders`, `POST /api/planning/orders/:id/status`, `POST /api/planning/settings` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `POST /api/planning/incoming`, `POST /api/planning/incoming/:id/confirm`, `/cancel`, `/receive` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |

---

## 9. Phase 7b Trusted Kiosk Devices & Admin 2FA Enforcement (VPS / Production)

| Route / Feature | Admin | Office Staff | Godown Staff | Godown Manager *(Proposed)* | Delivery Staff | Driver | Unauthenticated |
|---|---|---|---|---|---|---|---|
| `GET /api/kiosks`, `POST /api/kiosks`, `POST /api/kiosks/:id/revoke` (register / revoke kiosk devices) | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `GET /api/kiosks/this-device` (check whether current browser has a trusted kiosk cookie) | Yes | Yes | Yes | Yes | `403` | `403` | `401` |
| `POST /api/attendance/scan` (with `NODE_ENV=production` or `REQUIRE_TRUSTED_KIOSK=true`) | Requires trusted kiosk (`attendance`/`both`) | Requires trusted kiosk (`attendance`/`both`) | `403` | `403` | `403` | `403` | `401` |
| `POST /api/trips/:id/confirm-dispatch`, `POST /api/trips/:id/confirm-return` (with `NODE_ENV=production` or `REQUIRE_TRUSTED_KIOSK=true`) | Requires trusted kiosk (`godown`/`both`) | `403` | Requires trusted kiosk (`godown`/`both`) | Requires trusted kiosk (`godown`/`both`) | `403` | `403` | `401` |
| `GET /api/auth/totp/status`, `POST /api/auth/totp/setup`, `verify-setup`, `regenerate-recovery`, `disable` | Yes | `403` | `403` | `403` | `403` | `403` | `401` |
| `POST /api/auth/login/verify-2fa` (2nd step when TOTP is enabled on Admin account) | Valid MFA challenge cookie | N/A | N/A | N/A | N/A | N/A | `401` |
