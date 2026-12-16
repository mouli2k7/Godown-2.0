# Operational Workflows

> **Source:** Consolidated from [README.md](../README.md) (Phases 0–6) and Phase 0 owner answers.  
> **Rule:** Original TBD wording is preserved beside each new decision; unconfirmed items remain marked **TBD** or **Proposed (pending owner confirmation)**.

---

## 1. Attendance Workflow (Phase 2)

- **Current manual process:** *Original: TBD (needs observation of existing register process).* **Owner update:** Attendance is currently kept in a paper book. Working hours are not fixed; they vary with bookings and the day. **Do not add late or overtime rules** — record actual check-in and check-out times only.
- **Kiosk environment:** *Original kiosk device: TBD.* **Owner update:** Wi-Fi covers the office, staff use both phones and PCs, and a **PC with the fingerprint scanner** is an option for the entrance kiosk.
- **Enrollment:** Register 3 fingers per employee (thumb, index, middle); any one registered finger identifies the employee.
- **Forgotten check-out rule:** *Original: TBD.* **Owner update:** The **admin** enters the missing check-out manually. The system records who entered it, when, and why, and labels the record **"entered by admin"**.
- **Scanner failure rule (attendance):** *Original: TBD.* **Owner update:** When the scanner fails, **office staff** enter the attendance manually *(proposed permission pending owner confirmation; entry feature built in Phase 2)*. The entry stays **"pending"** until the **admin approves** it.

```mermaid
flowchart TD
    A["Employee arrives at entrance (PC/kiosk with scanner)"] --> B["Scan registered finger (1 of 3)"]
    B --> C{"Scanner succeeds?"}
    C -- "Scanner failure" --> D["Office staff enters attendance manually (status: pending)"]
    D --> E["Admin approves or reviews entry"]
    C -- "Matched" --> F{"Open check-in exists today?"}
    F -- "No" --> G{"Repeated scan?"}
    G -- "Yes" --> H["Ignore duplicate scan; show existing check-in"]
    G -- "No" --> I["Record actual check-in timestamp (no late rules)"]
    F -- "Yes (active shift)" --> J["Record actual check-out timestamp (no overtime rules)"]
    J --> K["Calculate working duration = Check-out - Check-in"]
    F -- "Forgot to check out" --> L["Admin enters check-out manually (who, when, why; 'entered by admin')"]
```

---

## 2. Filling Plant Receipt and Refilling Workflow (Phase 3)

- **Current plant arrival process:** **TBD** *(needs documentation of how plant receipts and challans are currently checked)*.
- **Core rule:** Full and empty cylinders are separate categories; refilling is recorded as distinct ledger movements rather than overwriting totals.

```mermaid
flowchart LR
    A["Empty cylinders at godown"] --> B["Ledger: Empty sent to filling plant"]
    B --> C["Filling plant refills cylinders"]
    C --> D["Ledger: Cylinders returned from refilling (categorized: Full / Damaged / etc.)"]
    E["New full cylinders received from plant"] --> F["Ledger: Full receipt from filling plant"]
```

---

## 3. Godown Dispatch and Return Workflow (Phase 4)

- **Current manual dispatch/return recording:** **TBD**.
- **Who may create entries:** *Original: TBD.* **Phase 4 default (pending owner confirmation):** `admin`, `godown_manager`, and `godown` staff (delivery agent fingerprint still required on every confirmation).
- **Multiple trips per agent per day:** *Original: TBD.* **Owner decision:** An agent returns from a trip before starting the next one. One open trip per agent at a time, many trips a day, one after another. Full cylinders returned undelivered go back into godown full stock and can be dispatched again, to any agent, on a later trip.
- **Failed fingerprint scan during dispatch/return:** Displays `"Not confirmed. Nothing was saved."` and leaves stock unchanged. **Phase 4 default (pending owner confirmation):** `admin` may confirm manually with a written reason (logged to `audit_log`).
- **Customer orders / order assignment:** **TBD** (not implemented in Phase 4).

### 3A. Dispatch Flow

```mermaid
flowchart TD
    A["Select delivery agent (Agent picker)"] --> B["Enter full cylinders out (Quantity stepper)"]
    B --> C["Review screen: agent, movement type, full count, time"]
    C --> D["Delivery agent scans registered finger"]
    D --> E{"Fingerprint verified?"}
    E -- "Failed scan / lost connection" --> F["Show 'Not confirmed. Nothing was saved.'"]
    E -- "Verified" --> G["Save confirmed Dispatch + create Trip ID"]
    G --> H["Post ledger entry: Full dispatched (-)"]
    H --> I["Show 'Confirmed' stamp"]
```

### 3B. Return Flow

```mermaid
flowchart TD
    A["Pick open Trip ID"] --> B["Enter Empty cylinders returned"]
    B --> C["Enter Full cylinders returned undelivered"]
    C --> D["Compute Delivered = Full Dispatched - Full Returned"]
    D --> E["Review screen: trip, full back, delivered, empties back"]
    E --> F["Delivery agent scans registered finger"]
    F --> G{"Fingerprint verified?"}
    G -- "Failed scan / lost connection" --> H["Show 'Not confirmed. Nothing was saved.'"]
    G -- "Verified" --> I["Save confirmed Return + Trip duration"]
    I --> J["Post ledger entries: Full returned (+) and Empty returned (+)"]
    J --> K{"Quantities match or discrepancy?"}
    K -- "Matched" --> L["Trip status: Confirmed"]
    K -- "Mismatch" --> M["Trip status: Discrepancy (flagged, never hidden)"]
```

### 3C. Delivery Agent Self-Service Trip Requests

- **1st trip of the day:** Delivery staff enter only how many full cylinders they took out (`POST /api/trip-requests`), creating a `pending` request with no stock change.
- **2nd+ trip of the day (turnaround):** When returning for the next trip, delivery staff enter empty cylinders brought back, full cylinders brought back undelivered (when closing an open trip), and full cylinders taking next.
- **Review:** Sent to both `godown_manager` and `admin`. Either role can approve, edit quantities before approving (keeping original requested figures alongside approved values), or decline (`409` if already reviewed by the other). On approval, any open trip return and the new dispatch are posted atomically to `trips` and `stock_ledger_entries`.

---

## 4. Physical Stock Count and Discrepancy Workflow (Phase 3)

- **Opening/closing verification rules:** *Original: TBD.* **Owner update:** Stock is **physically counted at the start and end of each day**.
- **Damaged/missing cylinder authority:** *Original: TBD.* **Owner update:** The **godown manager** manages stock and decides which cylinders are damaged or missing *(proposed `godown manager` role pending owner confirmation)*.
- **Discrepancy tracing requirement:** When the physical count does not match the system balance, staff trace each delivery agent's cylinders taken and brought back and recalculate. The **discrepancy screen must display a per-agent breakdown** (`dispatched`, `delivered`, `returned undelivered`, `empties returned`).

```mermaid
flowchart TD
    A["Start & end of day: physical count (Full, Empty, Damaged)"] --> B["Compare against ledger-derived system balance"]
    B --> C{"Difference = 0?"}
    C -- "Yes" --> D["Record verified stock count"]
    C -- "No" --> E["Flag discrepancy + show per-agent breakdown (dispatched, delivered, returned undelivered, empties returned)"]
    E --> F["Trace each agent's trips and recalculate"]
    F --> G["Godown manager classifies damaged/missing; authorized adjustment recorded"]
    G --> H["Original ledger history preserved intact"]
```

---

## 5. Correction Request and Approval Workflow (Phase 5)

- **Scope:** Confirmed delivery trips (`trips`) and confirmed standalone ledger entries (`stock_ledger_entries`). Attendance corrections remain **TBD** (attendance continues using its Phase 2 manual-entry and admin approval workflow).
- **Direct edits locked:** No role (including `admin`) can edit or delete confirmed records directly; admin-initiated corrections go through `correction_requests` as submitted and approved by admin.
- **Ledger reversal + closing-count impact:** Approved corrections post a reversing ledger entry (`reversal`) and a replacement ledger entry (`replacement`) in one transaction, record `trip_revisions`, block if any category balance would become negative, and flag closing counts on the affected IST date as `corrected after close` without altering the stored count numbers.

```mermaid
flowchart TD
    A["Requester picks confirmed record (direct edit blocked for all roles)"] --> B["Submit correction request: proposed value + reason (max 1 pending per record)"]
    B --> C["Original record & stock balances remain UNCHANGED (Pending)"]
    C --> D["Admin reviews Original vs Requested side by side"]
    D --> E{"Admin decision"}
    E -- "Approve" --> F{"Any balance negative?"}
    F -- "Yes" --> X["Block & explain why; stay pending"]
    F -- "No" --> G["Write reversal + replacement ledger entries + trip_revisions + flag closing count if closed"]
    G --> H["Log audit entry: who, when, original, new, Approved"]
    E -- "Reject" --> I["Keep original record & stock unchanged"]
    I --> J["Log audit entry: who, when, original, proposed, Rejected"]
```

---

## 6. Daily Overview and Next-Day Stock Planning Workflow (Phase 6)

- **Daily boundaries & dispatch trap:** Days run in `Asia/Kolkata` (`IST`). Because returned-undelivered full cylinders can be dispatched again on a later trip, the daily report and agent performance views show both **Dispatched on trips** (total loaded out) and **Net taken** (`dispatched - returned undelivered`), and self-check closing full/empty balances against the stock ledger.
- **Orders & incoming stock:** Pending orders track full cylinder quantities only (no customer-level or agent order assignment). Plant incoming entries start as `expected` (not counted) or `confirmed` (counted in guaranteed supply). When a plant receipt (`plant_full_receipt` or `plant_refill_return`) is recorded on `stock-ledger.html`, the godown manager or admin can link the matching open `incoming_stock` entry (or choose "No matching entry"); linking marks `incoming_stock` as `received` with the actual quantity in the **same** database transaction, preserves the original expected quantity so short/over variances display on `planning.html`, blocks re-linking received/cancelled entries (`409`), and warns on `planning.html` if today's ledger has unlinked plant receipts while open incoming entries of that type exist.

```mermaid
flowchart LR
    A["Available Full Stock (ledger)"] --> D["Projected Available = Available + Confirmed Incoming"]
    B["Confirmed Incoming from Plant"] --> D
    C["Unconfirmed Expected Incoming"] -. "Shown separately; NOT counted as guaranteed" .-> D
    E["Pending Customer Orders (Demand)"] --> F{"Projected Available >= Demand?"}
    D --> F
    F -- "Yes" --> G["Ready for next day (Surplus / Buffer shown)"]
    F -- "No" --> H["Flag Shortfall = Demand - Projected Available"]
```

---

## 7. Delivery Agent Trip Requests (`trips.html` -> `dispatch.html`)

- **First trip of the day:** On `pages/trips.html`, a delivery agent clicks **Add a Trip** and enters only one field: **Cylinders that I have taken**, then clicks **Submit**.
- **2nd+ turnaround trips:** When the agent has an open trip, **Add a Trip** asks for **Empty cylinders I brought back**, **Full cylinders I brought back**, and **Cylinders that I have taken**, then submits the request.
- **Review in Dispatch:** Submitted requests appear at the top of `pages/dispatch.html` for the **godown manager** and **admin**, where either role can **Accept**, **Edit** quantities, or **Decline** before any stock ledger entries or trips are created or closed.
