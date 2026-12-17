# HP Gas Dealership Operations Management System

A web-based system that digitizes employee attendance, cylinder movements, delivery operations, stock management and daily reporting for an HP Gas dealership in Rajahmundry, Andhra Pradesh.

| | |
|---|---|
| **Version** | 1.1 (v1.0 consolidated requirements, plus the website build approach and design direction) |
| **Date** | October 2026 (v1.0), December 2026 (v1.1) |
| **Business owner / primary admin** | Dealership owner (project owner's father) |
| **Staff size** | ~20 employees |
| **Requirements** | Recorded |
| **Implementation roadmap** | Proposed |
| **Tech stack, hosting, fingerprint scanner** | Not selected (v1.0). Update in v1.1: front-end prototype is plain HTML, CSS and JavaScript; **backend & database selected: Node.js, Express and PostgreSQL**; hosting and fingerprint scanner are still open |
| **Build approach** | Decided in v1.1: a website built phase by phase, with HTML pages you can open in a browser at the end of every phase. See [section 5](#5-build-approach-a-website-you-can-open-after-every-phase) |
| **Visual design** | Drafted in v1.1: see [DESIGN.md](DESIGN.md). White base with blue and red accents |
| **Implementation** | Not started |

> This README is the master record of the project's ideas and requirements. It does not mean every feature is finalized or implemented. Unresolved decisions are marked **TBD**. When a decision changes, keep the original idea and add the new decision beside it so the project history is preserved.

> **Update (v1.1, December 2026):** the project is now built as a website that can be opened in a browser after every phase. Read this file together with [DESIGN.md](DESIGN.md), which holds the visual design. If the two disagree, this README wins on requirements and DESIGN.md wins on look and feel.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Features at a Glance](#2-features-at-a-glance)
3. [Roles and Permissions](#3-roles-and-permissions)
4. [Core Principles](#4-core-principles)
5. [Build Approach: A Website You Can Open After Every Phase](#5-build-approach-a-website-you-can-open-after-every-phase)
6. [Design and Visual Identity](#6-design-and-visual-identity)
7. [Conceptual Architecture](#7-conceptual-architecture)
8. [Development Phases Overview](#8-development-phases-overview)
9. [Phase 0: Requirements and Hardware Validation](#phase-0-requirements-and-hardware-validation)
10. [Phase 1: Application Foundation](#phase-1-application-foundation)
11. [Phase 2: Staff Management and Attendance](#phase-2-staff-management-and-attendance)
12. [Phase 3: Cylinder Stock Ledger](#phase-3-cylinder-stock-ledger)
13. [Phase 4: Delivery Trips and Fingerprint Confirmation](#phase-4-delivery-trips-and-fingerprint-confirmation)
14. [Phase 5: Correction Requests and Audit History](#phase-5-correction-requests-and-audit-history)
15. [Phase 6: Daily Dashboard and Stock Planning](#phase-6-daily-dashboard-and-stock-planning)
16. [Phase 7: Mobile Optimization, Testing and Deployment](#phase-7-mobile-optimization-testing-and-deployment)
17. [Non-Functional Requirements](#non-functional-requirements)
18. [Open Questions](#open-questions)
19. [Future Improvements (Not Yet Confirmed)](#future-improvements-not-yet-confirmed)
20. [Suggested Project Structure](#suggested-project-structure)
21. [Project Status and Change Log](#project-status-and-change-log)

---

## 1. Project Overview

### Vision

Build one centralized website that digitizes the dealership's attendance, cylinder movements, deliveries, stock and daily reporting. The system should reduce dependence on manual registers, improve accountability, prevent unauthorized changes to records, and let the owner see the whole operation in one place.

### Objectives

1. Automate employee attendance using fingerprint authentication.
2. Digitize cylinder dispatches and returns at the godown.
3. Track delivery agents, trips and completed deliveries.
4. Maintain accurate full-cylinder and empty-cylinder inventory.
5. Give every employee access appropriate to their role.
6. Require administrator approval for corrections to confirmed records.
7. Provide daily operational and stock reports.
8. Forecast whether available stock will meet the next day's demand.
9. Keep a reliable history of important transactions and changes.
10. Provide a mobile-friendly interface for staff working at the godown.

---

## 2. Features at a Glance

| # | Feature | Summary | Built in |
|---|---|---|---|
| 1 | Fingerprint attendance | Registration of 3 fingers per employee, check-in, check-out, working hours | Phase 2 |
| 2 | Godown and delivery tracking | Dispatches, returns, trips, delivery counts, trip duration | Phase 4 |
| 3 | Admin panel and permissions | Role-based access, individual histories, controlled corrections | Phases 1 and 5 |
| 4 | Fingerprint-confirmed transactions | Dispatches and returns verified by the delivery agent's fingerprint | Phase 4 |
| 5 | Daily inventory and operations dashboard | Opening and closing stock, daily summary, per-agent performance | Phase 6 |
| 6 | Pending orders and next-day planning | Manual order entry, stock readiness, shortfall calculation | Phase 6 |
| 7 | Real-time cylinder stock ledger | Every stock movement recorded; balances derived from the ledger. **Approved improvement** | Phase 3 |
| 8 | Mobile-friendly godown interface | Responsive, large-control transaction entry for phones and tablets. **Approved improvement** | Phase 7 |

---

## 3. Roles and Permissions

### Administrator (business owner)

The administrator can:

- View all employee attendance histories and all delivery-agent histories.
- View cylinder movement records and driver and godown activity histories.
- Manage employee accounts and roles.
- Review and approve or reject correction requests.
- Review daily inventory and operational reports.
- Manage relevant business records and settings.

Important changes are logged even when the administrator makes them.

### Employee categories

| Role | Description | Initial scope |
|---|---|---|
| **Office staff** | Perform office-related work | Features and permissions **TBD** *(v1.0)*. Least-privilege decision *(Phase 1)*: **own attendance only**. **Proposed (pending owner confirmation):** enter manual attendance for others when the scanner fails (stays `pending` until admin approves; entry feature built in Phase 2) |
| **Delivery staff** | Deliver cylinders to customers | Own attendance, delivery history, trip records and personal statistics only. Cannot see other agents' histories or full dealership reports |
| **Drivers** | Transport gas from the filling plant to the office and godown | Attendance tracking only in the first version. The admin views each driver's history. More features may come later |
| **Godown staff** | Record dispatches and returns at the godown | View relevant cylinder movements (who took cylinders, quantities, returns, timestamps). Cannot edit confirmed records. Can submit correction requests |
| **Godown manager** *(Proposed, pending owner confirmation)* | Manages godown stock and physical counts | Everything `Godown staff` can do, plus classifying damaged or missing cylinders and recording start/end-of-day physical counts |

### Initial permission matrix

| Permission | Admin | Office Staff | Delivery Staff | Drivers | Godown Staff | Godown Manager *(Proposed)* |
|---|---|---|---|---|---|---|
| View own attendance | Yes | Yes *(was TBD)* | Yes | Yes | Yes *(was TBD)* | Yes *(Proposed)* |
| View all attendance | Yes | No *(was TBD)* | No | No | No *(was No, unless authorized)* | No *(Proposed)* |
| Enter manual attendance on scanner failure | Yes (and approves pending) | **Proposed: Yes (for others; stays pending until Admin approves; was No)** | No | No | No | No *(Proposed)* |
| Enter forgotten check-out manually | Yes (logged as "entered by admin"; was TBD) | No | No | No | No | No *(Proposed)* |
| View own delivery history | Yes | No *(was TBD)* | Yes | Not applicable initially | Relevant operational records | Relevant operational records *(Proposed)* |
| View other agents' histories | Yes | No *(was TBD)* | No | Not applicable | Relevant operational records | Relevant operational records *(Proposed)* |
| View cylinder movements | Yes | No *(was TBD)* | No *(was TBD)* | No *(was TBD)* | Yes | Yes *(Proposed)* |
| Record physical counts & classify damaged/missing | Yes | No | No | No | No | **Proposed: Yes** |
| Edit confirmed records | Authorized admin action | No *(was TBD)* | No *(was TBD)* | No *(was TBD)* | No | No *(Proposed)* |
| Submit correction request | Yes | No *(was TBD)* | No *(was TBD)* | No *(was TBD)* | Yes | Yes *(Proposed)* |
| Approve / reject corrections | Yes | No | No | No | No | No *(Proposed)* |
| View complete dealership reports | Yes | No *(was No, unless authorized)* | No | No | No *(was No, unless authorized)* | No *(Proposed)* |

Every **TBD** must be resolved before the relevant phase is implemented.

---

## 4. Core Principles

1. **One source of truth.** Dashboards and reports are built from the same underlying records as the operational features, so attendance, delivery and inventory numbers never conflict.
2. **Derived balances.** Stock balances are calculated from the movement ledger. Nobody can freely overwrite the current quantity.
3. **Fingerprint confirms identity, not quantity.** A fingerprint proves a registered person confirmed an action. It does not prove the physical count is right, so it works alongside reconciliation, transaction history and controlled corrections.
4. **Confirmed records are protected.** Confirmed records change only through an approved correction. The original value is always preserved.
5. **Server-side authorization.** Permissions are enforced by the backend, not just by hiding buttons in the interface.
6. **Audit everything important.** Every important action and correction records who, what, when, the old value and the new value.
7. **No silent adjustments.** Stock discrepancies are recorded and investigated, not quietly adjusted away.

---

## 5. Build Approach: A Website You Can Open After Every Phase

> Added in v1.1 (December 2026). The original idea is kept and the new decision sits beside it, as the project rules require.

**Original idea (v1.0):** the technology stack was not selected, and the architecture was described only as a concept (frontend, backend, database, biometric scanner).

**New decision (v1.1):** build the project as a website, one phase at a time. At the end of every phase there must be HTML pages that can be opened in a browser by double-clicking the file, so the owner can see how the site looks and behaves before the next phase starts. The real backend, database, hosting and fingerprint scanner are still undecided (see [Open Questions](#open-questions)).

### How to preview a phase

1. Open the project folder and double-click `index.html`. It lists every page built so far, grouped by phase.
2. Use Chrome or Edge. Some browsers treat each local file as a separate site, so the sample data saved in the browser may not be shared between pages.
3. To check the phone layout, open Developer Tools (`F12`, or `Cmd+Option+I` on a Mac), turn on the device toolbar (`Ctrl+Shift+M`, or `Cmd+Shift+M` on a Mac), and try widths of 360 px, 768 px and 1280 px.
4. If a page misbehaves when opened as a file, run a simple local server from the project folder instead (for example `python -m http.server 8000`, then open `http://localhost:8000`). Pages should still be written so that double-clicking works.

### Two layers

| Layer | What it is | Status |
|---|---|---|
| Front-end prototype | Plain HTML, CSS and JavaScript pages with sample data and a simulated fingerprint scanner. Grows a little every phase | **Decided (v1.1)** |
| Real backend | Server, database, real login, real scanner integration, server-side permission checks | **TBD.** Selected in Phase 0 and connected once the screens are approved |

The pages reach all data through one file (`assets/js/api.js`). In the prototype it reads and writes sample data in the browser. Later, mostly that one file changes to talk to the real backend, so the screens do not have to be rebuilt.

### Rules for the prototype

- **No build step.** Nothing needs to be installed or compiled to view a phase.
- **Opens from a file.** Use plain `<script src="...">` tags. Do not use ES modules or `fetch()` on local `.json` files, because browsers block both when a page is opened as a file. Keep sample data in `.js` files (for example `window.HPG_SEED = {...}`).
- **Sample data, clearly labelled.** Data is saved in the browser's `localStorage` under keys starting with `hpg_`. Every page shows a "Prototype" strip (see DESIGN.md), and an admin-only "Reset sample data" action restores the starting data.
- **One data door.** Page scripts never touch `localStorage` directly; they call `api.js`.
- **Relative links only,** so the folder can be moved, zipped or shared.
- **No internet needed at runtime.** Fonts and icons are bundled in the project (system fonts as the fallback), because the godown connection may be unreliable.
- **Responsive from the first page.** See DESIGN.md for breakpoints.

### What is simulated in the prototype

| Real feature | In the prototype |
|---|---|
| Fingerprint scan | A labelled simulator panel with a "Scan fingerprint" button and three outcomes to try: success, failed scan and no connection. This lets every state in the confirmation flows be seen before any hardware is chosen |
| Login and roles | Sample accounts for each role, plus a role switcher at the top so the owner can see each role's menu and pages |
| Server-side permissions | The browser hides or blocks pages by role. **This is not real security.** Core Principle 5 is only met once the real backend enforces permissions |
| Database and stock ledger | Sample data in the browser. Stock balances are still calculated from ledger entries in code (Core Principle 2), never typed in directly |
| Audit log | Entries are recorded for important actions so the screens can be reviewed; real tamper-resistant logging comes with the backend |
| Timestamps | Browser clock, displayed in Indian Standard Time (Asia/Kolkata). Proposed, not yet confirmed |

> Acceptance criteria that depend on the server (permissions, audit integrity, duplicate prevention, ledger integrity, backups) can only be demonstrated in the prototype, not proven. They must be checked again when the real backend is connected.

### When is a phase finished?

A phase is finished when all of the following are true:

1. Everything in the phase's task list and **Acceptance criteria** is done for the prototype layer, and anything that needs the real backend is listed as pending.
2. The phase's **Viewable checkpoint** pages open by double-click with no errors in the browser console.
3. `index.html` shows the new pages under that phase's heading.
4. The pages follow [DESIGN.md](DESIGN.md).
5. The owner has looked at the result, and any requested changes are written in the change log.

### Rules for the coding assistant

These are for the AI coding tool (or any developer) working from this file.

1. Read this README and [DESIGN.md](DESIGN.md) fully before writing code.
2. Build **one phase at a time**, in order. Stop at the end of the phase and wait for the owner to review. Do not build ahead.
3. Use only the colours, fonts, spacing and components defined in DESIGN.md (`assets/css/tokens.css`). Do not invent new colours.
4. Do not draw, copy or approximate the official HP Gas or HPCL logo. Use the text placeholder described in DESIGN.md unless the owner supplies an approved logo file.
5. Where a task mentions a database, migrations, a server or a scanner SDK, build the sample-data or simulator stand-in described above. Do not pick the backend, database, hosting or scanner yourself; those are still open.
6. Do not guess an unresolved **TBD**. Use a clearly marked placeholder, list it in the phase summary, and ask the owner.
7. Do not weaken a Core Principle in the prototype (for example, never let a screen overwrite a stock balance directly).
8. Tick off a task only when it is done and checked. Do not delete earlier requirements, and when something changes, keep the original and add the new decision beside it.
9. At the end of each phase, report: pages added, how to open them, what is simulated, and what is still pending.

---

## 6. Design and Visual Identity

The full design specification is in [DESIGN.md](DESIGN.md). In short:

| Role | Colour | Used for |
|---|---|---|
| **Base** | White `#FFFFFF` | Page and card backgrounds, most of every screen |
| **Primary accent** | Blue `#0A4DA2` | Navigation, buttons, links, headings, full-cylinder indicators |
| **Secondary accent** | Red `#D3262E` | The margin rule, alerts, discrepancies, destructive actions. Used sparingly |

The colours follow the blue, red and white of HP Gas branding but are not official brand values. The look takes its cue from the dealership's own ledger book: white paper, pale blue ruled lines, blue ink and a red margin rule. Controls are large and easy to tap for the godown, and full and empty cylinders are always clearly separated. A small status palette (green and amber) is added only for status badges, because stock and attendance states need more than two colours.

---

## 7. Conceptual Architecture

The technology stack is **not selected**. This is a conceptual layout, not a final decision.

> Update (v1.1): the front-end prototype layer that gets built first is described in [section 5](#5-build-approach-a-website-you-can-open-after-every-phase). The layout below is still the target architecture.

```
Frontend:   Admin dashboard · Employee portal · Mobile godown interface
Backend:    Authentication · Permissions · Business rules · Validation
Database:   Employees · Attendance · Trips · Stock ledger · Approvals · Audit log
Biometric:  Compatible scanner and verification interface
```

The backend enforces permissions, validates movements, applies stock changes and records audit history. The frontend displays information and collects authorized input.

How the pieces connect:

```
                    Admin Panel
          (staff management, permissions, approvals)
                         |
     +-------------------+-------------------+
     |                                       |
 Attendance                          Delivery Operations
 (check-in / out, hours)             (trips, dispatches, returns)
     |                                       |
     +---------- Shared Data & Stock Ledger -+
          (employees, transactions, balances, audit history)
                         |
     +-------------------+-------------------+
     |                                       |
 Daily Dashboard                       Stock Planning
 (stock and productivity)         (pending orders, next-day readiness)
```

---

## 8. Development Phases Overview

These phases are a proposed roadmap, not additional business requirements. The order can be revised once hardware, stack and operational rules are confirmed.

| Phase | Name | Goal | Depends on | You can open in the browser (v1.1) |
|---|---|---|---|---|
| 0 | Requirements and Hardware Validation | Understand the current workflow and confirm scanner feasibility before coding | none | Style guide page |
| 1 | Application Foundation | Basic app, database, authentication, roles, admin panel, audit logging | 0 | Login, main layout, staff accounts, audit log |
| 2 | Staff Management and Attendance | Employee records and fingerprint attendance | 1 | Staff profiles, finger enrollment, attendance kiosk, attendance history |
| 3 | Cylinder Stock Ledger | Reliable foundation for inventory accounting | 1 | Stock balances, ledger, physical count |
| 4 | Delivery Trips and Fingerprint Confirmation | Digitized dispatch and return, linked to the ledger | 2, 3 | Dispatch, return, trips, trip detail |
| 5 | Correction Requests and Audit History | Prevent unauthorized changes to confirmed records | 4 | Correction requests, approval queue, audit timeline |
| 6 | Daily Dashboard and Stock Planning | Daily overview for the owner and next-day readiness | 3, 4, 5 | Daily report, agent performance, stock planning |
| 7 | Mobile Optimization, Testing and Deployment | Production-ready system piloted with real staff | 1 to 6 | Every page on phone, tablet and desktop |

> Note: responsive layouts should be used from Phase 1 onward. Phase 7 is for optimizing and testing the godown workflows on real devices, not for starting mobile support from scratch.

---

## Phase 0: Requirements and Hardware Validation

**Goal:** Understand the current workflow before writing code.

### Tasks

- [x] Document the existing attendance process. *(Original: Document the existing attendance process. Update: paper book; working hours vary with bookings/day with no late or overtime rules; record actual check-in/out only; forgotten check-out entered by admin as "entered by admin"; scanner failure entered by office staff as "pending" for admin approval, proposed)*
- [ ] Document how cylinders arrive from the filling plant.
- [ ] Understand how dispatch and return quantities are currently recorded.
- [ ] Confirm the meaning of a "delivery" and a "completed trip".
- [ ] Evaluate fingerprint scanners and their integration options. *(Environment answered: Wi-Fi covers the office, staff use both phones and PCs, and a PC with the scanner is an option for the attendance kiosk; scanner model and SDK remain TBD)*
- [ ] Finalize initial employee roles and permissions (resolve the TBD cells in the matrix). *(Phase 1 least-privilege cells updated in [docs/permissions.md](docs/permissions.md); proposed `godown manager` role and `office staff` manual attendance entry pending owner confirmation; Phase 4/6 operational TBDs still open)*
- [x] Define how opening stock, closing stock and corrections will work. *(Original: Define how opening stock, closing stock and corrections will work. Update: stock physically counted at start and end of each day; mismatches trace per-agent breakdown of dispatched, delivered, returned undelivered, empties returned; godown manager decides damaged/missing, proposed role pending confirmation; corrections follow Phase 5)*
- [ ] Select the framework, database and hosting service. *(Original: not selected. Update: **Node.js, Express and PostgreSQL** selected; hosting service still TBD)*
- [x] *(Added v1.1)* Build `assets/css/tokens.css` and `pages/style-guide.html` from [DESIGN.md](DESIGN.md) so the look can be approved before features are built.
- [ ] *(Added v1.1)* Note: the front-end prototype layer is already decided (plain HTML, CSS and JavaScript, see [section 5](#5-build-approach-a-website-you-can-open-after-every-phase)). The task above is about the real backend, database and hosting.

### Hardware questions to answer

- Which fingerprint scanner model and SDK will be used?
- Can it enroll and identify three fingers per employee?
- How does the scanner communicate with the web application (device connectivity)?
- Does it support secure matching and storage of protected templates rather than raw images?
- *(Added v1.1)* Can a web page talk to the scanner directly, or does the scanner need a small helper program installed on the computer it is plugged into? This affects hosting and how the attendance and godown screens are set up.

### Deliverables

Requirements document, workflow diagrams, initial data model, hardware feasibility findings.

- Starter docs drafted from this README (TBDs preserved for owner review): [docs/requirements.md](docs/requirements.md), [docs/workflows.md](docs/workflows.md), [docs/permissions.md](docs/permissions.md), [docs/data-model.md](docs/data-model.md), [docs/hardware-validation.md](docs/hardware-validation.md).

### Acceptance criteria

The main workflows and unresolved decisions are documented, and a feasible scanner integration approach has been identified.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `index.html` | A simple start page that will list every page built so far, grouped by phase |
| `pages/style-guide.html` | The full look of the site on one page: white background, blue and red accents, buttons, form fields, badges, ledger tables, cards, alerts and the full and empty cylinder indicators |

**Check:** Does it feel like an HP Gas business? Is the red used lightly enough? Is the text easy to read for staff who are not technical? Approve the look or list changes before Phase 1.

---

## Phase 1: Application Foundation

**Goal:** Create the basic application and its security model.

**Features:** Feature 3 (admin panel and permissions), foundation for all others.

### Tasks

- [x] Initialize the project and development environment.
- [x] Set up the database and configuration (`.env.example`, migrations).
- [x] Implement authentication.
- [x] Implement employee registration and role-based access control (admin, office staff, delivery staff, driver, godown staff).
- [x] Build the initial admin panel.
- [x] Create audit logging for important administrative actions.
- [x] Use responsive layouts from the start.
- [x] *(Added v1.1)* Build `index.html` (page launcher), the shared layout (sidebar and top bar), the prototype role switcher and `assets/js/api.js` with sample data. In server mode (`http://localhost`), `api.js` talks to Express/PostgreSQL and hides the sample passcode sign-in and role switcher; in `file://` mode, it falls back to sample data.

### Deliverables

Working application foundation with protected user accounts and role-specific access.

### Acceptance criteria

Unauthorized users cannot access protected pages or perform restricted actions.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/login.html` | Sign-in screen with sample accounts for each role |
| `pages/dashboard.html` | The main layout (sidebar, top bar, page area) with an empty-state card for each module still to come |
| `pages/staff.html` | Staff table with role badges, plus an add and edit form with a role selector |
| `pages/audit-log.html` | Sample entries showing who did what and when, with old and new values |
| Role switcher (top bar, prototype only) | Switch between Admin, Office staff, Delivery staff, Driver and Godown staff to see how the menu and pages change |

**Check:** The menu shows only what each role should see (matrix in [section 3](#3-roles-and-permissions)). Opening a page a role should not see shows a clear "no access" screen. This is simulated; real enforcement comes with the backend.

---

## Phase 2: Staff Management and Attendance

**Goal:** Implement employee records and attendance workflows.

**Features:** Feature 1 (fingerprint attendance).

### Tasks

- [x] Create employee profiles and staff categories. *(Added `godown_manager` role and `joined_date`; `pages/staff-profile.html`)*
- [x] Support registration of three fingers per employee (thumb, index, middle). Any one registered finger is accepted. *(Schema, UI, and protected template storage implemented; `SCANNER_MODE=none` blocks fake enrollment by default until real scanner or explicit `SCANNER_MODE=simulator` is active)*
- [ ] Integrate the selected fingerprint scanner. *(Pending hardware selection in [docs/hardware-validation.md](docs/hardware-validation.md). `SCANNER_MODE=none` is the default; `device` mode reports "not implemented"; `simulator` mode is dev/demo-only and blocked in `NODE_ENV=production`)*
- [x] Implement check-in and check-out records. *(One check-in and one check-out per day stored in UTC, displayed in `Asia/Kolkata`; manual entry works when no scanner is available)*
- [x] Calculate working duration (check-out minus check-in). *(No late or overtime rules; actual times and duration only)*
- [x] Prevent duplicate check-ins and check-outs from repeated scans. *(Repeat scans within 1 minute are ignored and show "Already scanned")*
- [x] Handle missed scans and incomplete attendance records. *(Admin forgotten check-out marked "entered by admin"; office staff scanner-failure manual entry stays "pending" until admin approval/rejection)*
- [x] Record timestamps in one defined timezone. *(Stored in UTC `TIMESTAMPTZ` and displayed in `Asia/Kolkata`)*
- [x] Build attendance history pages (employees see their own; the admin sees everyone, including office, delivery, driver and godown staff). *(`pages/attendance.html` and `pages/attendance-kiosk.html`)*

### Attendance record fields

| Field | Purpose |
|---|---|
| Employee ID / name | Identifies the employee |
| Attendance date | Identifies the working day |
| Check-in / check-out timestamp | Arrival and departure |
| Working duration | Elapsed time between arrival and departure |
| Verification result | Whether fingerprint authentication succeeded |
| Attendance status | Present, incomplete, or another approved status |

### Flow

1. The employee arrives and scans a registered fingerprint.
2. The scanner identifies the employee and the system records the check-in time.
3. At the end of work the employee scans again; the system records the departure time and calculates duration.

### Decisions needed

- What happens when an employee forgets to check out? *(Original: **TBD**.)* **Decided:** the admin enters it manually, recording who entered it, when and why, and showing it as `"entered by admin"`. No late or overtime rules apply; record actual check-in and check-out only.
- How are failed scans handled? *(Original: **TBD**.)* **Decided for attendance (office entry permission proposed, pending confirmation):** office staff enter the attendance manually and it stays `"pending"` until the admin approves it (built in Phase 2).
- **Phase 2 unclear rules kept as TBD (not guessed):**
  - Overnight / past-midnight shifts spanning two `Asia/Kolkata` calendar dates (**TBD** — current rule is one check-in and one check-out per calendar day).
  - Resubmitting manual attendance for a day whose pending entry was rejected by the admin (**TBD**).
  - Correcting an already-approved check-in or check-out timestamp (Phase 5 correction flow vs. direct admin action) (**TBD**).

### Technical notes

- Prefer secure biometric matching and protected templates over storing raw fingerprint images unnecessarily.
- Restrict access to employee and biometric data.

### Deliverables

Working attendance module.

### Acceptance criteria

A registered employee can check in and out using an accepted fingerprint, and the system records the correct employee and timestamps.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/staff-profile.html` | One employee: details, staff category, registered fingers and recent attendance |
| `pages/finger-enrollment.html` | Step-by-step enrollment of three fingers (thumb, index, middle) using the scanner simulator, with a clear "any one finger works" message |
| `pages/attendance-kiosk.html` | A large "scan to check in or check out" screen for the entrance, showing who just scanned and the time. Try each simulator outcome: success, failed scan and repeated scan |
| `pages/attendance.html` | Attendance history: employees see only their own, the admin sees everyone, with filters by date and staff category, working hours, and flagged incomplete days |

**Check:** Check-in followed by check-out gives the right duration. A repeated scan does not create a duplicate. A missing check-out shows as incomplete *(Original: the rule for fixing it is still **TBD**. Update: admin enters missing check-out manually, logged with who/when/why and shown as "entered by admin")*.

---

## Phase 3: Cylinder Stock Ledger

**Goal:** Establish a reliable foundation for inventory accounting.

**Features:** Feature 7 (real-time stock ledger, approved improvement).

### Tasks

- [x] Define cylinder statuses (full, empty, damaged, others as approved) and movement types. *(Defined in [docs/inventory-model.md](docs/inventory-model.md): `full`, `empty`, `damaged`, `missing_disputed`, `at_filling_plant`, `with_agents` and 10 double-entry movement types)*
- [x] Record stock receipts from the filling plant and dispatches to delivery agents.
- [x] Record empty-cylinder returns and refilling movements. *(Refills move `empty -> at_filling_plant -> full` without double-counting)*
- [x] Record returned-undelivered full cylinders, damaged cylinders, missing or disputed cylinders, and approved adjustments. *(`opening_stock` and `approved_adjustment` restricted to `admin`)*
- [x] Maintain balances derived from the ledger (no free overwriting). *(Calculated from `stock_ledger_entries` with database triggers blocking `UPDATE`/`DELETE` and server-side rejection of negative balances + `idempotencyKey` duplicate protection)*
- [x] Implement physical stock counts and discrepancy records. *(`physical_stock_counts` with opening/closing checkpoints, discrepancy flagging, per-agent day breakdown from ledger entries, and admin adjustment resolution)*
- [x] Preserve full movement history.

### Movements tracked

- Full cylinders received from the filling plant
- Full cylinders dispatched to delivery agents
- Full cylinders returned undelivered
- Empty cylinders returned by delivery agents
- Empty cylinders sent to the filling plant for refilling
- Cylinders returned from refilling, categorized by current status
- Damaged cylinders
- Missing or disputed cylinders
- Approved inventory adjustments

### Ledger entry fields

| Field | Purpose |
|---|---|
| Transaction ID | Unique movement identifier |
| Movement type | Receipt, dispatch, return, transfer, adjustment, etc. |
| Cylinder status | Full, empty, damaged, or another approved category |
| Quantity | Number of cylinders moved |
| Date and time | When the movement occurred |
| Related employee | Person associated with the transaction |
| Related trip | Trip reference, where applicable |
| Confirmation status | Pending, confirmed, or another defined status |
| Recorded by | Person or process that created the entry |
| Audit reference | Link to confirmation or correction history |

### Discrepancy handling

1. Record the physical count (start and end of each day).
2. Calculate the difference from the system balance.
3. Flag the discrepancy and display a per-agent breakdown (`dispatched`, `delivered`, `returned undelivered`, `empties returned`) so each delivery agent's cylinders taken and brought back can be traced and recalculated.
4. Investigate the relevant transactions.
5. Record an authorized adjustment if required (godown manager decides damaged or missing cylinders; proposed role pending owner confirmation).
6. Preserve the original ledger history.

> Full and empty cylinders are separate stock categories. A cylinder changing from empty to full must be represented by a recorded movement, not counted as a new physical cylinder.

### Decisions needed

- How are damaged or missing cylinders accounted for? *(Original: **TBD**.)* **Decided (proposed role pending confirmation):** the godown manager manages stock and decides which cylinders are damaged or missing.
- How are opening and closing stock verified? *(Original: **TBD**.)* **Decided:** stock is physically counted at the start and end of each day; if the count does not match, staff trace each delivery agent's cylinders taken and brought back and recalculate using the per-agent breakdown.

### Deliverables

Stock ledger and basic inventory views.

### Acceptance criteria

Stock balances can be reproduced from the opening stock and recorded movements, and discrepancies are visible.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/stock.html` | Current balances for full, empty and damaged cylinders shown separately, plus a missing or disputed count, each derived from the ledger |
| `pages/stock-ledger.html` | Every movement in a filterable ruled table, with a form to add a movement (receipt, dispatch, return, refill, adjustment) |
| `pages/stock-count.html` | Enter a physical count, see the difference from the system balance, and flag the discrepancy |

**Check:** Adding a movement changes the right balance and no other. There is no way to type a balance directly. A discrepancy is clearly visible and the original history is preserved.

---

## Phase 4: Delivery Trips and Fingerprint Confirmation

**Goal:** Digitize delivery dispatches and returns.

**Features:** Feature 2 (godown and delivery tracking) and Feature 4 (fingerprint-confirmed transactions).

### Tasks

- [x] Create delivery-agent trip records with unique trip IDs. *(`T-0001`, ... in `trips` table; default one active `pending`/`open` trip per agent at a time, pending owner confirmation)*
- [x] Record dispatch quantities. *(Pending dispatch saves zero stock change; creator or admin can cancel pending)*
- [x] Associate each return with the correct open trip.
- [ ] Integrate fingerprint confirmation for dispatch and return. *(Backend + UI flow built on `scannerAdapter` — `SCANNER_MODE=simulator` and admin manual fallback work; real scanner hardware mode `device` remains pending hardware selection in [docs/hardware-validation.md](docs/hardware-validation.md))*
- [x] Calculate delivered quantities and trip duration. *(Server computes `delivered = dispatched - returned_undelivered` and `trip_duration = return_at - dispatch_at`)*
- [x] Handle failed scans, duplicate submissions and mismatched quantities. *(Shows `"Not confirmed. Nothing was saved."`; `idempotencyKey` prevents duplicates; `empty_returned != delivered` marks `returned_with_exception` with required note)*
- [x] Support multiple trips per agent per day (detailed rules **TBD**). *(Original: detailed rules TBD. **Owner decision:** an agent returns from a trip before starting the next one — one open trip per agent at a time, many trips a day, one after another; full cylinders returned undelivered go back into godown full stock and can be dispatched again, to any agent, on a later trip)*
- [x] Connect every confirmed transaction to the stock ledger. *(Trip and `dispatch_out` / `return_full_undelivered` / `return_empty` entries commit in one database transaction)*

### Dispatch record

| Field | Description |
|---|---|
| Trip ID | Unique identifier for the trip |
| Delivery agent | Employee performing the trip |
| Dispatch date and time | When the agent leaves |
| Full cylinders taken | Number of full cylinders dispatched |
| Associated orders | Orders assigned to the trip, if tracked |
| Confirmation status | Whether the dispatch has been confirmed |
| Recorded by | Authorized person entering the transaction |

### Return record

- Delivery agent identity and associated trip
- Return date and time
- Empty cylinders returned
- Full cylinders returned undelivered
- Fingerprint confirmation result
- Any discrepancy or exception

### Calculations

```
Delivered      = Full Dispatched - Full Returned (undelivered)
Trip Duration  = Return Time - Departure Time
```

Example:

| Movement | Quantity |
|---|---|
| Full cylinders dispatched | 6 |
| Full cylinders returned undelivered | 2 |
| Cylinders successfully delivered | 4 |
| Empty cylinders returned | 4 |

Empty cylinders returned are a separate measure and are not added to the delivered count. Trip duration includes travel and waiting, so it is not the same as time spent with customers.

### Confirmation flow

**Dispatch**

1. An authorized person enters the outgoing quantities.
2. The system displays the transaction details.
3. The delivery agent scans a registered fingerprint.
4. The system verifies identity.
5. The system saves the confirmed transaction with timestamp and agent identity.

**Return**

1. Enter empty cylinders returned.
2. Enter full cylinders returned undelivered.
3. Display the return details.
4. Verify the agent with a registered fingerprint.
5. Save the confirmed return.

### Decisions needed

- Who may create dispatch and return entries? *(Original: **TBD**.)* **Default enforced (pending owner confirmation):** `admin`, `godown_manager`, and `godown` staff (still requires the delivery agent's fingerprint).
- How should a failed fingerprint scan be handled? *(Original: **TBD**.)* Shows `"Not confirmed. Nothing was saved."` and **default enforced (pending owner confirmation):** `admin` may confirm manually with a written reason (logged to `audit_log`).
- Should delivery agents see assigned customer orders? (**TBD** — customer orders not built in Phase 4).

### Deliverables

Working delivery-trip module connected to the stock ledger.

### Acceptance criteria

A dispatch and return are associated with the correct employee and trip, and inventory changes occur only according to the approved transaction rules.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/dispatch.html` | Godown screen, built for a phone first: pick the delivery agent, enter full cylinders going out, review the details, then confirm with the simulated fingerprint |
| `pages/return.html` | Pick the open trip, enter empties returned and full cylinders returned undelivered, review, then confirm with the simulated fingerprint |
| `pages/trips.html` | All trips with their status (open, returned, discrepancy) and filters by agent and date |
| `pages/trip-detail.html` | One trip: dispatched, returned undelivered, delivered, empties returned and trip duration |

**Check:** Delivered equals dispatched minus returned undelivered (6 out, 2 back, 4 delivered). A failed scan or a dropped connection clearly says "not confirmed" and changes no stock. Confirmed dispatches and returns appear in the stock ledger.

---

## Phase 5: Correction Requests and Audit History

**Goal:** Prevent unauthorized changes to confirmed records.

**Features:** Feature 3 (controlled corrections).

### Tasks

- [x] Build correction-request forms.
- [x] Record the original value and the proposed correction with a reason.
- [x] Keep the original record unchanged while a request is pending.
- [x] Let the administrator approve or reject requests.
- [x] Apply approved changes through controlled operations only.
- [x] Maintain the history of decisions and changes.
- [x] Make sure godown staff cannot directly edit confirmed transactions.

> **Scope note:** Covers confirmed dispatches/returns (`trips`) and confirmed `stock_ledger_entries`. Attendance corrections remain **TBD** (handled via Phase 2 manual entries). Direct `UPDATE`/`DELETE` on confirmed records is locked in both API routes (`403`) and PostgreSQL triggers for every role including admin; admin-initiated corrections go through `correction_requests`.

### Example workflow

Godown staff notice that the system shows Agent A took six cylinders, but the agent actually took five.

1. Godown staff select the incorrect record.
2. They submit a correction request with the requested quantity and reason.
3. The original record stays unchanged while the request is pending.
4. The administrator reviews and verifies the information.
5. The administrator approves or rejects the request.
6. If approved, the official record reflects the corrected value.
7. The audit history keeps the original value, proposed value, decision, timestamps and the identities of everyone involved.

### Deliverables

Correction workflow and administrative audit history.

### Acceptance criteria

Godown staff cannot directly edit confirmed transactions, and every approved correction is traceable.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/corrections.html` | Godown view: pick a confirmed record and send a correction request with the new value and a reason. Admin view: a queue of pending requests, each showing original value, proposed value and reason, with Approve and Reject |
| `pages/audit-log.html` (extended) | A timeline of corrections with original value, proposed value, decision, time and everyone involved |

**Check:** While a request is pending the original record is unchanged. After approval the record shows the corrected value and the history still shows the original. Godown staff have no edit button on confirmed records.

---

## Phase 6: Daily Dashboard and Stock Planning

**Goal:** Give the owner a complete daily operational overview.

**Features:** Feature 5 (daily inventory and operations dashboard) and Feature 6 (pending orders and next-day planning).

Initial access is **admin only**. Whether godown staff or others get a limited view is **TBD**.

### Daily dashboard tasks

- [x] Record or confirm opening stock (full and empty, separately).
- [x] Calculate closing full and empty stock.
- [x] Display the daily operations summary.
- [x] Provide per-agent delivery statistics.
- [x] Compare system-calculated stock with physically counted stock and show differences.
- [x] Display unresolved discrepancies and pending trips.

### Daily operations summary

- Delivery agents who attended
- Trips completed
- Full cylinders received from the filling plant
- Full cylinders dispatched
- Cylinders successfully delivered
- Empty cylinders returned
- Full cylinders returned undelivered
- Empty cylinders sent for refilling
- Pending trips and unresolved discrepancies

### Per-agent performance

Attendance status, trips completed, cylinders dispatched, cylinders delivered, empty cylinders returned, full cylinders returned undelivered, and total trip duration. These come from recorded transactions rather than manually entered totals.

### Starting formulas

```
Closing Full Stock  = Opening Full Stock
                    + Full Cylinders Received
                    - Full Cylinders Dispatched
                    + Full Cylinders Returned

Closing Empty Stock = Opening Empty Stock
                    + Empty Cylinders Returned
                    - Empty Cylinders Sent Out
                    + Other Empty Stock Receipts
```

These are starting formulas. The final inventory model must define how empties sent for refilling, returned full cylinders, damaged cylinders and other movements are recorded so that nothing is counted twice.

### Stock planning tasks

- [x] Build a page for authorized users (initially the admin) to enter pending orders.
- [ ] Track which orders are assigned to delivery agents, if order-level tracking is implemented. *(Not implemented — omitted per Phase 6 decision: pending orders track cylinder quantities only, no customer-level or agent assignment.)*
- [x] Compare available stock with demand and incoming stock.
- [x] Show shortages and the additional cylinders required.

### Stock readiness inputs and outputs

| Inputs | Outputs |
|---|---|
| Available full cylinders | Pending order count and cylinder requirement |
| Pending orders requiring full cylinders | Available full-cylinder stock |
| Confirmed incoming stock from the filling plant | Confirmed incoming stock |
| Expected incoming stock not yet confirmed | Expected demand |
| Desired safety buffer, if configured | Projected stock balance |
| | Whether the dealership is ready for the next day |
| | Additional cylinders required, if any |

Example:

| Item | Quantity |
|---|---|
| Full cylinders currently available | 60 |
| Confirmed incoming full cylinders | 15 |
| Pending demand | 80 |
| **Expected shortfall** | **5** |

Unconfirmed incoming stock must not be treated as guaranteed, and the same cylinders must not be counted twice.

### Decisions needed

- Which roles may see the daily dashboard? (**TBD**, admin only initially)
- How are pending and confirmed incoming orders distinguished? (**TBD**)

### Deliverables

Daily inventory dashboard, delivery reports and next-day stock-planning page.

### Acceptance criteria

Dashboard totals reconcile with the underlying records, and the stock-planning page correctly identifies shortages under the configured business rules.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| `pages/daily-report.html` | The owner's daily overview: opening and closing stock (full and empty separately), the operations summary, pending trips and unresolved discrepancies |
| `pages/agent-performance.html` | Per-agent table: attendance, trips, dispatched, delivered, empties returned, returned undelivered and total trip duration |
| `pages/planning.html` | Enter pending orders and see available stock, confirmed incoming stock, demand, projected balance, whether the dealership is ready, and any shortfall (60 available plus 15 confirmed incoming against 80 demand leaves a shortfall of 5) |

**Check:** Totals match the ledger and the trips. Unconfirmed incoming stock is not counted as guaranteed. Only the admin can open these pages.

---

## Phase 7: Mobile Optimization, Testing and Deployment

**Goal:** Prepare the application for actual use at the dealership.

**Features:** Feature 8 (mobile-friendly godown interface, approved improvement).

### Mobile interface requirements

- Responsive layouts for phones, tablets and desktops.
- Large, easy-to-tap controls.
- Clearly separated full-cylinder and empty-cylinder quantities.
- Clear identification of the delivery agent.
- A review screen before fingerprint confirmation.
- Clear success and failure messages.
- Visible pending and completed transactions.
- A simple way to view relevant movement records.
- A correction-request option for authorized godown staff.

Example: a godown staff member selects Agent A and enters five full cylinders. The screen shows the agent, quantity and movement type, and the agent verifies with a registered fingerprint. The dispatch is finalized only after successful authentication and validation. If the fingerprint fails or the connection drops, the interface clearly shows the transaction was **not** confirmed.

The mobile interface must enforce the same permissions as desktop. It must not expose extra data or allow godown staff to edit confirmed records.

### Tasks

- [ ] Optimize godown workflows for phones and tablets. *(Phase 7a built responsive layouts, `.godown-mode` 56 px tap targets, `.field-row` stacking, and mobile entry-list tables for 360 px / 768 px / 1280 px; testing on real dealership phones and tablets remains pending.)*
- [x] Test permissions and data security. *(Phase 7a: documented in [docs/security-review.md](docs/security-review.md) — `httpOnly`/`SameSite`/`Secure` cookies, CSRF protection, security headers, timing-safe generic login errors, AES-256-GCM biometric template encryption at rest, `0` `npm audit` vulnerabilities, restricted PostgreSQL app role script, and automated tests in `tests/phase7a-hardening.test.js`.)*
- [ ] Test scanner behavior under realistic conditions. *(Requires physical fingerprint scanner hardware/SDK integration; `SCANNER_MODE=device` remains reserved and `SCANNER_MODE=simulator` is blocked in production.)*
- [x] Test failed connections and transaction retries. *(Phase 7a: tested mid-transaction crash rollback, concurrent double-click idempotency, DB unavailable `503` handling, `15s` client timeout, and no-offline-mode `"Nothing was saved"` messaging in `tests/phase7a-hardening.test.js`.)*
- [x] Configure backups and recovery procedures. *(Phase 7a: added [docs/backup-recovery.md](docs/backup-recovery.md), `backend/scripts/backup.js`, and `backend/scripts/restore.js` with AES-256-GCM encryption, 30-day retention, and automated fresh-database restore proof; off-server sync destination to be configured on the chosen host.)*
- [ ] Deploy in a controlled environment. *(Hosting provider remains TBD; Phase 7a host-neutral readiness plus Phase 7b Ubuntu VPS deployment kit (`docs/deployment-vps.md`, `deploy/vps/*`), trusted kiosk devices, and Admin TOTP 2FA are built and tested, awaiting host provisioning and DNS setup.)*
- [ ] Pilot with a small group of staff before expanding. *(Pending chosen hosting provider, physical scanner hardware, and real dealership phones.)*
- [x] Write operating instructions for staff. *(Phase 7a: plain-language role guide written in [docs/staff-guide.md](docs/staff-guide.md).)*

### Decisions needed

- What happens if the internet fails during a transaction? (**TBD**, depends on scanner and device architecture). **Phase 7a decision:** **No offline mode** — failed or unconfirmed requests show `"Nothing was saved"`; staff record the entry in the paper book and enter it later once connected.
- Performance targets, backup frequency, retention periods and hosting requirements (**TBD**). **Phase 7a proposed defaults (pending owner confirmation):** API `< 500 ms`, pages `< 2 s` under 1-year data; daily encrypted backups, 30-day retention, off-server copy, monthly restore drill; hosting provider remains **TBD**.

### Deliverables

Tested and deployed application with operating instructions.

### Acceptance criteria

Staff can complete the core workflows reliably, sensitive data remains protected, and the business has a tested backup and recovery process.

### Viewable checkpoint (added v1.1)

| Open | What you should see |
|---|---|
| Every page above | At 360 px (phone), 768 px (tablet) and 1280 px (desktop), with large tap targets and the godown screens easy to use with one hand |
| `index.html` | Converted from the prototype launcher into the real entry point (redirects to login or the user's home) once the backend is connected, with the prototype-only strip and simulators removed |
| Staff operating instructions | A short guide for office, delivery, driver and godown staff (format **TBD**) |

**Check:** Full and empty quantities are never confused. Every confirmation flow has a review screen and clear success and failure messages. The same permissions apply on phone and desktop. The pilot group can finish the core tasks without help.

---

## Non-Functional Requirements

| Area | Requirement |
|---|---|
| Security | Protect accounts, staff information, inventory data and biometric-related information |
| Authorization | Enforce permissions on the server, not just in the interface |
| Accuracy | Prevent duplicate transactions and inconsistent stock calculations |
| Auditability | Keep traceable histories of important transactions and corrections |
| Usability | Easy for employees who are not technically experienced |
| Responsiveness | Support phones, tablets and desktops |
| Reliability | Handle errors and failed transactions without corrupting records |
| Backup and recovery | Protect historical records from accidental loss |
| Maintainability | Keep the code organized so features can be improved independently |
| Privacy | Restrict access to employee and biometric data |
| Previewability *(v1.1)* | Every phase can be opened as plain HTML by double-clicking, with no build step or server, while the prototype layer is in use |

---

## Open Questions

| Question | Phase | Status |
|---|---|---|
| Which fingerprint scanner will be used? | 0 | TBD |
| Can the scanner support three enrolled fingers per employee? | 0 | Hardware validation required |
| How will the scanner communicate with the application? | 0 | TBD |
| Which database, framework and hosting service will be used? | 0 | Not selected (v1.0). Update: **Node.js, Express and PostgreSQL** selected; hosting service still TBD |
| Which permissions should office staff receive? | 1 | TBD (v1.0). Least-privilege baseline: own attendance only. **Proposed (pending owner confirmation):** enter manual attendance for others on scanner failure (admin approves; built in Phase 2) |
| What happens when an employee forgets to check out? | 2 | TBD (v1.0). **Closed:** admin enters it manually (records who, when, why; shown as "entered by admin"); no late/overtime rules |
| How should a failed fingerprint scan be handled? | 2, 4 | TBD (v1.0). **Attendance closed (office permission proposed):** office staff enter manually as "pending" until admin approves. **Dispatch/return (Phase 4): still TBD** |
| Can a delivery agent complete multiple trips in a day? | 4 | Expected to be supported; detailed rules TBD *(v1.0)*. **Closed (owner decision):** agent returns from a trip before starting the next one (one open trip per agent at a time, many trips a day, one after another); full cylinders returned undelivered return to godown full stock and can be dispatched again to any agent |
| Who may create dispatch and return entries? | 4 | Detailed permissions TBD |
| Should delivery agents see assigned customer orders? | 4 | TBD |
| How are damaged or missing cylinders accounted for? | 3 | Detailed rules TBD (v1.0). **Closed (proposed role pending confirmation):** godown manager manages stock and decides which cylinders are damaged or missing |
| How are opening and closing stock verified? | 3, 6 | Detailed reconciliation rules TBD (v1.0). **Closed:** physically counted at start and end of each day; mismatches trace per-agent breakdown (`dispatched`, `delivered`, `returned undelivered`, `empties returned`) |
| Which roles may see the daily dashboard? | 6 | Admin only initially; limited access unresolved |
| How should pending and confirmed incoming orders be distinguished? | 6 | To be finalized |
| What happens if the internet fails during a transaction? | 7 | Hardware and architecture dependent. **Phase 7a update:** No offline queuing; if unconfirmed, screen says nothing was saved and staff use paper book until online |
| Is backend work done phase by phase, or in one pass after the screens are approved? | 0, 7 | TBD (added v1.1) |
| Can a web page talk to the scanner directly, or is a helper program needed? | 0 | Hardware validation required (added v1.1) |
| Which language should the interface use: English only, or English and Telugu? | 1, 7 | TBD (suggested in v1.1, not confirmed) |
| Will the official HP Gas logo and brand colours be supplied and permitted for use? | 0 | TBD (added v1.1). Until then DESIGN.md uses a text placeholder |

---

## Future Improvements (Not Yet Confirmed)

These were suggested earlier but are **not** confirmed requirements unless separately approved:

- Customer order-to-delivery status tracking
- Automatic alerts for low stock and overdue trips
- Offline transaction queuing and synchronization
- Monthly reports with PDF or Excel exports
- Advanced employee productivity analytics
- Additional driver and vehicle management features

---

## Suggested Project Structure

Illustrative only. The real structure depends on the stack and on whether the project is a single repo or separate frontend and backend apps. Folders do not all need to exist on day one.

```
hp-gas-management/
├── frontend/
│   ├── components/
│   ├── pages/
│   ├── layouts/
│   └── services/
├── backend/
│   ├── routes/
│   ├── controllers/
│   ├── models/
│   ├── middleware/
│   ├── services/
│   └── utils/
├── database/
│   ├── migrations/
│   └── seeds/
├── docs/
│   ├── requirements.md
│   ├── workflows.md
│   └── permissions.md
├── tests/
├── .env.example
├── .gitignore
└── README.md
```

### Prototype structure (added v1.1)

The structure above is still the long-term picture. For the front-end prototype that opens by double-click, use this layout and grow it phase by phase:

```
hp-gas-management/
├── index.html                  # page launcher, lists everything built so far
├── README.md
├── DESIGN.md
├── pages/                      # one HTML file per screen (names are in each phase's checkpoint)
├── assets/
│   ├── css/
│   │   ├── tokens.css          # colours, fonts, spacing from DESIGN.md
│   │   ├── base.css            # reset, typography, layout shell
│   │   └── components.css      # buttons, forms, ledger tables, badges, alerts
│   ├── js/
│   │   ├── api.js              # the only door to data (sample data now, real backend later)
│   │   ├── seed-data.js        # sample staff, stock and trips (plain .js, not .json)
│   │   ├── auth-sim.js         # sample accounts and the role switcher
│   │   ├── scanner-sim.js      # fingerprint simulator panel
│   │   └── ui.js               # shared helpers: navigation, toasts, dialogs, formatting
│   ├── fonts/
│   └── img/                    # logo placeholder and inline SVG icons
└── docs/
    ├── requirements.md
    ├── workflows.md
    └── permissions.md
```

---

## Project Status and Change Log

| Area | Status |
|---|---|
| Requirements collection | Recorded |
| Implementation roadmap (Phases 0 to 7) | Proposed |
| Technology and hardware selection | Not selected (v1.0). Update: Front-end prototype HTML/CSS/JS; **Backend & database selected: Node.js, Express and PostgreSQL**; hosting and fingerprint scanner still TBD |
| Build approach (website, viewable after every phase) | Decided in v1.1 |
| Visual design ([DESIGN.md](DESIGN.md)) | Drafted in v1.1 |
| Implementation | Not started (v1.0). Phases 0–6, trip requests, and Phase 7a hardening built (Node/Express/PostgreSQL, RBAC, attendance, append-only ledger, trips & corrections, daily dashboard/planning, security/CSRF, encrypted backups, 1-year perf check, staff guide; real scanner SDK, chosen host, and dealership pilot still pending) |

### Running the Application Locally (macOS)

#### 1. Install PostgreSQL on Mac (Homebrew)

1. Install PostgreSQL 16 (Homebrew is already installed on this Mac):
   ```bash
   brew install postgresql@16
   ```
2. Start PostgreSQL as a background service and add it to your PATH:
   ```bash
   brew services start postgresql@16
   echo 'export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"' >> ~/.zshrc
   source ~/.zshrc
   ```
3. Create the database:
   ```bash
   createdb hp_gas_ops
   ```
   *(If your local PostgreSQL user is your macOS username without a password, update `DATABASE_URL` in `.env` to `postgresql://<your-mac-username>@localhost:5432/hp_gas_ops`.)*

#### 2. Configure, Migrate, Seed, and Run

1. Copy `.env.example` to `.env` and set a strong `SESSION_SECRET`, your `DATABASE_URL`, and your desired initial admin credentials:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies (if not already installed):
   ```bash
   npm install
   ```
3. Run database migrations and create the first admin account:
   ```bash
   npm run migrate
   npm run seed
   ```
4. Start the server:
   ```bash
   npm start
   ```
5. Open `http://localhost:3000` in your browser and sign in with the `ADMIN_USERNAME` and `ADMIN_PASSWORD` from your `.env`.
6. Optional demo data (never created automatically):
   ```bash
   npm run seed:demo
   ```
   *(Adds sample staff accounts and sample Phase 3 stock ledger movements only if the ledger is empty.)*
7. Run automated tests:
   ```bash
   npm test
   ```
   *(To run tests directly against a separate test PostgreSQL database, pass `TEST_DATABASE_URL="postgresql://..." npm test`.)*

**Immediate objective:** finish collecting requirements and resolve the hardware and business-rule questions in Phase 0, then build phase by phase, with each phase delivering a working, testable part of the system.

**Next step (v1.1):** build the Phase 0 style guide page from [DESIGN.md](DESIGN.md) and approve the look. The workflow and hardware questions in Phase 0 can be worked on at the same time.

| Version | Date | Notes |
|---|---|---|
| 1.0 | October 2026 | Consolidated master notes: original features 1 to 6 plus the approved stock ledger and mobile-friendly godown interface. Seven-phase roadmap proposed |
| 1.1 | December 2026 | Website build approach added (HTML pages viewable after every phase), with prototype rules, a viewable checkpoint for every phase and rules for the coding assistant. DESIGN.md created (white base, blue and red accents). Prototype folder structure and new open questions added. No earlier requirement was removed |
| 1.1 (Phase 0) | December 2026 | Phase 0 front-end checkpoint (`index.html`, `pages/style-guide.html`, `assets/css/tokens.css`, `base.css`, `components.css`, offline `assets/fonts/*`) and starter Phase 0 documentation (`docs/requirements.md`, `docs/workflows.md`, `docs/permissions.md`, `docs/data-model.md`, `docs/hardware-validation.md`) created. Unresolved TBDs and backend/database/scanner choices kept open for owner confirmation |
| 1.1 (Phase 1) | December 2026 | Phase 1 application foundation prototype built: `assets/js/seed-data.js`, `api.js`, `auth-sim.js`, `ui.js`, and `pages/login.html`, `dashboard.html`, `staff.html`, `audit-log.html`. Real database, migrations, and server-side enforcement remain pending |
| 1.1 (Phase 1 Backend) | December 2026 | **Stack selected (original: not selected): Node.js, Express and PostgreSQL** (hosting and scanner still TBD). Built `backend/` (Express, `httpOnly` cookie sessions, bcryptjs password hashing, login rate-limiting, server-side RBAC on API and page routes), `database/migrations/001_initial_schema.sql` (users, sessions, append-only `audit_log` with UPDATE/DELETE triggers), `.env.example`, `backend/scripts/migrate.js`, `backend/scripts/seed.js`, dual-mode `assets/js/api.js` (hides sample login & role switcher on `http://localhost`), least-privilege updates in `docs/permissions.md` and Office staff dashboard view, and Phase 1 automated tests |
| 1.1 (Phase 0 Owner Decisions) | December 2026 | Recorded Phase 0 owner answers in `docs/workflows.md`, `docs/permissions.md`, and `README.md` (preserving original wording): paper attendance with variable hours and no late/overtime rules; admin enters forgotten check-outs as "entered by admin" (who, when, why); office staff enter manual attendance as "pending" on scanner failure for admin approval; start/end-of-day physical counts with per-agent discrepancy breakdown; godown manager manages stock and decides damaged/missing cylinders; Wi-Fi covers office with phones/PCs and PC+scanner kiosk option. Marked `godown manager` role and `office staff` manual attendance entry as proposed, pending owner confirmation |
| 1.1 (Phase 2) | December 2026 | Built Phase 2 Staff Profiles & Attendance (backend + frontend): `002_phase2_attendance.sql` (`godown_manager` role, `joined_date`, `fingerprint_templates`, `attendance_records`), `assets/js/scanner-sim.js` (`enroll`/`identify` adapter), `backend/src/routes/employees.js` & `attendance.js` (UTC storage, `Asia/Kolkata` display, 1-minute repeat-scan ignore, one check-in/out per day, admin forgotten check-out, office pending manual entry & admin approval/rejection, server-side RBAC, audit logging), `pages/staff-profile.html`, `finger-enrollment.html`, `attendance-kiosk.html`, `attendance.html`, updated `docs/permissions.md` & tests |
| 1.1 (Phase 2 Fix) | December 2026 | Enforced honest scanner availability via `SCANNER_MODE` (`none` default, `simulator` dev/demo-only blocked when `NODE_ENV=production`, `device` reserved/not implemented). Added `003_scanner_mode_tracking.sql` (`is_simulated` flag on templates and attendance), `backend/src/services/scannerAdapter.js`, `GET /api/scanner/status`, unavailable/manual-fallback UI + "Check scanner again" button on enrollment & kiosk pages, `backend/scripts/cleanup-simulator.js` dry-run/confirm cleanup script, updated `docs/hardware-validation.md`, and added `tests/scanner-mode.test.js` |
| 1.1 (Phase 3) | December 2026 | Built Phase 3 Cylinder Stock Ledger (backend + frontend): [docs/inventory-model.md](docs/inventory-model.md) (6 categories + 10 double-entry movements + worked examples), `004_phase3_stock_ledger.sql` (append-only `stock_ledger_entries` with `UPDATE`/`DELETE` triggers and `physical_stock_counts`), `backend/src/services/stockService.js` & `backend/src/routes/stock.js` (ledger-derived balances, negative balance rejection, `idempotencyKey` duplicate protection, per-agent discrepancy breakdown, server RBAC), `pages/stock.html`, `pages/stock-ledger.html`, `pages/stock-count.html`, explicit `npm run seed:demo` script, updated `docs/permissions.md`, and `tests/phase3.test.js` |
| `1.1 (Phase 4)` | December 2026 | Built Phase 4 Delivery Trips & Fingerprint Confirmation (backend + frontend): `005_phase4_trips.sql` & `006_trip_undelivered_reason.sql` (`trips` table with one-active-trip-per-agent constraint, idempotency keys, and optional `undelivered_reason`), `backend/src/services/tripService.js` & `backend/src/routes/trips.js` (atomic dispatch/return confirmation + ledger entries in one transaction, `delivered` & duration calculation, `SCANNER_MODE` enforcement, wrong-agent rejection, admin manual fallback, exception flagging), `pages/dispatch.html`, `pages/return.html`, `pages/trips.html`, `pages/trip-detail.html`, mobile bottom tabs, updated `docs/permissions.md` & `docs/workflows.md`, and `tests/phase4.test.js` (real scanner device integration still pending) |
| 1.1 (Phase 5) | December 2026 | Built Phase 5 Correction Requests & Audit History (backend + frontend): `007_phase5_corrections.sql` (`correction_requests` with 1-pending-per-record index, `trip_revisions`, `entry_kind`/`reverses_entry_id`/`correction_request_id` on `stock_ledger_entries`, `corrected_after_close` flag on `physical_stock_counts`, and DB triggers blocking direct confirmed trip edits), `backend/src/services/correctionService.js` & `backend/src/routes/corrections.js` (locked direct edit endpoints `403`, negative-balance guard, atomic reversing + replacement entries, admin-initiated corrections through same mechanism, closing count discrepancy recomputation), `pages/corrections.html`, extended `pages/audit-log.html` (per-record & overall timelines with date/person/type/record filters), `pages/trip-detail.html` (`Corrected` badge + revision history), `pages/stock-count.html` (`Corrected after close` badge + recomputed diff), admin dashboard pending count, read-only `office` access to trips/ledger, updated `docs/permissions.md` & `docs/workflows.md`, and `tests/phase5.test.js` (attendance corrections remain TBD) |
| `1.1 (Phase 6)` | December 2026 | Built Phase 6 Daily Dashboard, Agent Performance & Stock Planning (backend + frontend, admin-only): `008_phase6_planning.sql` (`pending_orders`, `incoming_stock` with `expected`/`confirmed`/`received`/`cancelled`, `planning_settings`), `backend/src/services/reportService.js` & `routes/reports.js` (IST day boundaries, separate opening/closing full & empty stock, dispatch-trap `Dispatched on trips` vs `Net taken`, reconciliation self-check against ledger, physical count comparison & post-close flags, per-agent table), `backend/src/services/planningService.js` & `routes/planning.js` (unconfirmed expected stock excluded from guaranteed supply, atomic incoming arrival -> ledger entry without double-counting, configurable safety buffer, shortfall alert), `pages/daily-report.html`, `pages/agent-performance.html`, `pages/planning.html`, updated `docs/permissions.md`, `backend/scripts/seed-demo.js`, `assets/js/api.js` & `seed-data.js`, and `tests/phase6.test.js` |
| `1.1 (Phase 7a)` | December 2026 | Completed Phase 7a hardening & readiness (hardware/host/pilot items kept open): responsive mobile/tablet CSS fixes (`overflow-x: clip`, `.field-row`, `.godown-mode` 56 px targets, `ledger-responsive` + `data-label` tables, server-mode redirect on `index.html`), security hardening (`backend/src/middleware/security.js` CSP/security headers + CSRF double-submit & origin check, timing-safe login errors, `TRUST_PROXY`, production guards blocking simulator/weak secrets/demo seed, AES-256-GCM biometric template encryption at rest via `backend/src/utils/cryptoBox.js`, restricted PostgreSQL app role via `backend/scripts/setup-app-db-user.js`), `GET /health`, client 15s network timeout & failure messages, encrypted `pg_dump` backup/restore (`backend/scripts/backup.js`, `restore.js`), 1-year scale performance indexes (`011_performance_indexes.sql`) + `dateIst.js` optimization (`< 60 ms` APIs on 1-year data via `backend/scripts/perf-check.js`), delivery agent trip requests UI (`pages/trips.html` Add a Trip -> `pages/dispatch.html` Accept/Edit/Decline), and docs (`docs/security-review.md`, `docs/backup-recovery.md`, `docs/deployment.md`, `docs/staff-guide.md`) |
| `1.1 (Phase 7b)` | December 2026 | Built Phase 7b VPS deployment kit & remote-access security (`012_vps_kiosks_and_2fa.sql`, no host provider chosen, `SCANNER_MODE=device` still reserved): step-by-step Ubuntu LTS VPS guide ([docs/deployment-vps.md](docs/deployment-vps.md)), systemd service + 23:30 IST backup timer + monitor timer, Caddy & nginx+Certbot reverse-proxy templates, release deploy/rollback scripts (`deploy/vps/deploy.sh` tests migrations on a DB clone first, `rollback.sh`), off-server backup sync & freshness/disk monitor (`backup-offsite.sh`, `health-monitor.sh`), Trusted Kiosk Device registration/revocation/enforcement (`kioskService.js`, `middleware/kiosk.js`, `routes/kiosks.js`), Admin TOTP two-step verification with 8 single-use recovery codes, 5-attempt lockout, and 30-min session idle timeout (`utils/totp.js`, `routes/auth.js`, `sessionService.js`), UI wiring (`login.html`, `staff.html`, `staff-profile.html`), updated `docs/security-review.md` & `docs/permissions.md`, and `tests/phase7b-vps-kit.test.js` |
| `1.1 (Optimisation)` | December 2026 | Optimised speed, database query budgets, and payload weights across the stack on branch `optimisation` without altering business logic or security invariants: Vercel region matched to Tokyo (`hnd1` -> Supabase `ap-northeast-1`) + `allowExitOnIdle`, skipped redundant session switch queries (`hpg_ps` cookie), built-in zero-dep gzip compression + `ETag`/immutable caching (`compression.js`, `app.js`), composite/covering DB indexes (`015_optimisation_indexes.sql`), SQL aggregation for stock balances/rollover/reports/dashboard (`11 -> 3` queries on `/api/dashboard`, `8 -> 5` on `/api/reports/daily`, `6 -> 3` on `/api/reports/agent-performance`, `8 -> 5` on `/api/planning` and `/api/stock/counts`, all 32 routes `<= 5` queries), bounded pagination + SQL filtering cutting multi-MB endpoints by `94–99%` (`8.51 MB -> 93 KB` raw / `3.6 KB` gzip), indexed PNG logo compression (`201 KB -> 45.5 KB`), CSS minification, font preloads, HTTP-mode `seed-data.js` removal (`file://` preserved), [docs/optimisation-report.md](docs/optimisation-report.md), and `tests/optimisation.test.js` |

- **Other project docs:** [Inventory Model](docs/inventory-model.md) · [Permissions Matrix](docs/permissions.md) · [Workflows](docs/workflows.md) · [Security Review](docs/security-review.md) · [Backup & Recovery](docs/backup-recovery.md) · [Deployment](docs/deployment.md) · [VPS Deployment](docs/deployment-vps.md) · [Optimisation Report](docs/optimisation-report.md) · [Staff Guide](docs/staff-guide.md)

> Future additions should be appended without deleting earlier requirements. When a decision changes, document both the original idea and the new decision.
