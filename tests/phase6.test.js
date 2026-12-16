const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");
const { computeStockRollover } = require("../backend/src/services/stockService");
const { getIstDateString } = require("../backend/src/utils/dateIst");

function createPhase6InMemoryPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAuditId = 1;
  let nextAttendanceId = 1;
  let nextLedgerId = 1;
  let nextCountId = 1;
  let nextTripId = 1;
  let nextOrderId = 1;
  let nextIncomingId = 1;

  let users = [];
  let sessions = [];
  let templates = [];
  let auditLog = [];
  let attendanceRecords = [];
  let stockLedger = [];
  let physicalCounts = [];
  let trips = [];
  let pendingOrders = [];
  let incomingStock = [];
  let planningSettings = [{ id: 1, safety_buffer_full: 0, updated_by: null, updated_at: new Date().toISOString() }];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextTemplateId,
        nextAuditId,
        nextAttendanceId,
        nextLedgerId,
        nextCountId,
        nextTripId,
        nextOrderId,
        nextIncomingId,
        users,
        sessions,
        templates,
        auditLog,
        attendanceRecords,
        stockLedger,
        physicalCounts,
        trips,
        pendingOrders,
        incomingStock,
        planningSettings
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextTemplateId = s.nextTemplateId;
    nextAuditId = s.nextAuditId;
    nextAttendanceId = s.nextAttendanceId;
    nextLedgerId = s.nextLedgerId;
    nextCountId = s.nextCountId;
    nextTripId = s.nextTripId;
    nextOrderId = s.nextOrderId;
    nextIncomingId = s.nextIncomingId;
    users = s.users;
    sessions = s.sessions;
    templates = s.templates;
    auditLog = s.auditLog;
    attendanceRecords = s.attendanceRecords;
    stockLedger = s.stockLedger;
    physicalCounts = s.physicalCounts;
    trips = s.trips;
    pendingOrders = s.pendingOrders;
    incomingStock = s.incomingStock;
    planningSettings = s.planningSettings;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) { snapshot = cloneState(); return { rows: [] }; }
    if (/^COMMIT$/i.test(normalized)) { snapshot = null; return { rows: [] }; }
    if (/^ROLLBACK$/i.test(normalized)) { if (snapshot) restoreState(snapshot); snapshot = null; return { rows: [] }; }
    if (/pg_advisory_xact_lock/i.test(normalized)) { return { rows: [{ pg_advisory_xact_lock: "" }] }; }

    // Users
    if (/INSERT INTO users/i.test(normalized)) {
      if (params.length === 3) {
        const [name, username, password_hash] = params;
        const row = {
          id: nextUserId++,
          employee_code: "EMP-001",
          name,
          username,
          password_hash,
          role: "admin",
          phone: "",
          active: true,
          joined_date: new Date().toISOString().slice(0, 10),
          created_at: new Date().toISOString()
        };
        users.push(row);
        return { rows: [row] };
      }
      const [employee_code, name, username, password_hash, role, phone, active, joined_date] = params;
      const row = {
        id: nextUserId++,
        employee_code,
        name,
        username,
        password_hash,
        role,
        phone,
        active,
        joined_date: joined_date || new Date().toISOString().slice(0, 10),
        created_at: new Date().toISOString()
      };
      users.push(row);
      return { rows: [row] };
    }
    if (/SELECT id, employee_code, username, role FROM users WHERE LOWER\(username\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target || u.role === "admin");
      return { rows: row ? [row] : [] };
    }
    if (/SELECT employee_code FROM users/i.test(normalized)) {
      return { rows: users.map((u) => ({ employee_code: u.employee_code })) };
    }
    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/FROM users WHERE LOWER\(username\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE id = \$1/i.test(normalized)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE active = TRUE/i.test(normalized)) {
      return { rows: users.filter((u) => u.active) };
    }
    if (/SELECT id, employee_code, name, role(?:, active)? FROM users/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }

    // Sessions
    if (/INSERT INTO sessions/i.test(normalized)) {
      const [sid, user_id, expires_at] = params;
      sessions.push({ sid, user_id, expires_at });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u/i.test(normalized)) {
      const s = sessions.find((row) => row.sid === params[0]);
      if (!s) return { rows: [] };
      const u = users.find((usr) => usr.id === s.user_id && usr.active);
      return { rows: u ? [u] : [] };
    }

    // Fingerprint templates
    if (/SELECT id FROM fingerprint_templates WHERE user_id = \$1 AND finger_position = \$2/i.test(normalized)) {
      const row = templates.find((t) => t.user_id === Number(params[0]) && t.finger_position === params[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/INSERT INTO fingerprint_templates/i.test(normalized)) {
      const [user_id, finger_position, template_hash, enrolled_by, is_simulated] = params;
      const row = { id: nextTemplateId++, user_id, finger_position, template_hash, enrolled_at: new Date().toISOString(), enrolled_by, is_simulated };
      templates.push(row);
      return { rows: [row] };
    }
    if (/SELECT finger_position.* FROM fingerprint_templates WHERE user_id = \$1/i.test(normalized)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/SELECT user_id, finger_position FROM fingerprint_templates/i.test(normalized)) {
      return { rows: templates };
    }

    // Attendance records
    if (/FROM attendance_records ar/i.test(normalized)) {
      return {
        rows: attendanceRecords.map((a) => {
          const u = users.find((usr) => usr.id === a.user_id);
          return { ...a, employee_role: u ? u.role : null, employee_code: u ? u.employee_code : null, employee_name: u ? u.name : null };
        })
      };
    }
    if (/FROM attendance_records WHERE user_id = \$1 AND attendance_date = \$2/i.test(normalized)) {
      const found = attendanceRecords.find((a) => a.user_id === Number(params[0]) && a.attendance_date === params[1]);
      return { rows: found ? [found] : [] };
    }
    if (/INSERT INTO attendance_records/i.test(normalized)) {
      if (normalized.includes("entry_reason")) {
        const [user_id, attendance_date, check_in_at, check_out_at, duration_minutes, status, verification_result, approval_status, method, check_out_method, entered_by, entered_by_admin, entry_reason] = params;
        const row = {
          id: nextAttendanceId++,
          user_id,
          attendance_date,
          check_in_at,
          check_out_at,
          duration_minutes,
          status,
          verification_result,
          approval_status,
          method,
          check_out_method,
          entered_by,
          entered_at: new Date().toISOString(),
          entered_by_admin,
          entry_reason
        };
        attendanceRecords.push(row);
        return { rows: [row] };
      }
      const [user_id, attendance_date, check_in_at, last_scan_at, is_simulated] = params;
      const row = {
        id: nextAttendanceId++,
        user_id,
        attendance_date,
        check_in_at,
        check_out_at: null,
        duration_minutes: null,
        method: "scanner",
        check_out_method: null,
        verification_result: "matched",
        approval_status: "approved",
        status: "incomplete",
        last_scan_at,
        is_simulated: Boolean(is_simulated)
      };
      attendanceRecords.push(row);
      return { rows: [row] };
    }
    if (/UPDATE attendance_records SET last_scan_at/i.test(normalized)) {
      const found = attendanceRecords.find((a) => a.id === Number(params[1]));
      if (found) found.last_scan_at = params[0];
      return { rows: found ? [found] : [] };
    }
    if (/UPDATE attendance_records SET check_out_at/i.test(normalized)) {
      const [check_out_at, duration_minutes, check_out_method, last_scan_at, id] = params;
      const found = attendanceRecords.find((a) => a.id === Number(id));
      if (found) {
        found.check_out_at = check_out_at;
        found.duration_minutes = duration_minutes;
        found.check_out_method = check_out_method;
        found.status = "present";
        found.last_scan_at = last_scan_at;
      }
      return { rows: found ? [found] : [] };
    }

    // Audit log
    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const id = nextAuditId++;
      const row = { id, entry_code: `AUD-${String(id).padStart(4, "0")}`, time: new Date().toISOString(), actor, actor_id, actor_role, action, entity, old_value, new_value, summary };
      auditLog.push(row);
      return { rows: [row] };
    }

    // Stock ledger
    if (/SELECT id, transaction_id.*FROM stock_ledger_entries$/i.test(normalized)) {
      return { rows: [...stockLedger] };
    }
    if (/SELECT (?:id, )?from_category, to_category, quantity/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/SELECT (?:id, )?movement_type, quantity, occurred_at, related_employee_id/i.test(normalized)) {
      return {
        rows: stockLedger.filter(
          (r) =>
            r.confirmation_status === "confirmed" &&
            r.related_employee_id !== null &&
            ["dispatch_out", "return_full_undelivered", "return_empty"].includes(r.movement_type)
        )
      };
    }
    if (/SELECT movement_type, quantity, occurred_at FROM stock_ledger_entries/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = stockLedger.find((r) => r.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM stock_ledger_entries.*ORDER BY occurred_at/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/INSERT INTO stock_ledger_entries/i.test(normalized)) {
      let movement_type, cylinder_status, from_category, to_category, quantity, occurred_at, related_employee_id, related_trip_id, recorded_by, audit_ref, count_id, entry_kind = "normal", reverses_entry_id = null, correction_request_id = null, notes, idempotency_key;
      if (params.length >= 16) {
        [movement_type, cylinder_status, from_category, to_category, quantity, occurred_at, related_employee_id, related_trip_id, recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id, notes, idempotency_key] = params;
      } else {
        [movement_type, cylinder_status, from_category, to_category, quantity, occurred_at, related_employee_id, related_trip_id, recorded_by, audit_ref, count_id, notes, idempotency_key] = params;
      }
      const id = nextLedgerId++;
      const row = {
        id,
        transaction_id: `L-${String(id).padStart(4, "0")}`,
        movement_type,
        cylinder_status,
        from_category,
        to_category,
        quantity: Number(quantity),
        occurred_at,
        related_employee_id,
        related_trip_id,
        confirmation_status: "confirmed",
        recorded_by,
        audit_ref,
        count_id,
        entry_kind: entry_kind || "normal",
        reverses_entry_id,
        correction_request_id,
        notes,
        idempotency_key,
        created_at: new Date().toISOString()
      };
      stockLedger.push(row);
      return { rows: [row] };
    }

    // Physical counts
    if (/FROM physical_stock_counts WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = physicalCounts.find((c) => c.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM physical_stock_counts ORDER BY count_date DESC/i.test(normalized)) {
      return { rows: [...physicalCounts].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO physical_stock_counts/i.test(normalized)) {
      const [count_type, count_date, counted_by, system_full, system_empty, system_damaged, system_missing_disputed, system_at_filling_plant, system_with_agents, physical_full, physical_empty, physical_damaged, discrepancy_full, discrepancy_empty, discrepancy_damaged, status, notes, idempotency_key] = params;
      const id = nextCountId++;
      const row = {
        id,
        count_code: `CNT-${String(id).padStart(4, "0")}`,
        count_type,
        count_date,
        counted_at: new Date().toISOString(),
        counted_by,
        system_full,
        system_empty,
        system_damaged,
        system_missing_disputed,
        system_at_filling_plant,
        system_with_agents,
        physical_full,
        physical_empty,
        physical_damaged,
        discrepancy_full,
        discrepancy_empty,
        discrepancy_damaged,
        status,
        notes,
        idempotency_key,
        corrected_after_close: false,
        last_corrected_after_close_at: null,
        resolved_by: null,
        resolved_at: null,
        resolution_note: ""
      };
      physicalCounts.push(row);
      return { rows: [row] };
    }

    // Trips
    if (/SELECT id, trip_code, status FROM trips WHERE delivery_agent_id = \$1 AND status IN/i.test(normalized)) {
      return { rows: trips.filter((t) => t.delivery_agent_id === Number(params[0]) && (t.status === "pending" || t.status === "open")) };
    }
    if (/SELECT \* FROM trips WHERE dispatch_idempotency_key = \$1 AND status IN/i.test(normalized)) {
      const found = trips.find((t) => t.dispatch_idempotency_key === params[0] && ["open", "returned", "returned_with_exception"].includes(t.status));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trips WHERE dispatch_idempotency_key = \$1/i.test(normalized)) {
      const found = trips.find((t) => t.dispatch_idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trips WHERE return_idempotency_key = \$1/i.test(normalized)) {
      const found = trips.find((t) => t.return_idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trips WHERE id = \$1/i.test(normalized)) {
      const found = trips.find((t) => t.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/FROM trips/i.test(normalized) && /^SELECT/i.test(normalized)) {
      return { rows: [...trips].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO trips/i.test(normalized)) {
      const [delivery_agent_id, full_dispatched, dispatch_recorded_by, dispatch_idempotency_key] = params;
      const id = nextTripId++;
      const row = {
        id,
        trip_code: `T-${String(id).padStart(4, "0")}`,
        delivery_agent_id,
        dispatch_at: null,
        full_dispatched,
        dispatch_recorded_by,
        dispatch_confirmation_status: "pending",
        dispatch_verification_method: null,
        dispatch_manual_reason: "",
        dispatch_confirmed_by: null,
        dispatch_confirmed_at: null,
        dispatch_ledger_entry_id: null,
        dispatch_idempotency_key,
        return_at: null,
        empty_returned: null,
        full_returned_undelivered: null,
        delivered_count: null,
        trip_duration_minutes: null,
        return_recorded_by: null,
        return_confirmation_status: null,
        return_verification_method: null,
        return_manual_reason: "",
        return_confirmed_by: null,
        return_confirmed_at: null,
        return_exception_note: "",
        undelivered_reason: "",
        return_full_ledger_entry_id: null,
        return_empty_ledger_entry_id: null,
        return_idempotency_key: null,
        status: "pending",
        is_corrected: false,
        created_at: new Date().toISOString()
      };
      trips.push(row);
      return { rows: [row] };
    }
    if (/UPDATE trips SET status = 'open'/i.test(normalized)) {
      const [dispatch_at, dispatch_verification_method, dispatch_manual_reason, dispatch_confirmed_by, dispatch_ledger_entry_id, dispatch_idempotency_key, id] = params;
      const t = trips.find((row) => row.id === Number(id));
      t.status = "open";
      t.dispatch_confirmation_status = "confirmed";
      t.dispatch_at = dispatch_at;
      t.dispatch_confirmed_at = dispatch_at;
      t.dispatch_verification_method = dispatch_verification_method;
      t.dispatch_manual_reason = dispatch_manual_reason;
      t.dispatch_confirmed_by = dispatch_confirmed_by;
      t.dispatch_ledger_entry_id = dispatch_ledger_entry_id;
      if (dispatch_idempotency_key) t.dispatch_idempotency_key = dispatch_idempotency_key;
      return { rows: [t] };
    }
    if (/UPDATE trips SET status = \$1, return_at = \$2/i.test(normalized)) {
      const [status, return_at, empty_returned, full_returned_undelivered, delivered_count, trip_duration_minutes, return_recorded_by, return_verification_method, return_manual_reason, return_confirmed_by, return_exception_note, undelivered_reason, return_full_ledger_entry_id, return_empty_ledger_entry_id, return_idempotency_key, id] = params;
      const t = trips.find((row) => row.id === Number(id));
      t.status = status;
      t.return_at = return_at;
      t.return_confirmed_at = return_at;
      t.empty_returned = empty_returned;
      t.full_returned_undelivered = full_returned_undelivered;
      t.delivered_count = delivered_count;
      t.trip_duration_minutes = trip_duration_minutes;
      t.return_recorded_by = return_recorded_by;
      t.return_confirmation_status = "confirmed";
      t.return_verification_method = return_verification_method;
      t.return_manual_reason = return_manual_reason;
      t.return_confirmed_by = return_confirmed_by;
      t.return_exception_note = return_exception_note;
      t.undelivered_reason = undelivered_reason;
      t.return_full_ledger_entry_id = return_full_ledger_entry_id;
      t.return_empty_ledger_entry_id = return_empty_ledger_entry_id;
      t.return_idempotency_key = return_idempotency_key;
      return { rows: [t] };
    }

    // Pending orders
    if (/SELECT \* FROM pending_orders WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = pendingOrders.find((o) => o.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM pending_orders WHERE id = \$1/i.test(normalized)) {
      const found = pendingOrders.find((o) => o.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM pending_orders ORDER BY/i.test(normalized)) {
      return { rows: [...pendingOrders].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO pending_orders/i.test(normalized)) {
      const [target_date, full_quantity, status, notes, created_by, idempotency_key] = params;
      const id = nextOrderId++;
      const row = {
        id,
        order_code: `ORD-${String(id).padStart(4, "0")}`,
        target_date,
        full_quantity,
        status,
        notes,
        created_by,
        created_at: new Date().toISOString(),
        updated_by: null,
        updated_at: null,
        idempotency_key
      };
      pendingOrders.push(row);
      return { rows: [row] };
    }
    if (/UPDATE pending_orders SET status = \$1/i.test(normalized)) {
      const [status, updated_by, id] = params;
      const target = pendingOrders.find((o) => o.id === Number(id));
      target.status = status;
      target.updated_by = updated_by;
      target.updated_at = new Date().toISOString();
      return { rows: [target] };
    }

    // Incoming stock
    if (/FROM incoming_stock WHERE status IN \('expected', 'confirmed'\)/i.test(normalized)) {
      return { rows: incomingStock.filter((i) => i.status === "expected" || i.status === "confirmed") };
    }
    if (/SELECT \* FROM incoming_stock WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = incomingStock.find((i) => i.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM incoming_stock WHERE id = \$1/i.test(normalized)) {
      const found = incomingStock.find((i) => i.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM incoming_stock WHERE LOWER\(incoming_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const found = incomingStock.find((i) => i.incoming_code.toLowerCase() === target);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM incoming_stock ORDER BY/i.test(normalized)) {
      return { rows: [...incomingStock].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO incoming_stock/i.test(normalized)) {
      const [expected_date, full_quantity, status, movement_type, notes, created_by, confirmed_by, confirmed_at, idempotency_key] = params;
      const id = nextIncomingId++;
      const row = {
        id,
        incoming_code: `INC-${String(id).padStart(4, "0")}`,
        expected_date,
        full_quantity,
        received_quantity: null,
        status,
        movement_type,
        notes,
        created_by,
        created_at: new Date().toISOString(),
        confirmed_by,
        confirmed_at,
        received_ledger_entry_id: null,
        received_by: null,
        received_at: null,
        idempotency_key
      };
      incomingStock.push(row);
      return { rows: [row] };
    }
    if (/UPDATE incoming_stock SET status = 'confirmed'/i.test(normalized)) {
      const [confirmed_by, id] = params;
      const row = incomingStock.find((i) => i.id === Number(id));
      row.status = "confirmed";
      row.confirmed_by = confirmed_by;
      row.confirmed_at = new Date().toISOString();
      return { rows: [row] };
    }
    if (/UPDATE incoming_stock SET status = 'cancelled'/i.test(normalized)) {
      const row = incomingStock.find((i) => i.id === Number(params[0]));
      row.status = "cancelled";
      return { rows: [row] };
    }
    if (/UPDATE incoming_stock SET status = 'received'/i.test(normalized)) {
      const [received_ledger_entry_id, received_quantity, received_by, id] = params;
      const row = incomingStock.find((i) => i.id === Number(id));
      if (!row || (row.status !== "expected" && row.status !== "confirmed")) {
        return { rows: [] };
      }
      row.status = "received";
      row.received_ledger_entry_id = received_ledger_entry_id;
      row.received_quantity = received_quantity;
      row.received_by = received_by;
      row.received_at = new Date().toISOString();
      return { rows: [row] };
    }

    // Planning settings
    if (/SELECT .* FROM planning_settings/i.test(normalized)) {
      return { rows: [...planningSettings] };
    }
    if (/INSERT INTO planning_settings|UPDATE planning_settings SET safety_buffer_full = \$1/i.test(normalized)) {
      const [safety_buffer_full, updated_by] = params;
      planningSettings[0].safety_buffer_full = safety_buffer_full;
      planningSettings[0].updated_by = updated_by;
      planningSettings[0].updated_at = new Date().toISOString();
      return { rows: [planningSettings[0]] };
    }

    throw new Error(`Unhandled in-memory SQL in Phase 6 test: ${normalized}`);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Phase 6: Daily Dashboard, Agent Performance, and Stock Planning", () => {
  let pool;
  let app;
  let adminSession;
  let officeSession;
  let godownMgrSession;
  let godownSession;
  let deliverySession;
  let driverSession;
  let agent1;

  before(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pool = createPool(process.env.TEST_DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE incoming_stock, pending_orders, trip_revisions, correction_requests, trips, stock_ledger_entries, physical_stock_counts, sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE"
      );
      await pool.query("INSERT INTO planning_settings (id, safety_buffer_full) VALUES (1, 0) ON CONFLICT (id) DO UPDATE SET safety_buffer_full = 0");
    } else {
      pool = createPhase6InMemoryPool();
    }

    const baseConfig = {
      port: 0,
      sessionSecret: "test-session-secret-phase6-z4q8m2",
      cookieName: "hpg_sid",
      sessionTtlMs: 3600 * 1000,
      isProduction: false,
      scannerMode: "simulator"
    };

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });

    app = createApp({ pool, config: baseConfig, loginRateLimitOptions: { windowMs: 60000, max: 100 } });

    adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    await adminSession.post("/api/users").send({ name: "Prakash Reddy", username: "gm1", password: "GmPassword1", role: "godown_manager" });
    await adminSession.post("/api/users").send({ name: "Mohan Rao", username: "godown1", password: "GodownPassword1", role: "godown" });
    await adminSession.post("/api/users").send({ name: "Lakshmi Narayana", username: "office1", password: "OfficePassword1", role: "office" });
    const a1 = await adminSession.post("/api/users").send({ name: "Ramesh Kumar", username: "delivery1", password: "DeliveryPassword1", role: "delivery" });
    await adminSession.post("/api/users").send({ name: "Srinivasulu", username: "driver1", password: "DriverPassword1", role: "driver" });
    agent1 = a1.body.employee;

    await adminSession.post(`/api/employees/${agent1.id}/fingers`).send({ fingerPosition: "thumb", outcome: "success" });

    officeSession = request.agent(app);
    await officeSession.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });
    godownMgrSession = request.agent(app);
    await godownMgrSession.post("/api/auth/login").send({ username: "gm1", password: "GmPassword1" });
    godownSession = request.agent(app);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });
    deliverySession = request.agent(app);
    await deliverySession.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });
    driverSession = request.agent(app);
    await driverSession.post("/api/auth/login").send({ username: "driver1", password: "DriverPassword1" });
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces admin-only RBAC (401 unauthenticated, 403 for all non-admin roles)", async () => {
    assert.equal((await request(app).get("/api/reports/daily")).status, 401);
    assert.equal((await request(app).get("/pages/daily-report.html")).status, 401);

    for (const s of [officeSession, godownMgrSession, godownSession, deliverySession, driverSession]) {
      assert.equal((await s.get("/pages/daily-report.html")).status, 403);
      assert.equal((await s.get("/pages/agent-performance.html")).status, 403);
      assert.equal((await s.get("/pages/planning.html")).status, 403);
      assert.equal((await s.get("/api/reports/daily")).status, 403);
      assert.equal((await s.get("/api/reports/agent-performance")).status, 403);
      assert.equal((await s.get("/api/planning")).status, 403);
      assert.equal((await s.post("/api/planning/orders").send({ fullQuantity: 10 })).status, 403);
      assert.equal((await s.post("/api/planning/incoming").send({ fullQuantity: 10 })).status, 403);
      assert.equal((await s.post("/api/planning/settings").send({ safetyBufferFull: 5 })).status, 403);
    }

    assert.equal((await adminSession.get("/pages/daily-report.html")).status, 200);
    assert.equal((await adminSession.get("/pages/agent-performance.html")).status, 200);
    assert.equal((await adminSession.get("/pages/planning.html")).status, 200);
  });

  it("matches owner sequential trip example (5 out / 2 back -> 3 delivered, 4 out / 0 back -> 4 delivered => dispatched 9, undelivered 2, net taken 7, delivered 7), reconciles with ledger, and flags physical discrepancy", async () => {
    const todayIst = getIstDateString();

    // Admin go-live opening stock: 67 full, 10 empty -> after net -7 dispatched and +7 empties = 60 full, 17 empty!
    await adminSession.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "full",
      quantity: 67,
      notes: "Go-live opening full",
      idempotencyKey: "p6-open-full"
    });
    await adminSession.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "empty",
      quantity: 10,
      notes: "Go-live opening empty",
      idempotencyKey: "p6-open-empty"
    });

    // Attendance check-in for agent1 on kiosk
    await officeSession.post("/api/attendance/scan").send({
      employeeId: agent1.employeeCode,
      fingerPosition: "thumb",
      outcome: "success"
    });

    // Trip 1: 5 full out, 2 returned undelivered, 3 empties back -> delivered = 3
    const p1 = await godownSession.post("/api/trips/dispatch-pending").send({ deliveryAgentId: agent1.id, fullDispatched: 5, idempotencyKey: "p6-t1" });
    await godownSession.post(`/api/trips/${p1.body.trip.id}/confirm-dispatch`).send({ scannedEmployeeId: agent1.employeeCode, outcome: "success", idempotencyKey: "p6-t1-c" });
    await godownSession.post(`/api/trips/${p1.body.trip.id}/confirm-return`).send({
      fullReturnedUndelivered: 2,
      emptyReturned: 3,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: "p6-t1-r"
    });

    // Trip 2: 4 full out, 0 returned undelivered, 4 empties back -> delivered = 4
    const p2 = await godownSession.post("/api/trips/dispatch-pending").send({ deliveryAgentId: agent1.id, fullDispatched: 4, idempotencyKey: "p6-t2" });
    await godownSession.post(`/api/trips/${p2.body.trip.id}/confirm-dispatch`).send({ scannedEmployeeId: agent1.employeeCode, outcome: "success", idempotencyKey: "p6-t2-c" });
    await godownSession.post(`/api/trips/${p2.body.trip.id}/confirm-return`).send({
      fullReturnedUndelivered: 0,
      emptyReturned: 4,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: "p6-t2-r"
    });

    // Closing count with mismatch: physicalFull = 59 (system = 60 -> diff -1), empty = 17
    const cntRes = await godownMgrSession.post("/api/stock/counts").send({
      countType: "closing",
      countDate: todayIst,
      physicalFull: 59,
      physicalEmpty: 17,
      physicalDamaged: 0,
      notes: "1 missing cylinder noticed at closing",
      idempotencyKey: "p6-close-mismatch"
    });
    assert.equal(cntRes.status, 201);
    assert.equal(cntRes.body.count.status, "discrepancy_flagged");

    const dailyRes = await adminSession.get(`/api/reports/daily?date=${todayIst}`);
    assert.equal(dailyRes.status, 200);
    const d = dailyRes.body;

    // Opening vs closing separate full & empty
    assert.equal(d.stock.opening.full, 67);
    assert.equal(d.stock.opening.empty, 10);
    assert.equal(d.stock.closing.full, 60);
    assert.equal(d.stock.closing.empty, 17);

    // Dispatch trap metrics
    assert.equal(d.operations.deliveryAgentsAttended, 1);
    assert.equal(d.operations.tripsCompleted, 2);
    assert.equal(d.operations.fullDispatched, 9);
    assert.equal(d.operations.fullReturnedUndelivered, 2);
    assert.equal(d.operations.netTaken, 7);
    assert.equal(d.operations.delivered, 7);
    assert.equal(d.operations.emptiesReturned, 7);

    // Reconciliation self-check matches derived stock ledger
    assert.equal(d.reconciliation.matchesLedger, true);
    assert.equal(d.reconciliation.dashboardClosingFull, d.stock.liveLedgerBalances.full);
    assert.equal(d.reconciliation.dashboardClosingEmpty, d.stock.liveLedgerBalances.empty);

    // Physical count mismatch & unresolved discrepancy
    assert.equal(d.physicalCounts.closing.discrepancyFull, -1);
    assert.equal(d.operations.unresolvedDiscrepanciesCount, 1);

    // Agent performance matches exact metrics
    const perfRes = await adminSession.get(`/api/reports/agent-performance?date=${todayIst}`);
    assert.equal(perfRes.status, 200);
    const ramesh = perfRes.body.agents.find((a) => a.employeeCode === agent1.employeeCode);
    assert.ok(ramesh);
    assert.equal(ramesh.attendanceStatus, "Checked in");
    assert.equal(ramesh.tripsCompleted, 2);
    assert.equal(ramesh.dispatched, 9);
    assert.equal(ramesh.returnedUndelivered, 2);
    assert.equal(ramesh.netTaken, 7);
    assert.equal(ramesh.delivered, 7);
    assert.equal(ramesh.emptiesReturned, 7);
  });

  it("implements planning shortfall example (60 + 15 confirmed vs 80 demand => shortfall 5), ignores unconfirmed expected stock, and counts received stock only once", async () => {
    // At this point, full balance = 60
    const bal = (await adminSession.get("/api/stock/balances")).body.balances;
    assert.equal(bal.full, 60);

    // Add 80 pending demand
    const ordRes = await adminSession.post("/api/planning/orders").send({
      fullQuantity: 80,
      notes: "Next day orders",
      idempotencyKey: "p6-ord-80"
    });
    assert.equal(ordRes.status, 201);

    // Add 50 unconfirmed ("expected") incoming -> MUST NOT be counted in guaranteed supply
    const expRes = await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 50,
      status: "expected",
      notes: "Unconfirmed evening estimate",
      idempotencyKey: "p6-inc-exp-50"
    });
    assert.equal(expRes.status, 201);

    const plan1 = (await adminSession.get("/api/planning")).body.summary;
    assert.equal(plan1.availableFull, 60);
    assert.equal(plan1.expectedIncoming, 50);
    assert.equal(plan1.confirmedIncoming, 0);
    assert.equal(plan1.additionalNeeded, 20); // 80 - 60 = 20 (expected 50 ignored!)

    // Add 15 confirmed incoming -> 60 + 15 = 75 against 80 demand -> shortfall of 5
    const confRes = await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 15,
      status: "confirmed",
      notes: "Confirmed morning load",
      idempotencyKey: "p6-inc-conf-15"
    });
    assert.equal(confRes.status, 201);

    const plan2 = (await adminSession.get("/api/planning")).body.summary;
    assert.equal(plan2.availableFull, 60);
    assert.equal(plan2.confirmedIncoming, 15);
    assert.equal(plan2.expectedIncoming, 50);
    assert.equal(plan2.pendingDemand, 80);
    assert.equal(plan2.projectedBalance, -5);
    assert.equal(plan2.isReady, false);
    assert.equal(plan2.additionalNeeded, 5);

    // Configurable safety buffer = 5 raises shortfall to 10, reset back to 0 afterward
    await adminSession.post("/api/planning/settings").send({ safetyBufferFull: 5 });
    const planBuf = (await adminSession.get("/api/planning")).body.summary;
    assert.equal(planBuf.additionalNeeded, 10);
    await adminSession.post("/api/planning/settings").send({ safetyBufferFull: 0 });

    // Mark the 15 confirmed incoming arrived -> writes 1 ledger receipt (+15 full -> availableFull=75)
    // and removes incoming from confirmedIncoming (15 -> 0), so guaranteedSupply stays 75 (counted ONCE!)
    const recRes = await adminSession.post(`/api/planning/incoming/${confRes.body.incoming.id}/receive`).send({});
    assert.equal(recRes.status, 200);
    assert.equal(recRes.body.incoming.status, "received");
    assert.equal(recRes.body.balances.full, 75);

    // Cannot receive a second time
    const dupRec = await adminSession.post(`/api/planning/incoming/${confRes.body.incoming.id}/receive`).send({});
    assert.equal(dupRec.status, 409);

    const planAfterArrive = (await adminSession.get("/api/planning")).body.summary;
    assert.equal(planAfterArrive.availableFull, 75);
    assert.equal(planAfterArrive.confirmedIncoming, 0);
    assert.equal(planAfterArrive.guaranteedSupply, 75);
    assert.equal(planAfterArrive.additionalNeeded, 5);
  });

  it("enforces Asia/Kolkata (IST) day boundaries at 18:29:59Z vs 18:30:00Z", async () => {
    // 2026-12-10T18:29:59Z = 2026-12-10 23:59:59 IST
    // 2026-12-10T18:30:00Z = 2026-12-11 00:00:00 IST
    // Insert two plant_full_receipt entries directly at those exact UTC instants
    await pool.query(
      `INSERT INTO stock_ledger_entries (
         transaction_id, movement_type, cylinder_status, from_category, to_category,
         quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
         recorded_by, audit_ref, count_id, notes, idempotency_key
       ) VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12, $13)`,
      ["plant_full_receipt", "full", null, "full", 11, "2026-12-10T18:29:59Z", null, null, 1, "AUD-IST1", null, "Before IST midnight", "ist-b1"]
    );
    await pool.query(
      `INSERT INTO stock_ledger_entries (
         transaction_id, movement_type, cylinder_status, from_category, to_category,
         quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
         recorded_by, audit_ref, count_id, notes, idempotency_key
       ) VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12, $13)`,
      ["plant_full_receipt", "full", null, "full", 22, "2026-12-10T18:30:00Z", null, null, 1, "AUD-IST2", null, "After IST midnight", "ist-b2"]
    );

    const dec10 = (await adminSession.get("/api/reports/daily?date=2026-12-10")).body;
    const dec11 = (await adminSession.get("/api/reports/daily?date=2026-12-11")).body;

    assert.equal(dec10.operations.fullReceivedFromPlant, 11);
    assert.equal(dec10.stock.closing.full, 11);
    assert.equal(dec11.stock.opening.full, 11);
    assert.equal(dec11.operations.fullReceivedFromPlant, 22);
    assert.equal(dec11.stock.closing.full, 33);

    const rolloverDec11 = await computeStockRollover(pool, "2026-12-11");
    assert.ok(rolloverDec11);
    assert.equal(rolloverDec11.previousDateIst, "2026-12-10");
    assert.equal(rolloverDec11.opening.full, 11);
    assert.equal(rolloverDec11.receivedAfterMidnight.full, 22);
    assert.equal(rolloverDec11.closing.full, 33);

    const balRes = await godownMgrSession.get("/api/stock/balances");
    assert.equal(balRes.status, 200);
    assert.ok(balRes.body.rollover);
  });

  it("prevents plant-receipt double counting via linked ledger receipts, handles short/over deliveries, warns on unlinked receipts, enforces 409 & atomic rollback, and limits godown_manager to minimal open-incoming list", async () => {
    const beforeBal = (await godownMgrSession.get("/api/stock/balances")).body.balances;

    // 1. Permissions for /api/planning/open-incoming:
    // godown_manager & admin get 200 (minimal fields only); other roles get 403; godown_manager still gets 403 on planning page/orders/settings
    assert.equal((await request(app).get("/api/planning/open-incoming")).status, 401);
    for (const denied of [officeSession, godownSession, deliverySession, driverSession]) {
      assert.equal((await denied.get("/api/planning/open-incoming")).status, 403);
    }
    assert.equal((await godownMgrSession.get("/pages/planning.html")).status, 403);
    assert.equal((await godownMgrSession.get("/api/planning")).status, 403);
    assert.equal((await godownMgrSession.post("/api/planning/orders").send({ fullQuantity: 5 })).status, 403);
    assert.equal((await godownMgrSession.post("/api/planning/settings").send({ safetyBufferFull: 5 })).status, 403);

    // Cancel earlier leftover expected 50 so planning state is crystal clear for this test
    const planInit = (await adminSession.get("/api/planning")).body;
    for (const prev of planInit.incoming.filter((i) => i.status === "expected" || i.status === "confirmed")) {
      await adminSession.post(`/api/planning/incoming/${prev.id}/cancel`).send({});
    }

    // 2. Admin creates 3 incoming plant_full_receipt entries: 15 confirmed (exact), 20 expected (short), 10 confirmed (over)
    const incExact = (await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 15,
      status: "confirmed",
      movementType: "plant_full_receipt",
      notes: "Secret admin planning note",
      idempotencyKey: "link-inc-exact"
    })).body.incoming;
    const incShort = (await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 20,
      status: "expected",
      movementType: "plant_full_receipt",
      idempotencyKey: "link-inc-short"
    })).body.incoming;
    const incOver = (await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 10,
      status: "confirmed",
      movementType: "plant_full_receipt",
      idempotencyKey: "link-inc-over"
    })).body.incoming;

    // Verify godown_manager sees strictly minimal fields (no notes, no orders, no settings)
    const openRes = await godownMgrSession.get("/api/planning/open-incoming?movementType=plant_full_receipt");
    assert.equal(openRes.status, 200);
    assert.ok(openRes.body.entries.length >= 3);
    const sampleOpen = openRes.body.entries.find((e) => e.id === incExact.id);
    assert.ok(sampleOpen);
    assert.deepEqual(Object.keys(sampleOpen).sort(), ["expectedDate", "fullQuantity", "id", "incomingCode", "movementType"]);

    // Before receipt: confirmedIncoming = 25 (15 + 10), guaranteedSupply = beforeBal.full + 25
    const beforePlan = (await adminSession.get("/api/planning")).body.summary;
    assert.equal(beforePlan.availableFull, beforeBal.full);
    assert.equal(beforePlan.confirmedIncoming, 25);
    assert.equal(beforePlan.guaranteedSupply, beforeBal.full + 25);

    // 3. Godown manager records ledger receipt of 15 full linked to incExact -> counts ONCE!
    const movExact = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      toCategory: "full",
      quantity: 15,
      incomingStockId: incExact.id,
      notes: "Exact truck delivery",
      idempotencyKey: "link-mov-exact"
    });
    assert.equal(movExact.status, 201);
    assert.equal(movExact.body.linkedIncoming.status, "received");
    assert.equal(movExact.body.linkedIncoming.expectedQuantity, 15);
    assert.equal(movExact.body.linkedIncoming.receivedQuantity, 15);
    assert.equal(movExact.body.linkedIncoming.variance, 0);

    const afterExactPlan = (await adminSession.get("/api/planning")).body;
    assert.equal(afterExactPlan.summary.availableFull, beforeBal.full + 15);
    assert.equal(afterExactPlan.summary.confirmedIncoming, 10); // dropped by 15!
    assert.equal(afterExactPlan.summary.guaranteedSupply, beforeBal.full + 25); // unchanged!
    assert.equal(afterExactPlan.unlinkedReceiptWarnings.length, 0);

    // 4. Double-link returns 409 and does NOT add ledger stock
    const doubleLink = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      toCategory: "full",
      quantity: 15,
      incomingStockId: incExact.id,
      idempotencyKey: "link-mov-double"
    });
    assert.equal(doubleLink.status, 409);
    assert.equal((await godownMgrSession.get("/api/stock/balances")).body.balances.full, beforeBal.full + 15);

    // 5. Short delivery (expected 20, received 17) & over delivery (expected 10, received 13)
    const movShort = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 17,
      incomingStockId: incShort.id,
      notes: "3 short from plant",
      idempotencyKey: "link-mov-short"
    });
    assert.equal(movShort.status, 201);
    assert.equal(movShort.body.linkedIncoming.expectedQuantity, 20);
    assert.equal(movShort.body.linkedIncoming.receivedQuantity, 17);
    assert.equal(movShort.body.linkedIncoming.variance, -3);

    const movOver = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 13,
      incomingStockId: incOver.id,
      notes: "3 extra sent",
      idempotencyKey: "link-mov-over"
    });
    assert.equal(movOver.status, 201);
    assert.equal(movOver.body.linkedIncoming.expectedQuantity, 10);
    assert.equal(movOver.body.linkedIncoming.receivedQuantity, 13);
    assert.equal(movOver.body.linkedIncoming.variance, 3);

    const planAfterShortOver = (await adminSession.get("/api/planning")).body;
    const savedShort = planAfterShortOver.incoming.find((i) => i.id === incShort.id);
    const savedOver = planAfterShortOver.incoming.find((i) => i.id === incOver.id);
    assert.equal(savedShort.fullQuantity, 20);
    assert.equal(savedShort.receivedQuantity, 17);
    assert.equal(savedShort.quantityVariance, -3);
    assert.equal(savedOver.fullQuantity, 10);
    assert.equal(savedOver.receivedQuantity, 13);
    assert.equal(savedOver.quantityVariance, 3);

    // 6. Cancelled entry returns 409 when linking
    const incCancelled = (await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 8,
      status: "expected",
      movementType: "plant_full_receipt",
      idempotencyKey: "link-inc-cancel"
    })).body.incoming;
    await adminSession.post(`/api/planning/incoming/${incCancelled.id}/cancel`).send({});
    const cancelLink = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 8,
      incomingStockId: incCancelled.id,
      idempotencyKey: "link-mov-cancel"
    });
    assert.equal(cancelLink.status, 409);

    // 7. Unlinked receipt warning when open entry of same type exists
    const incOpen = (await adminSession.post("/api/planning/incoming").send({
      fullQuantity: 12,
      status: "confirmed",
      movementType: "plant_full_receipt",
      idempotencyKey: "link-inc-warn"
    })).body.incoming;
    const unlinkedMov = await godownMgrSession.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 12,
      notes: "Forgot to select incoming entry",
      idempotencyKey: "link-mov-unlinked"
    });
    assert.equal(unlinkedMov.status, 201);
    const planWarn = (await adminSession.get("/api/planning")).body;
    assert.equal(planWarn.unlinkedReceiptWarnings.length, 1);
    assert.equal(planWarn.unlinkedReceiptWarnings[0].movementType, "plant_full_receipt");
    assert.ok(planWarn.unlinkedReceiptWarnings[0].openIncomingCodes.includes(incOpen.incomingCode));

    // 8. Transaction rolls back cleanly if link UPDATE fails after ledger insert
    const { recordLedgerMovement } = require("../backend/src/services/stockService");
    const balBeforeRb = (await godownMgrSession.get("/api/stock/balances")).body.balances.full;
    const failingPool = {
      query: (...args) => pool.query(...args),
      connect: async () => {
        const realClient = await pool.connect();
        return {
          release: () => realClient.release(),
          query: async (sqlText, qParams) => {
            if (/UPDATE\s+incoming_stock/i.test(sqlText)) {
              throw new Error("Simulated incoming_stock link failure");
            }
            return realClient.query(sqlText, qParams);
          }
        };
      }
    };
    await assert.rejects(
      async () =>
        recordLedgerMovement(
          failingPool,
          {
            movementType: "plant_full_receipt",
            quantity: 12,
            incomingStockId: incOpen.id,
            notes: "Should roll back ledger insert",
            idempotencyKey: "link-mov-rollback"
          },
          { id: 1, name: "Rajesh Kumar", role: "admin" }
        ),
      /Simulated incoming_stock link failure/
    );
    // Neither ledger balance nor incOpen status changed!
    assert.equal((await godownMgrSession.get("/api/stock/balances")).body.balances.full, balBeforeRb);
    const stillOpen = (await godownMgrSession.get("/api/planning/open-incoming")).body.entries.find((e) => e.id === incOpen.id);
    assert.ok(stillOpen);
  });
});
