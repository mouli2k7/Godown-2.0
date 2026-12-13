# Requirements Document (Starter)

> **Source:** Consolidated directly from [README.md](../README.md) (v1.1) and [DESIGN.md](../DESIGN.md) (v1.0).  
> **Rule:** Items marked **TBD** in the README remain **TBD** here until confirmed by the dealership owner.

---

## 1. Project Context

- **System:** HP Gas Dealership Operations Management System
- **Location:** Rajahmundry, Andhra Pradesh
- **Business owner / primary admin:** Dealership owner
- **Staff size:** ~20 employees
- **Dealership name & logo:** Placeholder `[Dealership name]` until an approved name and optional `assets/img/logo.svg` are supplied (no official HP Gas / HPCL logo or branding may be approximated).

---

## 2. Vision and Objectives

Build one centralized web application that digitizes attendance, cylinder movements, deliveries, stock accounting, and daily reporting so the dealership reduces manual registers, prevents unauthorized changes, and tracks operations in one place.

1. Automate employee attendance using fingerprint authentication (3 enrolled fingers per employee).
2. Digitize cylinder dispatches and returns at the godown.
3. Track delivery agents, trips, and completed deliveries.
4. Maintain accurate full-cylinder and empty-cylinder inventory (plus damaged and missing/disputed counts) derived from a movement ledger.
5. Enforce role-based access appropriate to each employee category.
6. Require administrator approval for any correction to a confirmed record.
7. Provide daily operational and stock reports.
8. Forecast whether available + confirmed incoming stock meets next-day demand.
9. Maintain a traceable audit history of important transactions and corrections.
10. Provide a mobile-friendly godown interface for phones and tablets.

---

## 3. Core Principles (Non-Negotiable)

1. **One source of truth:** Dashboards and reports are computed from the same underlying records as operational screens.
2. **Derived balances:** Stock balances are calculated from ledger movements, never freely overwritten.
3. **Fingerprint confirms identity, not quantity:** Biometric scans prove who confirmed an entry; physical counts, reconciliation, and controlled corrections handle quantity accuracy.
4. **Confirmed records are protected:** Confirmed transactions change only through admin-approved correction requests; the original value is always preserved.
5. **Server-side authorization:** Real security requires backend enforcement (prototype UI hiding is demonstration-only).
6. **Audit everything important:** Every important action and correction logs who, what, when, old value, and new value.
7. **No silent adjustments:** Stock discrepancies are flagged, investigated, and resolved through explicit authorized entries.

---

## 4. Confirmed Features and Phase Mapping

| # | Feature | Phase | Status in Prototype |
|---|---|---|---|
| 1 | Fingerprint attendance (3 fingers/employee, check-in/out, duration) | Phase 2 | Simulated scanner (`scanner-sim.js`) |
| 2 | Godown and delivery tracking (dispatches, returns, trips, duration) | Phase 4 | Sample data via `api.js` |
| 3 | Admin panel, permissions, and controlled corrections | Phases 1 & 5 | Simulated role switcher (`auth-sim.js`) |
| 4 | Fingerprint-confirmed dispatches and returns | Phase 4 | Simulated scanner (`scanner-sim.js`) |
| 5 | Daily inventory and operations dashboard | Phase 6 | Derived from `api.js` sample data |
| 6 | Pending orders and next-day stock planning | Phase 6 | Derived from `api.js` sample data |
| 7 | Real-time cylinder stock ledger (approved improvement) | Phase 3 | Ledger-derived balances in `api.js` |
| 8 | Mobile-friendly godown interface (approved improvement) | Phase 7 | Responsive from Phase 0 onward |

---

## 5. Business Rules and Formulas

### Attendance
- Each employee registers **3 fingers** (thumb, index, middle); **any one** registered finger is accepted.
- Duplicate scans must not create duplicate check-in/check-out records.
- Working duration = `Check-out timestamp - Check-in timestamp`.
- Timestamps use one defined timezone (proposed: Indian Standard Time, `Asia/Kolkata` — confirmation **TBD**).
- Missed check-out rule: **TBD**.
- Failed scan handling rule: **TBD**.

### Delivery Trips
- `Delivered = Full Dispatched - Full Returned (undelivered)`
- `Trip Duration = Return Time - Departure Time`
- Empty cylinders returned are tracked separately and are **not** added to the delivered count.
- Multiple trips per agent per day: expected to be supported; detailed rules **TBD**.

### Stock Ledger & Daily Reconciliation
- Full, empty, damaged, and missing/disputed cylinders are tracked as separate statuses/categories.
- Converting empty to full (refilling) must be recorded as ledger movements, not created as new physical stock.
- Starting daily formulas:
  - `Closing Full Stock = Opening Full Stock + Full Cylinders Received - Full Cylinders Dispatched + Full Cylinders Returned (undelivered)`
  - `Closing Empty Stock = Opening Empty Stock + Empty Cylinders Returned - Empty Cylinders Sent Out + Other Empty Stock Receipts`
- Detailed reconciliation rules for opening/closing stock verification, damaged cylinders, and missing cylinders: **TBD**.

### Next-Day Stock Readiness
- Inputs: available full cylinders, pending orders requiring full cylinders, confirmed incoming full cylinders from filling plant, unconfirmed expected incoming stock, optional safety buffer.
- Rule: **Unconfirmed incoming stock must not be treated as guaranteed**, and cylinders must never be double-counted.
- `Projected Shortfall = Pending Demand - (Available Full + Confirmed Incoming Full)` (when positive).
- Distinguishing pending vs. confirmed incoming orders: **TBD**.

---

## 6. Architecture Layers (v1.1)

| Layer | Scope | Status |
|---|---|---|
| Front-end prototype | Plain HTML, CSS, JS (`<script src>`), no build step, double-click `index.html`, `assets/js/api.js` over `localStorage` (`hpg_*`), bundled fonts & inline SVGs | **Decided (v1.1)** |
| Real backend & database | Server, real authentication, server-side RBAC, database, migrations, tamper-resistant audit log, backups | **TBD** (deferred until database/backend stack is chosen) |
| Fingerprint hardware | Physical scanner model, SDK, direct browser vs. local helper program | **TBD** (see [hardware-validation.md](hardware-validation.md)) |

---

## 7. Non-Functional Requirements

- **Security & Privacy:** Protect accounts, staff records, inventory data, and biometric templates (store protected templates rather than raw images unnecessarily).
- **Authorization:** Enforce permissions server-side once backend is connected.
- **Accuracy & Reliability:** Prevent duplicate submissions; failed scans or dropped connections must never partially save or corrupt stock/trip records.
- **Auditability & Backup:** Traceable history for all important actions and corrections; tested backup/recovery before production deployment.
- **Usability & Responsiveness:** Easy for non-technical staff; tested at `360 px`, `768 px`, and `1280 px`; large tap targets (`44 px` minimum, `56 px` in godown mode).
- **Offline Previewability (prototype):** Works via double-click (`file://`) with zero internet dependency at runtime.

---

## 8. Unresolved Questions (TBDs from README)

Do not assume answers to these items during prototype phases; use clear placeholders and confirm with the owner:

1. Which fingerprint scanner model and SDK will be used? *(Phase 0)*
2. Can the scanner enroll and identify 3 fingers per employee? *(Phase 0)*
3. How does the scanner communicate (direct from web page vs. local helper program)? *(Phase 0)*
4. Which backend framework, database, and hosting service will be used? *(Phase 0 — deferred)*
5. Is backend work done phase by phase or in one pass after prototype screens are approved? *(Phase 0 / 7)*
6. Official dealership name, logo file, and colour strictness (status green/amber vs. strict 3-colour)? *(Phase 0)*
7. Language: English only, or English and Telugu? *(Phase 1 / 7)*
8. Attendance kiosk hardware (10-inch landscape tablet vs. PC with scanner)? *(Phase 0 / 2)*
9. Office staff permissions? *(Phase 1)*
10. Missed check-out handling rule? *(Phase 2)*
11. Failed fingerprint scan handling rule (attendance and dispatch/return)? *(Phases 2, 4)*
12. Accounting rules for damaged and missing/disputed cylinders? *(Phase 3)*
13. Opening and closing stock verification rules? *(Phases 3, 6)*
14. Multiple trips per agent per day — detailed rules? *(Phase 4)*
15. Who may create dispatch and return entries? *(Phase 4)*
16. Should delivery agents see assigned customer orders? *(Phase 4)*
17. Which roles besides Admin may see a limited daily dashboard? *(Phase 6)*
18. How are pending and confirmed incoming orders distinguished? *(Phase 6)*
19. Offline / internet failure handling during live transactions, performance targets, backup frequency, retention periods, and staff guide format? *(Phase 7)*

---

## 9. Out of Scope Unless Separately Approved (Future Improvements)

- Customer order-to-delivery status tracking
- Automatic alerts for low stock and overdue trips
- Offline transaction queuing and synchronization
- Monthly reports with PDF or Excel exports
- Advanced employee productivity analytics
- Additional driver and vehicle management features
