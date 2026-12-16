const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function createTripReqInMemoryPool() {
  let nextUserId = 1;
  let nextAuditId = 1;
  let nextLedgerId = 1;
  let nextTripId = 1;
  let nextTripReqId = 1;

  let users = [];
  let sessions = [];
  let auditLog = [];
  let stockLedger = [];
  let trips = [];
  let tripRequests = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextAuditId,
        nextLedgerId,
        nextTripId,
        nextTripReqId,
        users,
        sessions,
        auditLog,
        stockLedger,
        trips,
        tripRequests
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextAuditId = s.nextAuditId;
    nextLedgerId = s.nextLedgerId;
    nextTripId = s.nextTripId;
    nextTripReqId = s.nextTripReqId;
    users = s.users;
    sessions = s.sessions;
    auditLog = s.auditLog;
    stockLedger = s.stockLedger;
    trips = s.trips;
    tripRequests = s.tripRequests;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) { snapshot = cloneState(); return { rows: [] }; }
    if (/^COMMIT$/i.test(normalized)) { snapshot = null; return { rows: [] }; }
    if (/^ROLLBACK$/i.test(normalized)) { if (snapshot) restoreState(snapshot); snapshot = null; return { rows: [] }; }
    if (/pg_advisory_xact_lock/i.test(normalized)) { return { rows: [{ pg_advisory_xact_lock: "" }] }; }
    if (/set_config\('app\.allow_trip_correction'/i.test(normalized)) { return { rows: [{ set_config: "on" }] }; }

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

    // Audit log
    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const id = nextAuditId++;
      const row = { id, entry_code: `AUD-${String(id).padStart(4, "0")}`, time: new Date().toISOString(), actor, actor_id, actor_role, action, entity, old_value, new_value, summary };
      auditLog.push(row);
      return { rows: [row] };
    }
    if (/FROM audit_log ORDER BY time DESC, id DESC/i.test(normalized)) {
      return { rows: [...auditLog].sort((a, b) => b.id - a.id) };
    }

    // Stock ledger
    if (/SELECT (?:id, )?from_category, to_category, quantity/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/SELECT movement_type, quantity, occurred_at FROM stock_ledger_entries/i.test(normalized)) {
      return { rows: stockLedger.filter((r) => r.confirmation_status === "confirmed") };
    }
    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = stockLedger.find((r) => r.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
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

    // Trips
    if (/SELECT \* FROM trips WHERE delivery_agent_id = \$1 ORDER BY id DESC/i.test(normalized)) {
      return { rows: trips.filter((t) => t.delivery_agent_id === Number(params[0])).sort((a, b) => b.id - a.id) };
    }
    if (/SELECT \* FROM trips ORDER BY id DESC/i.test(normalized)) {
      return { rows: [...trips].sort((a, b) => b.id - a.id) };
    }
    if (/SELECT \* FROM trips WHERE id = \$1/i.test(normalized)) {
      const found = trips.find((t) => t.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/FROM trips ORDER BY/i.test(normalized)) {
      return { rows: [...trips].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO trips \( trip_code, delivery_agent_id, dispatch_at, full_dispatched/i.test(normalized)) {
      const [delivery_agent_id, dispatch_at, full_dispatched, dispatch_recorded_by, dispatch_manual_reason, dispatch_confirmed_by, dispatch_idempotency_key] = params;
      const id = nextTripId++;
      const row = {
        id,
        trip_code: `T-${String(id).padStart(4, "0")}`,
        delivery_agent_id,
        dispatch_at,
        full_dispatched,
        dispatch_recorded_by,
        dispatch_confirmation_status: "confirmed",
        dispatch_verification_method: "agent_request_approved",
        dispatch_manual_reason,
        dispatch_confirmed_by,
        dispatch_confirmed_at: dispatch_at,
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
        status: "open",
        is_corrected: false,
        created_at: new Date().toISOString()
      };
      trips.push(row);
      return { rows: [row] };
    }
    if (/UPDATE trips SET dispatch_ledger_entry_id = \$1 WHERE id = \$2/i.test(normalized)) {
      const t = trips.find((r) => r.id === Number(params[1]));
      t.dispatch_ledger_entry_id = params[0];
      return { rows: [t] };
    }
    if (/UPDATE trips SET status = \$1, return_at = \$2/i.test(normalized)) {
      const [status, return_at, empty_returned, full_returned_undelivered, delivered_count, trip_duration_minutes, return_recorded_by, return_manual_reason, return_confirmed_by, return_exception_note, return_full_ledger_entry_id, return_empty_ledger_entry_id, return_idempotency_key, id] = params;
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
      t.return_verification_method = "agent_request_approved";
      t.return_manual_reason = return_manual_reason;
      t.return_confirmed_by = return_confirmed_by;
      t.return_exception_note = return_exception_note;
      t.return_full_ledger_entry_id = return_full_ledger_entry_id;
      t.return_empty_ledger_entry_id = return_empty_ledger_entry_id;
      t.return_idempotency_key = return_idempotency_key;
      return { rows: [t] };
    }

    // Trip requests
    if (/SELECT \* FROM trip_requests WHERE id = \$1/i.test(normalized)) {
      const found = tripRequests.find((r) => r.id === Number(params[0]));
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trip_requests WHERE LOWER\(request_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const found = tripRequests.find((r) => r.request_code.toLowerCase() === target);
      return { rows: found ? [found] : [] };
    }
    if (/SELECT \* FROM trip_requests WHERE delivery_agent_id = \$1 ORDER BY id DESC/i.test(normalized)) {
      return { rows: tripRequests.filter((r) => r.delivery_agent_id === Number(params[0])).sort((a, b) => b.id - a.id) };
    }
    if (/SELECT \* FROM trip_requests ORDER BY created_at DESC/i.test(normalized)) {
      return { rows: [...tripRequests].sort((a, b) => b.id - a.id) };
    }
    if (/INSERT INTO trip_requests/i.test(normalized)) {
      const [delivery_agent_id, request_date, trip_sequence_for_day, closes_trip_id, requested_next_full, requested_prev_empty_returned, requested_prev_full_undelivered, agent_notes, idempotency_key] = params;
      const id = nextTripReqId++;
      const row = {
        id,
        request_code: `TRQ-${String(id).padStart(4, "0")}`,
        delivery_agent_id,
        request_date,
        trip_sequence_for_day,
        closes_trip_id,
        requested_next_full,
        requested_prev_empty_returned,
        requested_prev_full_undelivered,
        agent_notes,
        status: "pending",
        approved_next_full: null,
        approved_prev_empty_returned: null,
        approved_prev_full_undelivered: null,
        was_edited: false,
        reviewed_by: null,
        reviewed_at: null,
        review_note: "",
        closed_trip_id: null,
        created_trip_id: null,
        idempotency_key,
        created_at: new Date().toISOString()
      };
      tripRequests.push(row);
      return { rows: [row] };
    }
    if (/UPDATE trip_requests SET approved_next_full = \$1/i.test(normalized)) {
      const [approved_next_full, approved_prev_empty_returned, approved_prev_full_undelivered, review_note, id] = params;
      const row = tripRequests.find((r) => r.id === Number(id) && r.status === "pending");
      row.approved_next_full = approved_next_full;
      row.approved_prev_empty_returned = approved_prev_empty_returned;
      row.approved_prev_full_undelivered = approved_prev_full_undelivered;
      row.was_edited = true;
      row.review_note = review_note;
      return { rows: [row] };
    }
    if (/UPDATE trip_requests SET status = 'approved'/i.test(normalized)) {
      const [approved_next_full, approved_prev_empty_returned, approved_prev_full_undelivered, was_edited, reviewed_by, review_note, closed_trip_id, created_trip_id, id] = params;
      const row = tripRequests.find((r) => r.id === Number(id) && r.status === "pending");
      row.status = "approved";
      row.approved_next_full = approved_next_full;
      row.approved_prev_empty_returned = approved_prev_empty_returned;
      row.approved_prev_full_undelivered = approved_prev_full_undelivered;
      row.was_edited = was_edited;
      row.reviewed_by = reviewed_by;
      row.reviewed_at = new Date().toISOString();
      row.review_note = review_note;
      row.closed_trip_id = closed_trip_id;
      row.created_trip_id = created_trip_id;
      return { rows: [row] };
    }
    if (/UPDATE trip_requests SET status = 'declined'/i.test(normalized)) {
      const [reviewed_by, review_note, id] = params;
      const row = tripRequests.find((r) => r.id === Number(id) && r.status === "pending");
      row.status = "declined";
      row.reviewed_by = reviewed_by;
      row.reviewed_at = new Date().toISOString();
      row.review_note = review_note;
      return { rows: [row] };
    }

    throw new Error(`Unhandled in-memory SQL in trip-requests test: ${normalized}`);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Delivery Staff Trip Requests (1st trip, turnaround, and Godown Manager / Admin approval)", () => {
  let pool;
  let app;
  let adminSession;
  let godownMgrSession;
  let godownSession;
  let officeSession;
  let delivery1Session;
  let delivery2Session;
  let driverSession;

  before(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pool = createPool(process.env.TEST_DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE trip_requests, incoming_stock, pending_orders, trip_revisions, correction_requests, trips, stock_ledger_entries, physical_stock_counts, sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createTripReqInMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });

    app = createApp({
      pool,
      config: {
        port: 0,
        sessionSecret: "test-secret-trip-requests-r7v3m1",
        cookieName: "hpg_sid",
        sessionTtlMs: 3600 * 1000,
        isProduction: false,
        scannerMode: "simulator"
      },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });

    adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    await adminSession.post("/api/users").send({ name: "Prakash Reddy", username: "gm1", password: "GmPassword1", role: "godown_manager" });
    await adminSession.post("/api/users").send({ name: "Mohan Rao", username: "godown1", password: "GodownPassword1", role: "godown" });
    await adminSession.post("/api/users").send({ name: "Lakshmi Narayana", username: "office1", password: "OfficePassword1", role: "office" });
    await adminSession.post("/api/users").send({ name: "Ramesh Kumar", username: "delivery1", password: "DeliveryPassword1", role: "delivery" });
    await adminSession.post("/api/users").send({ name: "Suresh Babu", username: "delivery2", password: "DeliveryPassword2", role: "delivery" });
    await adminSession.post("/api/users").send({ name: "Srinivasulu", username: "driver1", password: "DriverPassword1", role: "driver" });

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

    // Seed 30 full cylinders at godown
    const openRes = await adminSession.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "full",
      quantity: 30,
      notes: "Opening full stock",
      idempotencyKey: "trq-open-30"
    });
    assert.equal(openRes.status, 201);
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces RBAC: only delivery submits, only godown_manager or admin can review/approve/edit/decline", async () => {
    assert.equal((await request(app).get("/api/trip-requests")).status, 401);

    for (const s of [godownSession, officeSession, driverSession]) {
      assert.equal((await s.get("/api/trip-requests")).status, 403);
      assert.equal((await s.post("/api/trip-requests").send({ nextFullDispatched: 5 })).status, 403);
    }
    assert.equal((await adminSession.post("/api/trip-requests").send({ nextFullDispatched: 5 })).status, 403);
    assert.equal((await godownMgrSession.post("/api/trip-requests").send({ nextFullDispatched: 5 })).status, 403);
  });

  it("handles 1st trip of the day -> godown_manager approval, then decline + re-submit + edit & admin approval on 2nd trip turnaround", async () => {
    // 1. Agent submits 1st trip of the day (5 full cylinders taken) -> pending, zero stock change
    const ctxBefore = (await delivery1Session.get("/api/trip-requests")).body.agentContext;
    assert.equal(ctxBefore.nextSequenceForDay, 1);
    assert.equal(ctxBefore.hasOpenTrip, false);

    const req1Res = await delivery1Session.post("/api/trip-requests").send({
      nextFullDispatched: 5,
      notes: "Morning route 1",
      idempotencyKey: "trq-1"
    });
    assert.equal(req1Res.status, 201);
    assert.equal(req1Res.body.request.status, "pending");
    assert.equal(req1Res.body.request.tripSequenceForDay, 1);
    assert.equal(req1Res.body.request.requestedNextFull, 5);
    assert.equal(req1Res.body.request.requestedPrevEmptyReturned, null);
    assert.equal((await godownMgrSession.get("/api/stock/balances")).body.balances.full, 30);

    // Duplicate pending request by same agent returns 409; non-reviewers get 403 on approve/edit/decline
    assert.equal((await delivery1Session.post("/api/trip-requests").send({ nextFullDispatched: 3 })).status, 409);
    for (const s of [delivery1Session, delivery2Session, godownSession, officeSession, driverSession]) {
      assert.equal((await s.post(`/api/trip-requests/${req1Res.body.request.id}/approve`).send({})).status, 403);
      assert.equal((await s.patch(`/api/trip-requests/${req1Res.body.request.id}`).send({ nextFullDispatched: 6 })).status, 403);
      assert.equal((await s.post(`/api/trip-requests/${req1Res.body.request.id}/decline`).send({})).status, 403);
    }

    // 2. Godown manager approves Trip 1 -> creates open Trip 1, full 30 -> 25, with_agents 0 -> 5
    const app1 = await godownMgrSession.post(`/api/trip-requests/${req1Res.body.request.id}/approve`).send({});
    assert.equal(app1.status, 200);
    assert.equal(app1.body.request.status, "approved");
    assert.equal(app1.body.createdTrip.fullDispatched, 5);
    assert.equal(app1.body.createdTrip.status, "open");
    assert.equal(app1.body.balances.full, 25);
    assert.equal(app1.body.balances.with_agents, 5);

    // Second review attempt (e.g. admin after godown manager already acted) returns 409
    assert.equal((await adminSession.post(`/api/trip-requests/${req1Res.body.request.id}/approve`).send({})).status, 409);

    // 3. For 2nd trip while Trip 1 is open: omitting empties/full brought back returns 400
    const ctxMid = (await delivery1Session.get("/api/trip-requests")).body.agentContext;
    assert.equal(ctxMid.hasOpenTrip, true);
    assert.equal(ctxMid.nextSequenceForDay, 2);

    const missingReturnRes = await delivery1Session.post("/api/trip-requests").send({
      nextFullDispatched: 4,
      idempotencyKey: "trq-missing-ret"
    });
    assert.equal(missingReturnRes.status, 400);

    // Submitting Trip 2 turnaround -> godown_manager declines -> nothing changes
    const reqDeclined = await delivery1Session.post("/api/trip-requests").send({
      prevEmptyReturned: 3,
      prevFullReturnedUndelivered: 2,
      nextFullDispatched: 10,
      idempotencyKey: "trq-2-bad"
    });
    assert.equal(reqDeclined.status, 201);
    const decRes = await godownMgrSession.post(`/api/trip-requests/${reqDeclined.body.request.id}/decline`).send({
      reviewNote: "Count empties again at gate"
    });
    assert.equal(decRes.status, 200);
    assert.equal(decRes.body.request.status, "declined");
    assert.equal((await godownMgrSession.get("/api/stock/balances")).body.balances.full, 25);

    // 4. Agent re-submits Trip 2 (3 empties back, 2 full back, 4 taking next) -> Admin edits taking next 4 -> 6 & approves!
    const req2Res = await delivery1Session.post("/api/trip-requests").send({
      prevEmptyReturned: 3,
      prevFullReturnedUndelivered: 2,
      nextFullDispatched: 4,
      notes: "Turnaround trip 2",
      idempotencyKey: "trq-2-good"
    });
    assert.equal(req2Res.status, 201);
    assert.equal(req2Res.body.request.tripSequenceForDay, 2);

    // Godown manager saves an edit first (keeps status pending)
    const editRes = await godownMgrSession.patch(`/api/trip-requests/${req2Res.body.request.id}`).send({
      nextFullDispatched: 6,
      reviewNote: "Loaded 6 full instead of 4"
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.request.status, "pending");
    assert.equal(editRes.body.request.wasEdited, true);
    assert.equal(editRes.body.request.requestedNextFull, 4);
    assert.equal(editRes.body.request.approvedNextFull, 6);

    // Admin approves (picks up edited 6 full, closes Trip 1 cleanly, opens Trip 2 with 6 full)
    const app2 = await adminSession.post(`/api/trip-requests/${req2Res.body.request.id}/approve`).send({});
    assert.equal(app2.status, 200);
    assert.equal(app2.body.request.status, "approved");
    assert.equal(app2.body.request.wasEdited, true);
    assert.equal(app2.body.request.requestedNextFull, 4);
    assert.equal(app2.body.request.approvedNextFull, 6);
    assert.equal(app2.body.closedTrip.status, "returned");
    assert.equal(app2.body.closedTrip.deliveredCount, 3);
    assert.equal(app2.body.closedTrip.emptyReturned, 3);
    assert.equal(app2.body.closedTrip.fullReturnedUndelivered, 2);
    assert.equal(app2.body.createdTrip.fullDispatched, 6);
    assert.equal(app2.body.createdTrip.status, "open");

    // Final stock: 30 - 5 (Trip1) + 2 (undelivered back) - 6 (Trip2) = 21 full, 3 empty, 6 with_agents
    assert.equal(app2.body.balances.full, 21);
    assert.equal(app2.body.balances.empty, 3);
    assert.equal(app2.body.balances.with_agents, 6);
  });
});
