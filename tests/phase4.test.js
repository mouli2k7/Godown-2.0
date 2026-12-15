const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function createPhase4InMemoryPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAuditId = 1;
  let nextLedgerId = 1;
  let nextTripId = 1;
  let users = [];
  let sessions = [];
  let templates = [];
  let auditLog = [];
  let stockLedger = [];
  let trips = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextTemplateId,
        nextAuditId,
        nextLedgerId,
        nextTripId,
        users,
        sessions,
        templates,
        auditLog,
        stockLedger,
        trips
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextTemplateId = s.nextTemplateId;
    nextAuditId = s.nextAuditId;
    nextLedgerId = s.nextLedgerId;
    nextTripId = s.nextTripId;
    users = s.users;
    sessions = s.sessions;
    templates = s.templates;
    auditLog = s.auditLog;
    stockLedger = s.stockLedger;
    trips = s.trips;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) { snapshot = cloneState(); return { rows: [] }; }
    if (/^COMMIT$/i.test(normalized)) { snapshot = null; return { rows: [] }; }
    if (/^ROLLBACK$/i.test(normalized)) { if (snapshot) restoreState(snapshot); snapshot = null; return { rows: [] }; }
    if (/pg_advisory_xact_lock/i.test(normalized)) { return { rows: [{ pg_advisory_xact_lock: "" }] }; }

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
    if (/SELECT .+ FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target || u.employee_code.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE role = 'delivery' AND active = TRUE/i.test(normalized)) {
      return { rows: users.filter((u) => u.role === "delivery" && u.active) };
    }
    if (/SELECT .+ FROM users WHERE active = TRUE/i.test(normalized)) {
      return { rows: users.filter((u) => u.active) };
    }
    if (/SELECT .+ FROM users WHERE id = \$1/i.test(normalized)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users(?:\s+ORDER BY id ASC)?$/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }

    if (/INSERT INTO sessions/i.test(normalized)) {
      const [sid, user_id, expires_at] = params;
      sessions.push({ sid, user_id, expires_at });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u/i.test(normalized)) {
      const sid = params[0];
      const session = sessions.find((s) => s.sid === sid && new Date(s.expires_at).getTime() > Date.now());
      if (!session) return { rows: [] };
      const user = users.find((u) => u.id === session.user_id && u.active);
      return { rows: user ? [user] : [] };
    }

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

    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const id = nextAuditId++;
      const row = { id, entry_code: `AUD-${String(id).padStart(4, "0")}`, time: new Date().toISOString(), actor, actor_id, actor_role, action, entity, old_value, new_value, summary };
      auditLog.push(row);
      return { rows: [row] };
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
    if (/FROM trip_revisions/i.test(normalized)) {
      return { rows: [] };
    }
    if (/FROM correction_requests/i.test(normalized)) {
      return { rows: [] };
    }
    if (/SELECT movement_type, quantity, occurred_at FROM stock_ledger_entries/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = stockLedger.find((r) => r.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM stock_ledger_entries ORDER BY/i.test(normalized)) {
      return { rows: [...stockLedger] };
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
        entry_kind,
        reverses_entry_id,
        correction_request_id,
        notes,
        idempotency_key,
        created_at: new Date().toISOString()
      };
      stockLedger.push(row);
      return { rows: [row] };
    }

    if (/SELECT id, trip_code, delivery_agent_id, status, full_dispatched FROM trips WHERE status IN/i.test(normalized)) {
      return { rows: trips.filter((t) => t.status === "pending" || t.status === "open") };
    }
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
    if (/SELECT \* FROM trips WHERE LOWER\(trip_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const found = trips.find((t) => t.trip_code.toLowerCase() === target);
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
    if (/UPDATE trips SET status = 'cancelled'/i.test(normalized)) {
      const t = trips.find((row) => row.id === Number(params[0]));
      t.status = "cancelled";
      t.dispatch_confirmation_status = "cancelled";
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

    throw new Error(`Unhandled in-memory SQL in Phase 4 test: ${normalized}`);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Phase 4: Delivery Trips and Fingerprint Confirmation", () => {
  let pool;
  let simApp;
  let noneApp;
  let agent1;
  let agent2;

  before(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL || "";
    if (testDbUrl) {
      pool = createPool(testDbUrl);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE trips, stock_ledger_entries, physical_stock_counts, sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createPhase4InMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });

    const baseCfg = {
      sessionSecret: "test-secret-key-phase4-trips",
      cookieName: "hpg_sid",
      sessionTtlMs: 12 * 60 * 60 * 1000,
      isProduction: false
    };

    simApp = createApp({
      pool,
      config: { ...baseCfg, scannerMode: "simulator" },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });
    noneApp = createApp({
      pool,
      config: { ...baseCfg, scannerMode: "none" },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });

    const adminAgent = request.agent(simApp);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    await adminAgent.post("/api/users").send({ name: "Prakash Reddy", username: "godownmgr", password: "ManagerPassword1", role: "godown_manager" });
    await adminAgent.post("/api/users").send({ name: "Mohan Rao", username: "godown1", password: "GodownPassword1", role: "godown" });
    await adminAgent.post("/api/users").send({ name: "Lakshmi Narayana", username: "office1", password: "OfficePassword1", role: "office" });
    await adminAgent.post("/api/users").send({ name: "Srinivasulu G", username: "driver1", password: "DriverPassword1", role: "driver" });

    agent1 = (await adminAgent.post("/api/users").send({ name: "Ramesh Kumar", username: "delivery1", password: "DeliveryPassword1", role: "delivery" })).body.employee;
    agent2 = (await adminAgent.post("/api/users").send({ name: "Suresh Babu", username: "delivery2", password: "DeliveryPassword1", role: "delivery" })).body.employee;

    // Enroll fingerprints for both agents in simulator mode
    await adminAgent.post(`/api/employees/${agent1.id}/fingers`).send({ fingerPosition: "thumb", outcome: "success" });
    await adminAgent.post(`/api/employees/${agent2.id}/fingers`).send({ fingerPosition: "thumb", outcome: "success" });

    // Admin go-live opening stock: 30 full cylinders
    await adminAgent.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "full",
      quantity: 30,
      notes: "Phase 4 test opening stock"
    });
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces role permissions (403 for wrong roles, delivery sees only own trips)", async () => {
    const officeSession = request.agent(simApp);
    await officeSession.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });
    // Phase 5 grants office read-only trips access (403 on dispatch/return mutations)
    assert.equal((await officeSession.get("/api/trips")).status, 200);
    assert.equal((await officeSession.get("/pages/dispatch.html")).status, 403);
    assert.equal((await officeSession.get("/pages/return.html")).status, 403);
    assert.equal((await officeSession.get("/pages/trips.html")).status, 200);
    assert.equal((await officeSession.post("/api/trips/dispatch-pending").send({ deliveryAgentId: agent1.id, fullDispatched: 5 })).status, 403);

    const driverSession = request.agent(simApp);
    await driverSession.post("/api/auth/login").send({ username: "driver1", password: "DriverPassword1" });
    assert.equal((await driverSession.get("/api/trips")).status, 403);

    const deliverySession = request.agent(simApp);
    await deliverySession.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });
    assert.equal((await deliverySession.get("/pages/dispatch.html")).status, 403);
    assert.equal((await deliverySession.get("/pages/return.html")).status, 403);
    assert.equal((await deliverySession.post("/api/trips/dispatch-pending").send({ deliveryAgentId: agent1.id, fullDispatched: 5 })).status, 403);
    assert.equal((await deliverySession.get("/pages/trips.html")).status, 200);
    assert.equal((await deliverySession.get(`/api/trips?agentId=${agent2.id}`)).status, 403);
  });

  it("keeps stock unchanged while pending, rejects wrong agent fingerprint, blocks SCANNER_MODE=none, and writes ledger only on confirmation", async () => {
    const godownSession = request.agent(simApp);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });

    const beforeBal = (await godownSession.get("/api/stock/balances")).body.balances;

    // Create pending dispatch (6 full) -> stock MUST NOT change
    const pendingRes = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent1.id,
      fullDispatched: 6,
      idempotencyKey: "p4-pending-1"
    });
    assert.equal(pendingRes.status, 201);
    const trip = pendingRes.body.trip;
    assert.equal(trip.status, "pending");

    const whilePendingBal = (await godownSession.get("/api/stock/balances")).body.balances;
    assert.equal(whilePendingBal.full, beforeBal.full);
    assert.equal(whilePendingBal.with_agents, beforeBal.with_agents);

    // Wrong agent fingerprint rejected
    const wrongAgentRes = await godownSession.post(`/api/trips/${trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent2.employeeCode,
      outcome: "success",
      idempotencyKey: "p4-confirm-wrong"
    });
    assert.equal(wrongAgentRes.status, 400);
    assert.match(wrongAgentRes.body.error, /Fingerprint does not match this agent/i);
    assert.equal((await godownSession.get("/api/stock/balances")).body.balances.full, beforeBal.full);

    // SCANNER_MODE=none blocks confirmation
    const godownNone = request.agent(noneApp);
    await godownNone.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });
    const noneRes = await godownNone.post(`/api/trips/${trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: "p4-confirm-none"
    });
    assert.equal(noneRes.status, 503);
    assert.match(noneRes.body.error, /scanner not available/i);
    assert.match(noneRes.body.error, /Not confirmed/i);
    assert.equal((await godownSession.get("/api/stock/balances")).body.balances.full, beforeBal.full);

    // Valid fingerprint confirmation writes trip + ledger atomically
    const confirmKey = "p4-confirm-valid-1";
    const confirmRes = await godownSession.post(`/api/trips/${trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: confirmKey
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.trip.status, "open");
    assert.equal(confirmRes.body.balances.full, beforeBal.full - 6);
    assert.equal(confirmRes.body.balances.with_agents, beforeBal.with_agents + 6);

    // Duplicate submit creates one entry only
    const dupRes = await godownSession.post(`/api/trips/${trip.id}/confirm-dispatch`).send({
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: confirmKey
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.duplicate, true);
    assert.equal((await godownSession.get("/api/stock/balances")).body.balances.full, beforeBal.full - 6);

    // One open trip per agent rule
    const secondActive = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent1.id,
      fullDispatched: 2
    });
    assert.equal(secondActive.status, 409);
  });

  it("rejects returned-undelivered > dispatched, calculates 6 out / 2 back -> delivered = 4, and updates stock cleanly", async () => {
    const godownSession = request.agent(simApp);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });

    const tripsRes = await godownSession.get("/api/trips?status=open");
    assert.equal(tripsRes.status, 200);
    const tripsList = tripsRes.body.trips;
    const openTrip = tripsList.find((t) => t.deliveryAgentCode === agent1.employeeCode);
    assert.ok(openTrip);

    // Reject undelivered > dispatched
    const overRes = await godownSession.post(`/api/trips/${openTrip.id}/confirm-return`).send({
      emptyReturned: 0,
      fullReturnedUndelivered: 7,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success"
    });
    assert.equal(overRes.status, 400);

    // 6 out, 2 back undelivered, 4 empties back -> delivered = 4
    const retKey = "p4-return-valid-1";
    const retRes = await godownSession.post(`/api/trips/${openTrip.id}/confirm-return`).send({
      emptyReturned: 4,
      fullReturnedUndelivered: 2,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: retKey
    });
    assert.equal(retRes.status, 200);
    assert.equal(retRes.body.trip.status, "returned");
    assert.equal(retRes.body.trip.deliveredCount, 4);
    assert.equal(retRes.body.balances.full, 26); // 30 - 6 + 2 = 26
    assert.equal(retRes.body.balances.empty, 4);
    assert.equal(retRes.body.balances.with_agents, 0);

    // Duplicate return does not double-count
    const dupRet = await godownSession.post(`/api/trips/${openTrip.id}/confirm-return`).send({
      emptyReturned: 4,
      fullReturnedUndelivered: 2,
      scannedEmployeeId: agent1.employeeCode,
      outcome: "success",
      idempotencyKey: retKey
    });
    assert.equal(dupRet.status, 200);
    assert.equal(dupRet.body.duplicate, true);
    assert.equal((await godownSession.get("/api/stock/balances")).body.balances.empty, 4);

    // Delivery agent sees own trip, gets 403 on another agent's trip
    const delivery1Session = request.agent(simApp);
    await delivery1Session.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });
    const ownTrips = (await delivery1Session.get("/api/trips")).body.trips;
    assert.equal(ownTrips.length, 1);
    assert.equal(ownTrips[0].deliveredCount, 4);

    // Another trip same day for agent1 is now allowed, and supports pending cancel + admin manual override + return exception
    const secondPending = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent1.id,
      fullDispatched: 5
    });
    assert.equal(secondPending.status, 201);
    const cancelRes = await godownSession.post(`/api/trips/${secondPending.body.trip.id}/cancel`).send({});
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.trip.status, "cancelled");

    // Create another trip for agent2, confirm via admin manual override under SCANNER_MODE=none, return with exception
    const p2 = (
      await godownSession.post("/api/trips/dispatch-pending").send({
        deliveryAgentId: agent2.id,
        fullDispatched: 3
      })
    ).body.trip;

    const adminNone = request.agent(noneApp);
    await adminNone.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    const manualDispatch = await adminNone.post(`/api/trips/${p2.id}/confirm-dispatch`).send({
      manualConfirm: true,
      manualReason: "Godown scanner cable loose"
    });
    assert.equal(manualDispatch.status, 200);
    assert.equal(manualDispatch.body.trip.dispatchVerificationMethod, "admin_manual");

    // Delivery1 cannot view Agent2's trip detail
    assert.equal((await delivery1Session.get(`/api/trips/${p2.id}`)).status, 403);

    // Return with empties != delivered without note fails; with note -> returned_with_exception
    const missingNote = await adminNone.post(`/api/trips/${p2.id}/confirm-return`).send({
      emptyReturned: 2,
      fullReturnedUndelivered: 0,
      manualConfirm: true,
      manualReason: "Admin return confirm"
    });
    assert.equal(missingNote.status, 400);

    const excReturn = await adminNone.post(`/api/trips/${p2.id}/confirm-return`).send({
      emptyReturned: 2,
      fullReturnedUndelivered: 0,
      returnExceptionNote: "1 customer promised empty tomorrow",
      manualConfirm: true,
      manualReason: "Admin return confirm"
    });
    assert.equal(excReturn.status, 200);
    assert.equal(excReturn.body.trip.status, "returned_with_exception");
    assert.equal(excReturn.body.trip.deliveredCount, 3);
  });

  it("supports sequential trips per day for the same agent, refuses a second dispatch while open, returns undelivered full to stock, and totals 9 out / 2 back -> 7 delivered", async () => {
    const adminAgent = request.agent(simApp);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    // Create a fresh delivery agent for a clean day total
    const agent3 = (
      await adminAgent.post("/api/users").send({
        name: "Kiran Varma",
        username: "delivery3",
        password: "DeliveryPassword1",
        role: "delivery"
      })
    ).body.employee;
    await adminAgent.post(`/api/employees/${agent3.id}/fingers`).send({ fingerPosition: "thumb", outcome: "success" });

    const godownSession = request.agent(simApp);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });

    const startingFull = (await godownSession.get("/api/stock/balances")).body.balances.full;

    // Trip 1: 5 full out
    const t1Pending = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent3.id,
      fullDispatched: 5,
      idempotencyKey: "seq-t1-pending"
    });
    assert.equal(t1Pending.status, 201);
    const t1Id = t1Pending.body.trip.id;

    const t1Confirm = await godownSession.post(`/api/trips/${t1Id}/confirm-dispatch`).send({
      scannedEmployeeId: agent3.employeeCode,
      outcome: "success",
      idempotencyKey: "seq-t1-confirm"
    });
    assert.equal(t1Confirm.status, 200);
    assert.equal(t1Confirm.body.balances.full, startingFull - 5);

    // Refuse second dispatch while Trip 1 is still open
    const refusedSecond = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent3.id,
      fullDispatched: 4
    });
    assert.equal(refusedSecond.status, 409);

    // Trip 1 return: 2 returned undelivered (with optional reason), 3 empties back -> 3 delivered
    const t1Return = await godownSession.post(`/api/trips/${t1Id}/confirm-return`).send({
      emptyReturned: 3,
      fullReturnedUndelivered: 2,
      undeliveredReason: "Customer not available",
      scannedEmployeeId: agent3.employeeCode,
      outcome: "success",
      idempotencyKey: "seq-t1-return"
    });
    assert.equal(t1Return.status, 200);
    assert.equal(t1Return.body.trip.deliveredCount, 3);
    assert.equal(t1Return.body.trip.undeliveredReason, "Customer not available");
    assert.equal(t1Return.body.balances.full, startingFull - 5 + 2); // -3 so far

    // Trip 2 (same day, after Trip 1 returned): 4 full out, 0 returned undelivered -> 4 delivered
    const t2Pending = await godownSession.post("/api/trips/dispatch-pending").send({
      deliveryAgentId: agent3.id,
      fullDispatched: 4,
      idempotencyKey: "seq-t2-pending"
    });
    assert.equal(t2Pending.status, 201);
    const t2Id = t2Pending.body.trip.id;

    const t2Confirm = await godownSession.post(`/api/trips/${t2Id}/confirm-dispatch`).send({
      scannedEmployeeId: agent3.employeeCode,
      outcome: "success",
      idempotencyKey: "seq-t2-confirm"
    });
    assert.equal(t2Confirm.status, 200);
    assert.equal(t2Confirm.body.balances.full, startingFull - 5 + 2 - 4); // net -7

    const t2Return = await godownSession.post(`/api/trips/${t2Id}/confirm-return`).send({
      emptyReturned: 4,
      fullReturnedUndelivered: 0,
      scannedEmployeeId: agent3.employeeCode,
      outcome: "success",
      idempotencyKey: "seq-t2-return"
    });
    assert.equal(t2Return.status, 200);
    assert.equal(t2Return.body.trip.deliveredCount, 4);
    assert.equal(t2Return.body.trip.undeliveredReason, "");

    // Verify full stock net change = -5 + 2 - 4 = -7
    const finalFull = (await godownSession.get("/api/stock/balances")).body.balances.full;
    assert.equal(finalFull - startingFull, -7);

    // Verify agent's day totals from ledger breakdown: dispatched 9, returned undelivered 2, net taken / delivered 7
    const breakdown = (await godownSession.get("/api/stock/discrepancy-breakdown")).body;
    const agentTotals = breakdown.agents.find((a) => a.employeeCode === agent3.employeeCode);
    assert.ok(agentTotals);
    assert.equal(agentTotals.dispatched, 9);
    assert.equal(agentTotals.returnedUndelivered, 2);
    assert.equal(agentTotals.dispatched - agentTotals.returnedUndelivered, 7);
    assert.equal(agentTotals.delivered, 7);
  });
});
