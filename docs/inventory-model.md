# Cylinder Stock Inventory Model (Phase 3)

> **Status:** Approved and implemented in **Phase 3** ([004_phase3_stock_ledger.sql](../database/migrations/004_phase3_stock_ledger.sql), [stockService.js](../backend/src/services/stockService.js)).  
> **Sources:** [README.md](../README.md) (Phase 3 & Core Principles), [DESIGN.md](../DESIGN.md) (Stock screens & cylinder states), [docs/workflows.md](workflows.md) (Phase 0 owner answers), and [docs/data-model.md](data-model.md).  
> **Core Principle 2:** Stock balances are always calculated from the append-only movement ledger, never stored as editable totals or overwritten directly.

---

## 1. Stock Categories (Buckets)

Every physical cylinder in the dealership's custody or active accountability sits in **one and only one** of six mutually exclusive categories at any moment. A cylinder cannot exist in two categories at once.

### A. On-Site Godown Categories (Displayed & Physically Counted)

These four categories represent the stock tracked at the godown and shown separately on `stock.html`:

| Category ID | Display Name | Meaning | Physically Counted at Godown? |
|---|---|---|---|
| `full` | **Full cylinders** | Sealed, filled cylinders at the godown ready for dispatch to delivery agents. | Yes |
| `empty` | **Empty cylinders** | Empty shells at the godown awaiting dispatch to the HPCL filling plant for refilling. | Yes |
| `damaged` | **Damaged cylinders** | Defective, leaking, or dented cylinders isolated at the godown by the godown manager or admin; excluded from normal dispatch. | Yes |
| `missing_disputed` | **Missing or disputed** | Cylinders unaccounted for (e.g., count shortfall or unreturned agent empty) and flagged for investigation until resolved. | No *(discrepancy bucket)* |

### B. In-Transit / External Accountability Categories

Two additional tracking categories ensure that refilling and delivery trips conserve total cylinders without double-counting or prematurely dropping accountability:

| Category ID | Display Name | Meaning | Why It Is Needed |
|---|---|---|---|
| `at_filling_plant` | **At filling plant** | Empty (or defective) cylinders sent out from the godown to the HPCL filling plant that have not yet returned from refilling. | Keeps `empty` stock accurate while preventing a refilled return from being miscounted as a brand-new cylinder. |
| `with_agents` | **Out with delivery agents** | Full cylinders dispatched to delivery agents on active trips that have not yet been accounted for via undelivered full return, empty return, or dispute. | Tracks cylinders currently on delivery vehicles so godown `full` stock drops immediately on dispatch while trip accountability stays intact until return. |

> **Conservation invariant:** Across internal transfers (dispatches, returns, refills, damage/dispute classification), the sum across all six categories remains constant:
>
> `Total Tracked Cylinders = full + empty + damaged + missing_disputed + at_filling_plant + with_agents`
>
> Total tracked cylinders only increases on `opening_stock` (go-live), `plant_full_receipt` (net-new cylinder allocation from the plant), or an admin-approved surplus `approved_adjustment`. It only decreases on an admin-approved write-off/removal `approved_adjustment` (for example, permanent loss write-off or new connection sold without empty return).

---

## 2. Ledger Movement Types & Double-Entry Rules

Every ledger entry records **which category goes down (`from_category`)** and **which category goes up (`to_category`)** by a strictly positive integer `quantity > 0`.

- No movement is allowed if it would make `from_category` negative (`balance(from_category) - quantity < 0` -> rejected).
- A **refill is a two-step movement** (`empty -> at_filling_plant -> full`), never the creation of a new physical cylinder.

| Movement Type | Label | Goes Down (`-qty`) | Goes Up (`+qty`) | `related_employee` | `related_trip` | Allowed Roles | Notes |
|---|---|---|---|---|---|---|---|
| `opening_stock` | **Opening stock (Go-live)** | *(None — initial baseline)* | `full`, `empty`, `damaged`, `missing_disputed`, `at_filling_plant`, or `with_agents` | Optional | Null | `admin` only | One-time initial stock entry per category at go-live; establishes starting ledger balances. |
| `plant_full_receipt` | **New full receipt from plant** | *(None — new plant allocation)* | `full` | Optional (driver) | Null | `admin`, `godown_manager` | Net-new full cylinders added to dealership float (not a refill of existing empties). |
| `plant_empty_out` | **Sent to filling plant** | `empty` *(or `damaged` when returning defective shells)* | `at_filling_plant` | Optional (driver) | Null | `admin`, `godown_manager` | Empties (or isolated damaged shells) loaded onto truck for the HPCL filling plant. |
| `plant_refill_return` | **Returned from refilling** | `at_filling_plant` | `full` *(normal)*, `damaged` *(defective)*, or `empty` *(unfilled)* | Optional (driver) | Null | `admin`, `godown_manager` | Categorizes cylinders coming back from the filling plant; prevents double-counting refills as new stock. |
| `dispatch_out` | **Dispatched to delivery agent** | `full` | `with_agents` | **Required** (delivery agent) | Populated in Phase 4 | `admin`, `godown_manager` *(Phase 4 adds fingerprint-confirmed flow)* | Full cylinders leave the godown floor and enter the agent's trip accountability. |
| `return_full_undelivered` | **Full returned undelivered** | `with_agents` | `full` | **Required** (delivery agent) | Populated in Phase 4 | `admin`, `godown_manager` | Unsold full cylinders brought back to the godown floor at the end of a trip. |
| `return_empty` | **Empty returned by agent** | `with_agents` | `empty` | **Required** (delivery agent) | Populated in Phase 4 | `admin`, `godown_manager` | Empty cylinders collected from customers and brought back to the godown floor. |
| `damaged_marked` | **Classified as damaged** | `full`, `empty`, `with_agents`, or `at_filling_plant` | `damaged` | Optional | Optional | `admin`, `godown_manager` | Isolates a defective/leaking/dented cylinder into `damaged` without losing its count. |
| `missing_disputed` | **Classified as missing / disputed** | `full`, `empty`, `with_agents`, `at_filling_plant`, or `damaged` | `missing_disputed` | Optional *(recommended if agent-linked)* | Optional | `admin`, `godown_manager` | Moves an unaccounted cylinder into `missing_disputed` for investigation instead of erasing it. |
| `approved_adjustment` | **Approved adjustment** | Selected category *(or None for surplus gain)* | Selected category *(or None for permanent write-off)* | Optional | Optional | **`admin` only** | Requires written reason and links to physical count / audit history. Never alters prior entries. |

### Notes on Derived Delivery Metrics

For any trip or daily per-agent breakdown (used on the discrepancy screen and in Phase 4/6):

- **`dispatched`** = sum of `quantity` for `dispatch_out` entries for that agent/day.
- **`returned_undelivered`** = sum of `quantity` for `return_full_undelivered` entries for that agent/day.
- **`delivered`** = `dispatched - returned_undelivered` *(derived, never stored)*.
- **`empties_returned`** = sum of `quantity` for `return_empty` entries for that agent/day.
- **`agent_open_difference`** = `delivered - empties_returned` *(positive means the agent has not yet returned all empties or resolved a missing/new-connection difference)*.

---

## 3. Ledger Entry Fields (from README)

Every row in the append-only `stock_ledger_entries` table stores:

| Field | Column / Purpose |
|---|---|
| **Transaction ID** | Unique human-readable ID (`L-0001`, `L-0002`, ...) generated sequentially. |
| **Movement type** | One of the 10 movement types defined in Section 2. |
| **Cylinder status** | Primary godown/discrepancy status affected (`full`, `empty`, `damaged`, `missing_disputed`, or transit `at_filling_plant` / `with_agents` for filtering), alongside explicit `from_category` and `to_category`. |
| **Quantity** | Positive integer (`> 0`). |
| **Date and time** | `occurred_at` stored in UTC (`TIMESTAMPTZ`), displayed in `Asia/Kolkata` (`IST`). |
| **Related employee** | Nullable FK to `users(id)` (required for `dispatch_out`, `return_full_undelivered`, `return_empty`). |
| **Related trip** | Nullable `related_trip_id` text/reference (populated in Phase 4 when delivery trips are built). |
| **Confirmation status** | `confirmed` (default for authorized Phase 3 entries), `pending`, or `not_confirmed` (only `confirmed` entries affect derived balances). |
| **Recorded by** | FK to `users(id)` who created the entry. |
| **Audit reference** | `audit_ref` linking to the `audit_log` entry (and `count_id` when resolving a physical count discrepancy). |
| **Duplicate protection** | Optional unique `idempotency_key` so double-clicks or network retries return the existing entry instead of inserting a duplicate. |

Database-level triggers (`BEFORE UPDATE` and `BEFORE DELETE`) enforce that rows in `stock_ledger_entries` can **never** be modified or deleted. Mistakes are corrected only by appending reversing/adjusting entries (Phase 5 / `approved_adjustment`).

---

## 4. Worked Examples

### Example 1: Plant Delivery with Empties Exchanged

**Starting balances:** `full = 40`, `empty = 60`, `damaged = 2`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102)*.

An HPCL filling plant truck arrives at the godown carrying **50 refilled full cylinders** and takes **50 empty cylinders** in exchange at the gate. (No prior `plant_empty_out` was recorded for this truckload.)

1. **Movement 1 (`plant_empty_out`, qty `50`):**
   - `empty` goes down by `50`: `60 - 50 = 10`
   - `at_filling_plant` goes up by `50`: `0 + 50 = 50`
2. **Movement 2 (`plant_refill_return`, qty `50` -> `full`):**
   - `at_filling_plant` goes down by `50`: `50 - 50 = 0`
   - `full` goes up by `50`: `40 + 50 = 90`

**Resulting balances:** `full = 90`, `empty = 10`, `damaged = 2`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102 — conserved, no cylinder counted twice)*.

*(Variation: If 2 of the 50 cylinders returned from refilling had damaged valves, Movement 2 is recorded as `plant_refill_return` qty `48 -> full` and `plant_refill_return` qty `2 -> damaged`, giving `full = 88`, `damaged = 4`, `at_filling_plant = 0`, Total = 102. If the plant also supplied 10 brand-new cylinders beyond the 50 exchanged, a separate `plant_full_receipt` of `10` raises `full` by `10` and Total to `112`.)*

---

### Example 2: Delivery Agent's Trip (6 Out, 2 Back Undelivered, 4 Delivered, 4 Empties Back)

**Starting balances:** `full = 90`, `empty = 10`, `damaged = 2`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102)*.

1. **Dispatch (`dispatch_out`, qty `6`, employee = Agent A):**
   - `full` goes down by `6`: `90 - 6 = 84`
   - `with_agents` goes up by `6`: `0 + 6 = 6`
   - *Total = `84 + 10 + 2 + 0 + 0 + 6 = 102`.*
2. **Undelivered Return (`return_full_undelivered`, qty `2`, employee = Agent A):**
   - `with_agents` goes down by `2`: `6 - 2 = 4`
   - `full` goes up by `2`: `84 + 2 = 86`
   - *Derived Delivered for Agent A = `6 - 2 = 4`.*
3. **Empties Return (`return_empty`, qty `4`, employee = Agent A):**
   - `with_agents` goes down by `4`: `4 - 4 = 0`
   - `empty` goes up by `4`: `10 + 4 = 14`

**Resulting balances:** `full = 86`, `empty = 14`, `damaged = 2`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102)*.

*(What if Agent A delivered 4 cylinders but only returned **3 empties**? `return_empty` of `3` sets `empty = 13` and leaves `with_agents = 1`. The discrepancy view shows `dispatched = 6, returned_undelivered = 2, delivered = 4, empties_returned = 3, open_difference = 1`. The godown manager investigates and either records the late empty return or classifies `1` from `with_agents` into `missing_disputed`.)*

---

### Example 3: Damaged Cylinder

**Starting balances:** `full = 86`, `empty = 14`, `damaged = 2`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102)*.

1. During godown inspection, the godown manager finds **1 full cylinder** with a leaking valve and **1 empty cylinder** with a dented collar.
2. **Entry 1 (`damaged_marked`, qty `1`, `from_category = full`, `to_category = damaged`, reason = `"Leaking valve spotted at godown"`):**
   - `full` goes down by `1`: `86 - 1 = 85`
   - `damaged` goes up by `1`: `2 + 1 = 3`
3. **Entry 2 (`damaged_marked`, qty `1`, `from_category = empty`, `to_category = damaged`, reason = `"Dented collar on returned shell"`):**
   - `empty` goes down by `1`: `14 - 1 = 13`
   - `damaged` goes up by `1`: `3 + 1 = 4`

**Resulting balances:** `full = 85`, `empty = 13`, `damaged = 4`, `missing_disputed = 0`, `at_filling_plant = 0`, `with_agents = 0` *(Total = 102 — conserved)*.

Later, when those 4 damaged cylinders are sent back to the filling plant on a plant truck:
- **`plant_empty_out` (`from_category = damaged`, `to_category = at_filling_plant`, qty `4`)**: `damaged` `4 -> 0`, `at_filling_plant` `0 -> 4`.
- When 4 replacement full cylinders come back: **`plant_refill_return` (`from_category = at_filling_plant`, `to_category = full`, qty `4`)**.

---

## 5. Go-Live Opening Stock & Daily Opening/Closing Counts

### Go-Live Opening Stock (One-Time Initialization)

1. Before normal operations begin on go-live day, the **godown manager** and **admin** physically count all cylinders on site (plus any confirmed cylinders already at the filling plant).
2. Only the **admin** records one `opening_stock` ledger entry per non-zero category (`full`, `empty`, `damaged`, and if applicable `at_filling_plant`) with an audit note (e.g., `"Go-live physical opening stock count"`).
3. Never create fake or default opening stock automatically in migrations or startup scripts; test/demo data lives only in an explicit manual script (`npm run seed:demo`).
4. Once operations begin, `opening_stock` is part of the permanent ledger and is never edited or overwritten.

### Daily Opening and Closing Physical Counts

Every day has two physical count checkpoints taken by the **godown manager** (or **admin**):

1. **Opening Count (Start of Day):**
   - Taken before the day's first dispatches or plant receipts.
   - Compares physical `full`, `empty`, and `damaged` counts on the godown floor against the **live system balance** (which equals the previous day's closing system balance).
   - If all three match (`difference = 0` for each), the count is recorded as `matched`.
   - If any category differs (`physical - system != 0`), the count is recorded as `discrepancy_flagged`.

2. **Closing Count (End of Day):**
   - Taken at the end of the day after all agent returns and plant receipts are posted.
   - Compares physical `full`, `empty`, and `damaged` counts against the **current system balance** (Opening System Balance + Day's Confirmed Inflows - Day's Confirmed Outflows).
   - Displays the **per-agent breakdown for that day** (`dispatched`, `returned undelivered`, `delivered`, `empties returned`, `open difference`) directly from the ledger so the godown manager and owner can trace where a cylinder was missed.

3. **No Silent Overwrites:**
   - Recording a physical count **never** alters the ledger or forces the system balance to equal the physical count.
   - If a discrepancy is explained by a missed entry (e.g., an agent's return not yet entered, or a damaged cylinder not yet marked), recording that missing movement brings the system balance into line naturally.
   - If a true shortfall or surplus remains after investigation, **only the admin** can record an `approved_adjustment` ledger entry (referencing the flagged `count_id` and reason), which appends to the ledger and marks the count `resolved`.

---

## 6. Permissions for Phase 3 (Defaults to Confirm with Owner)

Consistent with [docs/permissions.md](permissions.md) and the Phase 0 owner answers:

| Action | Admin | Godown Manager *(Proposed)* | Godown Staff | Office / Delivery / Driver | Unauthenticated |
|---|---|---|---|---|---|
| View `stock.html`, `stock-ledger.html`, `stock-count.html` | Yes | Yes | Yes (view-only) | `403` | `401` |
| Add normal stock movements (`plant_full_receipt`, `plant_empty_out`, `plant_refill_return`, `dispatch_out`, `return_full_undelivered`, `return_empty`) | Yes | Yes | `403` *(view-only in Phase 3; Phase 4 dispatch/return TBD)* | `403` | `401` |
| Classify `damaged_marked` or `missing_disputed` | Yes | Yes | `403` | `403` | `401` |
| Record daily opening/closing physical counts | Yes | Yes | `403` | `403` | `401` |
| Record go-live `opening_stock` | **Yes only** | `403` | `403` | `403` | `401` |
| Record / approve `approved_adjustment` for discrepancies | **Yes only** | `403` *(can flag discrepancy; admin approves adjustment)* | `403` | `403` | `401` |

> **Items flagged for owner confirmation before / during Phase 3 review:**
> 1. Confirm the `godown_manager` role in the staff permission matrix.
> 2. Confirm that `godown` (godown staff) should be view-only on stock movements in Phase 3 while `godown_manager` and `admin` add movements, classify damaged/missing cylinders, and take counts (Phase 4 will separately decide who confirms agent dispatches/returns with fingerprints).
> 3. Confirm whether `opening_stock` and `approved_adjustment` remain strictly `admin`-only.
