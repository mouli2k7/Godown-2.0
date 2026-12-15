const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function toIstDateString(ts) {
  const d = ts instanceof Date ? ts : new Date(ts || Date.now());
  return new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function createPhase5InMemoryPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAuditId = 1;
  let nextLedgerId = 1;
  let nextCountId = 1;
  let nextTripId = 1;
  let nextCorrectionId = 1;
  let nextRevisionId = 1;

  let users = [];
  let sessions = [];
  let templates = [];
  let auditLog = [];
  let stockLedger = [];
  let physicalCounts = [];
  let trips = [];
  let correctionRequests = [];
  let tripRevisions = [];
  let allowTripCorrectionInTx = false;
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextTemplateId,
        nextAuditId,
        nextLedgerId,
        nextCountId,
        nextTripId,
        nextCorrectionId,
        nextRevisionId,
        users,
        sessions,
        templates,
        auditLog,
        stockLedger,
        physicalCounts,
        trips,
        correctionRequests,
        tripRevisions
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextTemplateId = s.nextTemplateId;
    nextAuditId = s.nextAuditId;
    nextLedgerId = s.nextLedgerId;
    nextCountId = s.nextCountId;
    nextTripId = s.nextTripId;
    nextCorrectionId = s.nextCorrectionId;
    nextRevisionId = s.nextRevisionId;
    users = s.users;
    sessions = s.sessions;
    templates = s.templates;
    auditLog = s.auditLog;
    stockLedger = s.stockLedger;
    physicalCounts = s.physicalCounts;
    trips = s.trips;
    correctionRequests = s.correctionRequests;
    tripRevisions = s.tripRevisions;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) {
      snapshot = cloneState();
      allowTripCorrectionInTx = false;
      return { rows: [] };
    }
    if (/^COMMIT$/i.test(normalized)) {
      snapshot = null;
      allowTripCorrectionInTx = false;
      return { rows: [] };
    }
    if (/^ROLLBACK$/i.test(normalized)) {
      if (snapshot) restoreState(snapshot);
      snapshot = null;
      allowTripCorrectionInTx = false;
      return { rows: [] };
    }
    if (/pg_advisory_xact_lock/i.test(normalized)) {
      return { rows: [{ pg_advisory_xact_lock: "" }] };
    }
    if (/set_config\('app\.allow_trip_correction'/i.test(normalized)) {
      allowTripCorrectionInTx = true;
      return { rows: [{ set_config: "on" }] };
    }

    // Database immutability guards
    if (/^(UPDATE|DELETE\s+FROM)\s+stock_ledger_entries\b/i.test(normalized)) {
      throw new Error("stock_ledger_entries is append-only; UPDATE and DELETE operations are forbidden.");
    }
    if (/^(UPDATE|DELETE\s+FROM)\s+audit_log\b/i.test(normalized)) {
      throw new Error("audit_log is append-only; UPDATE and DELETE operations are not permitted");
    }
    if (/^DELETE\s+FROM\s+trips\b/i.test(normalized)) {
      throw new Error("trips cannot be deleted once confirmed");
    }
    if (/^UPDATE\s+trips\b/i.test(normalized) && !allowTripCorrectionInTx) {
      // Only allow status transitions from pending/open -> open/cancelled/returned in Phases 1-4; block editing confirmed fields directly
      const isAllowedFlow =
        /UPDATE trips SET status = 'open'/i.test(normalized) ||
        /UPDATE trips SET status = 'cancelled'/i.test(normalized) ||
        /UPDATE trips SET status = \$1, return_at = \$2/i.test(normalized);
      if (!isAllowedFlow) {
        throw new Error("Confirmed trips cannot be edited directly; submit and approve a correction request instead.");
      }
    }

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
    if (/SELECT id, employee_code, name, role(?:, active)? FROM users(?:\s+ORDER BY id ASC)?$/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }
    if (/COUNT\(\*\) FILTER \(WHERE active = TRUE\)/i.test(normalized)) {
      return {
        rows: [
          {
            active_count: users.filter((u) => u.active).length,
            inactive_count: users.filter((u) => !u.active).length
          }
        ]
      };
    }

    // Sessions
    if (/INSERT INTO sessions/i.test(normalized)) {
      const [sid, user_id, expires_at] = params;
      sessions.push({ sid, user_id, expires_at });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u ON u\.id = s\.user_id/i.test(normalized)) {
      const s = sessions.find((row) => row.sid === params[0]);
      if (!s) return { rows: [] };
      const u = users.find((usr) => usr.id === s.user_id);
      if (!u) return { rows: [] };
      return {
        rows: [
          {
            sid: s.sid,
            expires_at: s.expires_at,
            id: u.id,
            employee_code: u.employee_code,
            name: u.name,
            username: u.username,
            role: u.role,
            phone: u.phone,
            active: u.active
          }
        ]
      };
    }
    if (/DELETE FROM sessions WHERE sid = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.sid !== params[0]);
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE user_id = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.user_id !== params[0]);
      return { rows: [] };
    }

    // Fingerprint templates
    if (/SELECT id FROM fingerprint_templates WHERE user_id = \$1 AND finger_position = \$2/i.test(normalized)) {
      const row = templates.find((t) => t.user_id === Number(params[0]) && t.finger_position === params[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/INSERT INTO fingerprint_templates/i.test(normalized)) {
      const [user_id, finger_position, template_hash, enrolled_by, is_simulated] = params;
      templates = templates.filter((t) => !(t.user_id === user_id && t.finger_position === finger_position));
      const row = {
        id: nextTemplateId++,
        user_id,
        finger_position,
        template_hash,
        enrolled_by,
        enrolled_at: new Date().toISOString(),
        is_simulated: Boolean(is_simulated)
      };
      templates.push(row);
      return { rows: [row] };
    }
    if (/SELECT finger_position.* FROM fingerprint_templates WHERE user_id = \$1/i.test(normalized)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/SELECT user_id, finger_position FROM fingerprint_templates/i.test(normalized)) {
      return { rows: templates };
    }

    // Audit log
    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const id = nextAuditId++;
      const row = {
        id,
        entry_code: `AUD-${String(id).padStart(4, "0")}`,
        time: new Date().toISOString(),
        actor,
        actor_id,
        actor_role,
        action,
        entity,
        old_value,
        new_value,
        summary
      };
      auditLog.push(row);
      return { rows: [row] };
    }
    if (/FROM audit_log ORDER BY time DESC, id DESC/i.test(normalized)) {
      return { rows: [...auditLog].sort((a, b) => b.id - a.id) };
    }
    if (/SELECT COUNT\(\*\)::int AS audit_count FROM audit_log/i.test(normalized)) {
      return { rows: [{ audit_count: auditLog.length }] };
    }

    // Stock ledger
    if (/SELECT \* FROM stock_ledger_entries WHERE id = \$1/i.test(normalized)) {
      const found = stockLedger.find((r) => r.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM stock_ledger_entries WHERE LOWER\(transaction_id\) = LOWER\(\$1\)/i.test(normalized)) {
      const found = stockLedger.find((r) => r.transaction_id.toLowerCase() === String(params[0] || "").toLowerCase());
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM stock_ledger_entries$/i.test(normalized)) {
      return { rows: [...stockLedger] };
    }
    if (/SELECT id, transaction_id FROM stock_ledger_entries/i.test(normalized)) {
      return { rows: stockLedger.map((r) => ({ id: r.id, transaction_id: r.transaction_id })) };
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
      return { rows: [...stockLedger].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO stock_ledger_entries/i.test(normalized)) {
      let movement_type, cylinder_status, from_category, to_category, quantity, occurred_at, related_employee_id, related_trip_id, recorded_by, audit_ref, count_id, entry_kind = "normal", reverses_entry_id = null, correction_request_id = null, notes, idempotency_key;
      if (params.length >= 16) {
        [
          movement_type,
          cylinder_status,
          from_category,
          to_category,
          quantity,
          occurred_at,
          related_employee_id,
          related_trip_id,
          recorded_by,
          audit_ref,
          count_id,
          entry_kind,
          reverses_entry_id,
          correction_request_id,
          notes,
          idempotency_key
        ] = params;
      } else {
        [
          movement_type,
          cylinder_status,
          from_category,
          to_category,
          quantity,
          occurred_at,
          related_employee_id,
          related_trip_id,
          recorded_by,
          audit_ref,
          count_id,
          notes,
          idempotency_key
        ] = params;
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
        reverses_entry_id: reverses_entry_id || null,
        correction_request_id: correction_request_id || null,
        notes,
        idempotency_key,
        created_at: new Date().toISOString()
      };
      stockLedger.push(row);
      return { rows: [row] };
    }

    // Physical counts
    if (/SELECT id, count_code, count_type, count_date, corrected_after_close FROM physical_stock_counts WHERE count_type = 'closing'/i.test(normalized)) {
      return { rows: physicalCounts.filter((c) => c.count_type === "closing") };
    }
    if (/FROM physical_stock_counts WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = physicalCounts.find((c) => c.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM physical_stock_counts ORDER BY count_date DESC/i.test(normalized)) {
      return { rows: [...physicalCounts].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO physical_stock_counts/i.test(normalized)) {
      const [
        count_type,
        count_date,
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
        idempotency_key
      ] = params;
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
    if (/UPDATE physical_stock_counts SET corrected_after_close = TRUE/i.test(normalized)) {
      const target = physicalCounts.find((c) => c.id === Number(params[0]));
      if (target) {
        target.corrected_after_close = true;
        target.last_corrected_after_close_at = new Date().toISOString();
      }
      return { rows: target ? [target] : [] };
    }

    // Trips
    if (/SELECT id, trip_code, delivery_agent_id, status, full_dispatched FROM trips WHERE status IN/i.test(normalized)) {
      return { rows: trips.filter((t) => t.status === "pending" || t.status === "open") };
    }
    if (/SELECT id, trip_code, status FROM trips WHERE delivery_agent_id = \$1 AND status IN/i.test(normalized)) {
      return { rows: trips.filter((t) => t.delivery_agent_id === Number(params[0]) && (t.status === "pending" || t.status === "open")) };
    }
    if (/SELECT \* FROM trips WHERE status IN \('open', 'returned', 'returned_with_exception'\)/i.test(normalized)) {
      return { rows: trips.filter((t) => ["open", "returned", "returned_with_exception"].includes(t.status)).sort((a, b) => b.id - a.id) };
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
    if (/SELECT \* FROM trips WHERE LOWER\(trip_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const found = trips.find((t) => t.trip_code.toLowerCase() === String(params[0] || "").toLowerCase());
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trips ORDER BY/i.test(normalized)) {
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
        correction_count: 0,
        last_corrected_at: null,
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
    if (/UPDATE trips SET full_dispatched = \$1, full_returned_undelivered = \$2/i.test(normalized)) {
      const [full_dispatched, full_returned_undelivered, empty_returned, delivered_count, status, dispatch_ledger_entry_id, return_full_ledger_entry_id, return_empty_ledger_entry_id, id] = params;
      const t = trips.find((row) => row.id === Number(id));
      t.full_dispatched = full_dispatched;
      t.full_returned_undelivered = full_returned_undelivered;
      t.empty_returned = empty_returned;
      t.delivered_count = delivered_count;
      t.status = status;
      t.dispatch_ledger_entry_id = dispatch_ledger_entry_id;
      t.return_full_ledger_entry_id = return_full_ledger_entry_id;
      t.return_empty_ledger_entry_id = return_empty_ledger_entry_id;
      t.is_corrected = true;
      t.correction_count = Number(t.correction_count || 0) + 1;
      t.last_corrected_at = new Date().toISOString();
      return { rows: [t] };
    }

    // Correction requests & trip revisions
    if (/SELECT COUNT\(\*\)::int AS pending_count FROM correction_requests WHERE status = 'pending'/i.test(normalized)) {
      return { rows: [{ pending_count: correctionRequests.filter((c) => c.status === "pending").length }] };
    }
    if (/SELECT target_type, target_id, request_code FROM correction_requests WHERE status = 'pending'/i.test(normalized)) {
      return { rows: correctionRequests.filter((c) => c.status === "pending") };
    }
    if (/SELECT \* FROM correction_requests WHERE id = \$1/i.test(normalized)) {
      const found = correctionRequests.find((c) => c.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM correction_requests WHERE LOWER\(request_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const found = correctionRequests.find((c) => c.request_code.toLowerCase() === String(params[0] || "").toLowerCase());
      return { rows: found ? [found] : [] };
    }
    if (/FROM correction_requests WHERE target_type = 'trip' AND target_id = \$1 AND status = 'pending'/i.test(normalized)) {
      const found = correctionRequests.find((c) => c.target_type === "trip" && c.target_id === Number(params[0]) && c.status === "pending");
      return { rows: found ? [found] : [] };
    }
    if (/FROM correction_requests WHERE target_type = \$1 AND target_id = \$2 AND status = 'pending'/i.test(normalized)) {
      const found = correctionRequests.find((c) => c.target_type === params[0] && c.target_id === Number(params[1]) && c.status === "pending");
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM correction_requests ORDER BY requested_at DESC/i.test(normalized)) {
      return { rows: [...correctionRequests].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO correction_requests/i.test(normalized)) {
      const [target_type, target_id, target_code, field_name, original_value, proposed_value, reason, requested_by] = params;
      const id = nextCorrectionId++;
      const row = {
        id,
        request_code: `COR-${String(id).padStart(4, "0")}`,
        target_type,
        target_id,
        target_code,
        field_name,
        original_value,
        proposed_value,
        reason,
        requested_by,
        requested_at: new Date().toISOString(),
        status: "pending",
        reviewed_by: null,
        reviewed_at: null,
        review_comment: "",
        reversing_ledger_entry_id: null,
        replacement_ledger_entry_id: null
      };
      correctionRequests.push(row);
      return { rows: [row] };
    }
    if (/UPDATE correction_requests SET status = 'approved'/i.test(normalized)) {
      const [reviewed_by, review_comment, reversing_ledger_entry_id, replacement_ledger_entry_id, id] = params;
      const r = correctionRequests.find((c) => c.id === Number(id));
      r.status = "approved";
      r.reviewed_by = reviewed_by;
      r.reviewed_at = new Date().toISOString();
      r.review_comment = review_comment;
      r.reversing_ledger_entry_id = reversing_ledger_entry_id;
      r.replacement_ledger_entry_id = replacement_ledger_entry_id;
      return { rows: [r] };
    }
    if (/UPDATE correction_requests SET status = 'rejected'/i.test(normalized)) {
      const [reviewed_by, review_comment, id] = params;
      const r = correctionRequests.find((c) => c.id === Number(id));
      r.status = "rejected";
      r.reviewed_by = reviewed_by;
      r.reviewed_at = new Date().toISOString();
      r.review_comment = review_comment;
      return { rows: [r] };
    }
    if (/FROM trip_revisions WHERE trip_id = \$1/i.test(normalized)) {
      return { rows: tripRevisions.filter((r) => r.trip_id === Number(params[0])).sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO trip_revisions/i.test(normalized)) {
      const [trip_id, correction_request_id, field_name, old_value, new_value, old_delivered_count, new_delivered_count, old_status, new_status, reversing_transaction_id, replacement_transaction_id, requested_by, approved_by, reason, review_comment] = params;
      const id = nextRevisionId++;
      const row = {
        id,
        trip_id,
        correction_request_id,
        field_name,
        old_value,
        new_value,
        old_delivered_count,
        new_delivered_count,
        old_status,
        new_status,
        reversing_transaction_id,
        replacement_transaction_id,
        requested_by,
        approved_by,
        reason,
        review_comment,
        applied_at: new Date().toISOString()
      };
      tripRevisions.push(row);
      return { rows: [row] };
    }

    throw new Error(`Unhandled in-memory SQL in Phase 5 test: ${normalized}`);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Phase 5: Correction Requests, Immutable Confirmed Records, and Audit Timeline", () => {
  let pool;
  let app;
  let adminSession;
  let godownMgrSession;
  let godownSession;
  let officeSession;
  let delivery1Session;
  let delivery2Session;
  let driverSession;
  let agent1;
  let agent2;
  let trip1;
  let trip2;
  let openingEntry;

  before(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pool = createPool(process.env.TEST_DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE trip_revisions, correction_requests, trips, stock_ledger_entries, physical_stock_counts, sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createPhase5InMemoryPool();
    }

    const baseConfig = {
      port: 0,
      sessionSecret: "test-session-secret-phase5-k9v2p4",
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
    const adminLogin = await adminSession.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    assert.equal(adminLogin.status, 200);

    await adminSession.post("/api/users").send({ name: "Prakash Reddy", username: "gm1", password: "GmPassword1", role: "godown_manager" });
    await adminSession.post("/api/users").send({ name: "Mohan Rao", username: "godown1", password: "GodownPassword1", role: "godown" });
    await adminSession.post("/api/users").send({ name: "Lakshmi Narayana", username: "office1", password: "OfficePassword1", role: "office" });
    const a1 = await adminSession.post("/api/users").send({ name: "Ramesh Kumar", username: "delivery1", password: "DeliveryPassword1", role: "delivery" });
    const a2 = await adminSession.post("/api/users").send({ name: "Suresh Babu", username: "delivery2", password: "DeliveryPassword2", role: "delivery" });
    await adminSession.post("/api/users").send({ name: "Srinivasulu", username: "driver1", password: "DriverPassword1", role: "driver" });

    assert.equal(a1.status, 201);
    assert.equal(a2.status, 201);
    agent1 = a1.body.employee;
    agent2 = a2.body.employee;

    for (const emp of [agent1, agent2]) {
      const fRes = await adminSession.post(`/api/employees/${emp.id}/fingers`).send({
        fingerPosition: "thumb",
        outcome: "success"
      });
      assert.equal(fRes.status, 201);
    }

    godownMgrSession = request.agent(app);
    await godownMgrSession.post("/api/auth/login").send({ username: "gm1", password: "GmPassword1" });

    godownSession = request.agent(app);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });

    officeSession = request.agent(app);
    await officeSession.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });

    delivery1Session = request.agent(app);
    await delivery1Session.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });

    delivery2Session = request.agent(app);
    await delivery2Session.post("/api/auth/login").send({ username: "delivery2", password: "DeliveryPassword2" });

    driverSession = request.agent(app);
    await driverSession.post("/api/auth/login").send({ username: "driver1", password: "DriverPassword1" });

    // Seed 20 opening full cylinders, confirm Trip 1 for agent1 (6 out, 2 back, 4 empties -> delivered=4)
    const openRes = await adminSession.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "full",
      quantity: 20,
      notes: "Go-live opening stock",
      idempotencyKey: "p5-open-20"
    });
    assert.equal(openRes.status, 201);
    openingEntry = openRes.body.entry;

    const p1 = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent1.id,
      fullDispatched: 6,
      idempotencyKey: "p5-t1-disp"
    });
    const c1 = await godownSession.post(`/api/trips/${p1.body.trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: "p5-t1-conf"
    });
    assert.equal(c1.status, 200);
    const r1 = await godownSession.post(`/api/trips/${p1.body.trip.id}/confirm-return`).send({
      fullReturnedUndelivered: 2,
      emptyReturned: 4,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: "p5-t1-ret"
    });
    assert.equal(r1.status, 200);
    trip1 = r1.body.trip;

    // Confirm Trip 2 for agent2 (5 out, open trip)
    const p2 = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent2.id,
      fullDispatched: 5,
      idempotencyKey: "p5-t2-disp"
    });
    const c2 = await godownSession.post(`/api/trips/${p2.body.trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent2.employeeCode,
      outcome: "success",
      idempotencyKey: "p5-t2-conf"
    });
    assert.equal(c2.status, 200);
    trip2 = c2.body.trip;
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("blocks direct edits on confirmed trips & ledger entries for ALL roles (403) and enforces DB immutability triggers", async () => {
    for (const session of [adminSession, godownMgrSession, godownSession, officeSession]) {
      assert.equal((await session.put(`/api/trips/${trip1.id}`).send({ fullDispatched: 9 })).status, 403);
      assert.equal((await session.patch(`/api/trips/${trip1.id}`).send({ emptyReturned: 3 })).status, 403);
      assert.equal((await session.delete(`/api/trips/${trip1.id}`)).status, 403);
      assert.equal((await session.put(`/api/stock/ledger/${openingEntry.id}`).send({ quantity: 25 })).status, 403);
      assert.equal((await session.patch(`/api/stock/ledger/${openingEntry.id}`).send({ quantity: 25 })).status, 403);
      assert.equal((await session.delete(`/api/stock/ledger/${openingEntry.id}`)).status, 403);
      assert.equal((await session.put(`/api/stock/movements/${openingEntry.id}`).send({ quantity: 25 })).status, 403);
    }

    await assert.rejects(
      async () => pool.query("UPDATE trips SET full_dispatched = 99 WHERE id = $1", [trip1.id]),
      /correction/i
    );
    await assert.rejects(
      async () => pool.query("UPDATE stock_ledger_entries SET quantity = 99 WHERE id = $1", [openingEntry.id]),
      /append-only/i
    );
  });

  it("enforces Phase 5 RBAC: office is read-only & can submit corrections, delivery sees/reports own trips only, drivers get 403", async () => {
    // Driver has no access
    assert.equal((await driverSession.get("/pages/corrections.html")).status, 403);
    assert.equal((await driverSession.get("/api/corrections")).status, 403);
    assert.equal((await driverSession.get("/api/trips")).status, 403);
    assert.equal((await driverSession.get("/api/stock/balances")).status, 403);

    // Office staff has read-only access to trips, stock balances, stock ledger, and trip detail
    assert.equal((await officeSession.get("/pages/trips.html")).status, 200);
    assert.equal((await officeSession.get("/pages/trip-detail.html")).status, 200);
    assert.equal((await officeSession.get("/pages/stock.html")).status, 200);
    assert.equal((await officeSession.get("/pages/stock-ledger.html")).status, 200);
    assert.equal((await officeSession.get("/pages/corrections.html")).status, 200);
    assert.equal((await officeSession.get("/api/trips")).status, 200);
    assert.equal((await officeSession.get(`/api/trips/${trip1.id}`)).status, 200);
    assert.equal((await officeSession.get("/api/stock/balances")).status, 200);
    assert.equal((await officeSession.get("/api/stock/ledger")).status, 200);

    // Office staff cannot mutate stock, counts, dispatches, returns, or approve/reject
    assert.equal((await officeSession.post("/api/stock/movements").send({ movementType: "plant_full_receipt", quantity: 1 })).status, 403);
    assert.equal((await officeSession.post("/api/stock/counts").send({ countType: "closing", physicalFull: 10, physicalEmpty: 4, physicalDamaged: 0 })).status, 403);
    assert.equal((await officeSession.post("/api/trips/dispatch-pending").send({ deliveryAgentId: agent1.id, fullDispatched: 2 })).status, 403);

    // Delivery staff can submit corrections only for their own trips (403 on other agent's trip or stock ledger)
    const crossAgentAttempt = await delivery1Session.post("/api/corrections").send({
      targetType: "trip",
      targetId: trip2.id,
      fieldName: "full_dispatched",
      proposedValue: 4,
      reason: "Attempt on another agent trip"
    });
    assert.equal(crossAgentAttempt.status, 403);

    const ledgerAttempt = await delivery1Session.post("/api/corrections").send({
      targetType: "stock_ledger",
      targetId: openingEntry.id,
      fieldName: "quantity",
      proposedValue: 22,
      reason: "Delivery should not edit standalone stock"
    });
    assert.equal(ledgerAttempt.status, 403);

    // Delivery staff can view only own targets
    const d1Targets = await delivery1Session.get("/api/corrections/targets");
    assert.equal(d1Targets.status, 200);
    assert.ok(d1Targets.body.trips.some((t) => t.id === trip1.id));
    assert.ok(!d1Targets.body.trips.some((t) => t.id === trip2.id));
    assert.equal(d1Targets.body.ledgerEntries.length, 0);
  });

  it("keeps original unchanged while pending, allows only one pending request per record, blocks non-admin approval (403), and changes nothing on rejection", async () => {
    // Before: full=11 (20 - 6 + 2 - 5), with_agents=5, empty=4
    const beforeBal = (await godownSession.get("/api/stock/balances")).body.balances;
    assert.equal(beforeBal.full, 11);
    assert.equal(beforeBal.empty, 4);
    assert.equal(beforeBal.with_agents, 5);

    // Office staff submits correction on Trip 1 emptyReturned (4 -> 3)
    const createRes = await officeSession.post("/api/corrections").send({
      targetType: "trip",
      targetId: trip1.id,
      fieldName: "empty_returned",
      proposedValue: 3,
      reason: "Physical tally showed 3 empties not 4"
    });
    assert.equal(createRes.status, 201);
    const req1 = createRes.body.request;
    assert.equal(req1.status, "pending");
    assert.equal(req1.originalValue, 4);
    assert.equal(req1.proposedValue, 3);

    // Original trip & balances remain completely unchanged while pending
    const detailWhilePending = await officeSession.get(`/api/trips/${trip1.id}`);
    assert.equal(detailWhilePending.body.trip.emptyReturned, 4);
    assert.equal(detailWhilePending.body.trip.status, "returned");
    assert.equal(detailWhilePending.body.trip.isCorrected, false);
    assert.ok(detailWhilePending.body.pendingCorrection);
    const balWhilePending = (await officeSession.get("/api/stock/balances")).body.balances;
    assert.equal(balWhilePending.empty, 4);

    // Duplicate pending request on same record returns 409 Conflict
    const dupRes = await godownMgrSession.post("/api/corrections").send({
      targetType: "trip",
      targetId: trip1.id,
      fieldName: "full_returned_undelivered",
      proposedValue: 1,
      reason: "Second request while first is pending"
    });
    assert.equal(dupRes.status, 409);

    // Non-admins cannot approve or reject (403)
    assert.equal((await officeSession.post(`/api/corrections/${req1.id}/approve`).send({ comment: "self approve" })).status, 403);
    assert.equal((await godownMgrSession.post(`/api/corrections/${req1.id}/approve`).send({ comment: "mgr approve" })).status, 403);
    assert.equal((await delivery1Session.post(`/api/corrections/${req1.id}/reject`).send({ comment: "reject" })).status, 403);

    // Dashboard shows pending correction count = 1 for admin
    const dashBeforeReject = await adminSession.get("/api/dashboard");
    assert.equal(dashBeforeReject.status, 200);
    assert.equal(dashBeforeReject.body.stats.pendingCorrectionsCount, 1);

    // Admin rejects with comment -> original stays untouched, request stays in history
    const rejectRes = await adminSession.post(`/api/corrections/${req1.id}/reject`).send({
      comment: "Recounted dock; 4 empties verified"
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.request.status, "rejected");

    const afterRejectTrip = (await adminSession.get(`/api/trips/${trip1.id}`)).body.trip;
    assert.equal(afterRejectTrip.emptyReturned, 4);
    assert.equal(afterRejectTrip.isCorrected, false);
    assert.equal((await adminSession.get("/api/stock/balances")).body.balances.empty, 4);
  });

  it("blocks a correction that would make any stock category balance negative", async () => {
    // Currently empty = 4, full = 11. Suppose someone requests reducing opening full stock from 20 -> 5 (would drop full by 15 -> 11 - 15 = -4!)
    const negReq = await godownMgrSession.post("/api/corrections").send({
      targetType: "stock_ledger",
      targetId: openingEntry.id,
      fieldName: "quantity",
      proposedValue: 5,
      reason: "Testing negative balance guard"
    });
    assert.equal(negReq.status, 201);

    const approveBlocked = await adminSession.post(`/api/corrections/${negReq.body.request.id}/approve`).send({
      comment: "Should fail"
    });
    assert.equal(approveBlocked.status, 400);
    assert.match(approveBlocked.body.error, /negative/i);

    // Reject this invalid test request to keep queue clean
    await adminSession.post(`/api/corrections/${negReq.body.request.id}/reject`).send({
      comment: "Blocked due to negative balance"
    });
  });

  it("writes reversing + replacement ledger entries on approval, flags closing count corrected after close without altering count figures, and supports admin-initiated corrections", async () => {
    const todayIst = toIstDateString();

    // First record a closing physical count for today matching current balances (full=11, empty=4, damaged=0)
    const closeRes = await godownMgrSession.post("/api/stock/counts").send({
      countType: "closing",
      countDate: todayIst,
      physicalFull: 11,
      physicalEmpty: 4,
      physicalDamaged: 0,
      notes: "End-of-day closing count before correction",
      idempotencyKey: "p5-close-1"
    });
    assert.equal(closeRes.status, 201);
    assert.equal(closeRes.body.count.status, "matched");

    // Delivery agent1 submits a correction on own Trip 1: emptyReturned 4 -> 3 (delivered was 4, so trip flips to returned_with_exception!)
    const d1Req = await delivery1Session.post("/api/corrections").send({
      targetType: "trip",
      targetId: trip1.id,
      fieldName: "empty_returned",
      proposedValue: 3,
      reason: "Customer kept 1 empty cylinder behind"
    });
    assert.equal(d1Req.status, 201);

    // Admin approves
    const approveRes = await adminSession.post(`/api/corrections/${d1Req.body.request.id}/approve`).send({
      comment: "Verified empty register; 3 returned"
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.reversingEntry.entryKind, "reversal");
    assert.equal(approveRes.body.replacementEntry.entryKind, "replacement");
    assert.equal(approveRes.body.reversingEntry.quantity, 4);
    assert.equal(approveRes.body.replacementEntry.quantity, 3);
    assert.equal(approveRes.body.balances.empty, 3);
    assert.equal(approveRes.body.balances.with_agents, 6); // 5 from open trip2 + 1 short empty on trip1
    assert.equal(approveRes.body.trip.emptyReturned, 3);
    assert.equal(approveRes.body.trip.status, "returned_with_exception");
    assert.equal(approveRes.body.trip.isCorrected, true);
    assert.ok(approveRes.body.flaggedClosingCounts.length >= 1);

    // Verify Trip Detail exposes revisions history & ledger entries include reversal + replacement (never edited!)
    const detailAfter = await officeSession.get(`/api/trips/${trip1.id}`);
    assert.equal(detailAfter.status, 200);
    assert.equal(detailAfter.body.trip.isCorrected, true);
    assert.equal(detailAfter.body.revisions.length, 1);
    assert.equal(detailAfter.body.revisions[0].oldValue, 4);
    assert.equal(detailAfter.body.revisions[0].newValue, 3);
    assert.ok(detailAfter.body.ledgerEntries.some((e) => e.entryKind === "reversal" && e.quantity === 4));
    assert.ok(detailAfter.body.ledgerEntries.some((e) => e.entryKind === "replacement" && e.quantity === 3));

    // Verify closing count preserved stored figures (11/4/0) AND is flagged correctedAfterClose with recomputed diff
    const countsAfter = await godownMgrSession.get(`/api/stock/counts?date=${todayIst}`);
    assert.equal(countsAfter.status, 200);
    const closingAfter = countsAfter.body.counts.find((c) => c.id === closeRes.body.count.id);
    assert.equal(closingAfter.physicalEmpty, 4);
    assert.equal(closingAfter.systemEmpty, 4);
    assert.equal(closingAfter.discrepancyEmpty, 0);
    assert.equal(closingAfter.correctedAfterClose, true);
    assert.equal(closingAfter.recomputedSystemEmpty, 3);
    assert.equal(closingAfter.recomputedDiscrepancyEmpty, 1);

    // Admin-initiated correction goes through the exact same mechanism (submitted & approved by admin)
    const adminCorr = await adminSession.post("/api/corrections").send({
      targetType: "trip",
      targetId: trip2.id,
      fieldName: "full_dispatched",
      proposedValue: 4,
      reason: "One cylinder unloaded back at gate",
      approveImmediately: true,
      reviewComment: "Admin-initiated same-day correction"
    });
    assert.equal(adminCorr.status, 200);
    assert.equal(adminCorr.body.request.status, "approved");
    assert.equal(adminCorr.body.request.requestedByName, "Rajesh Kumar");
    assert.equal(adminCorr.body.request.reviewedByName, "Rajesh Kumar");
    assert.equal(adminCorr.body.trip.fullDispatched, 4);
    assert.equal(adminCorr.body.balances.full, 12); // was 11, dispatched 4 instead of 5 -> 12

    // Audit log filterable by person, type, entity and contains correction history
    const auditRes = await adminSession.get("/api/audit-log?type=correction_approved&person=Rajesh");
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.body.entries.length >= 2);
  });
});
