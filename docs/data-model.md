# Initial Data Model (Conceptual + Prototype Schema)

> **Source:** Derived strictly from the fields and entities described in [README.md](../README.md) (Phases 1–6).  
> **Database status:** Not selected yet (**TBD**). In Phases 1–6, this model lives in `assets/js/seed-data.js` (`window.HPG_SEED`) and browser `localStorage` under `hpg_*` keys, accessed exclusively through `assets/js/api.js`.

---

## 1. Entity Relationship Overview

```mermaid
erDiagram
    EMPLOYEE ||--o{ FINGERPRINT_TEMPLATE : "enrolls up to 3"
    EMPLOYEE ||--o{ ATTENDANCE_RECORD : "checks in/out"
    EMPLOYEE ||--o{ TRIP : "delivers"
    TRIP ||--o{ STOCK_LEDGER_ENTRY : "generates"
    EMPLOYEE ||--o{ STOCK_LEDGER_ENTRY : "records or relates"
    STOCK_LEDGER_ENTRY ||--o{ CORRECTION_REQUEST : "may be disputed"
    TRIP ||--o{ CORRECTION_REQUEST : "may be disputed"
    EMPLOYEE ||--o{ CORRECTION_REQUEST : "requests / reviews"
    EMPLOYEE ||--o{ AUDIT_LOG : "actor"
```

---

## 2. Core Entities

### `Employee`
- `id`: unique employee identifier
- `name`: full name
- `role`: `admin` | `office` | `delivery` | `driver` | `godown`
- `active`: boolean (deactivated employees retain historical records)
- `phone` *(optional)*
- `createdAt`, `updatedAt`

### `FingerprintTemplate`
- `id`: template identifier
- `employeeId`: reference to `Employee`
- `fingerPosition`: `thumb` | `index` | `middle` (up to 3 per employee)
- `templateRef`: protected template token/reference (**never** raw fingerprint image in production; simulated in prototype)
- `enrolledAt`, `enrolledBy`

### `AttendanceRecord`
- `id`: record identifier
- `employeeId`: reference to `Employee`
- `attendanceDate`: `YYYY-MM-DD` (in dealership timezone, proposed `Asia/Kolkata`)
- `checkInAt`: timestamp
- `checkOutAt`: timestamp (nullable if incomplete)
- `durationMinutes`: derived (`checkOutAt - checkInAt`)
- `verificationResult`: `matched` | `failed` | `simulated`
- `status`: `present` | `incomplete` | *(other approved statuses TBD)*

### `StockLedgerEntry` (Core Principle 2: Balances are derived from this table)
- `transactionId`: unique movement identifier (e.g., `L-0001`)
- `movementType`:
  - `plant_full_receipt` (Full received from filling plant)
  - `dispatch_out` (Full dispatched to delivery agent)
  - `return_full_undelivered` (Full returned undelivered)
  - `return_empty` (Empty returned by delivery agent)
  - `plant_empty_out` (Empty sent to filling plant for refilling)
  - `plant_refill_return` (Returned from refilling, categorized by status)
  - `damaged_marked` (Damaged cylinders)
  - `missing_disputed` (Missing or disputed cylinders)
  - `approved_adjustment` (Authorized adjustment after count/correction)
- `cylinderStatus`: `full` | `empty` | `damaged` | `missing_disputed`
- `quantity`: integer (signed or directional by movement type)
- `occurredAt`: timestamp
- `relatedEmployeeId`: employee associated with movement (nullable)
- `relatedTripId`: trip reference (nullable)
- `confirmationStatus`: `pending` | `confirmed` | `not_confirmed`
- `recordedBy`: user ID who entered the record
- `auditRef`: link to confirmation or correction history

### `PhysicalStockCount`
- `id`: count identifier
- `countedAt`: timestamp
- `countedBy`: user ID
- `systemFull`, `systemEmpty`, `systemDamaged`: derived from ledger at count time
- `physicalFull`, `physicalEmpty`, `physicalDamaged`: entered counts
- `discrepancyFull`, `discrepancyEmpty`, `discrepancyDamaged`: `physical - system`
- `status`: `matched` | `discrepancy_flagged` | `resolved`

### `Trip`
- `tripId`: unique trip identifier (e.g., `T-0412`)
- `deliveryAgentId`: reference to `Employee`
- `dispatchAt`: departure timestamp
- `fullDispatched`: integer
- `associatedOrders`: optional order references (**TBD**)
- `dispatchConfirmed`: boolean + biometric confirmation metadata
- `dispatchRecordedBy`: user ID
- `returnAt`: return timestamp (nullable while open)
- `emptyReturned`: integer (nullable while open)
- `fullReturnedUndelivered`: integer (nullable while open)
- `deliveredCount`: derived (`fullDispatched - fullReturnedUndelivered`)
- `tripDurationMinutes`: derived (`returnAt - dispatchAt`)
- `returnConfirmed`: boolean + biometric confirmation metadata
- `returnRecordedBy`: user ID
- `status`: `open` | `confirmed` | `discrepancy`

### `CorrectionRequest`
- `id`: request identifier
- `targetType`: `trip` | `stock_ledger` | `attendance`
- `targetId`: ID of confirmed record (never modified directly while pending)
- `field`: field name to correct
- `originalValue`: preserved original value
- `proposedValue`: requested corrected value
- `reason`: text explanation
- `requestedBy`, `requestedAt`
- `status`: `pending` | `approved` | `rejected`
- `reviewedBy`, `reviewedAt`, `reviewNote`

### `PendingOrder` & `IncomingStock` (Phase 6 Planning)
- `PendingOrder`: `id`, `orderDate`, `cylindersRequired`, `assignedAgentId` *(optional / TBD)*, `status`
- `IncomingStock`: `id`, `expectedDate`, `fullQuantity`, `confirmationStatus` (`confirmed` | `unconfirmed_expected`), `sourceNote`

### `AuditLogEntry`
- `id`: entry identifier
- `timestamp`: IST timestamp
- `actorId`: user who performed the action (including Admin)
- `action`: e.g., `staff_created`, `role_changed`, `dispatch_confirmed`, `correction_requested`, `correction_approved`, `correction_rejected`, `adjustment_recorded`
- `targetType`, `targetId`
- `oldValue`, `newValue`
- `summary`: plain-language description

---

## 3. Derived Calculation Rules (No Direct Overwrites)

1. **Current Full Balance** = `Opening Full + Sum(Full In) - Sum(Full Out)` across `confirmed` ledger entries.
2. **Current Empty Balance** = `Opening Empty + Sum(Empty In) - Sum(Empty Out)` across `confirmed` ledger entries.
3. **Damaged & Missing/Disputed Balances** = derived from `confirmed` ledger entries for those categories.
4. **Trip Delivered Count** = `fullDispatched - fullReturnedUndelivered`.
5. **Next-Day Projected Balance** = `Available Full + Confirmed Incoming Full - Pending Demand` (unconfirmed incoming excluded from guaranteed supply).
