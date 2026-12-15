const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");
const { getIstDateString } = require("../backend/src/utils/dateIst");

function createPhase3InMemoryPool() {
  let nextUserId = 1;
  let nextAuditId = 1;
  let nextLedgerId = 1;
  let nextCountId = 1;
  let users = [];
  let sessions = [];
  let auditLog = [];
  let stockLedger = [];
  let physicalCounts = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextAuditId,
        nextLedgerId,
        nextCountId,
        users,
        sessions,
        auditLog,
        stockLedger,
        physicalCounts
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextAuditId = s.nextAuditId;
    nextLedgerId = s.nextLedgerId;
    nextCountId = s.nextCountId;
    users = s.users;
    sessions = s.sessions;
    auditLog = s.auditLog;
    stockLedger = s.stockLedger;
    physicalCounts = s.physicalCounts;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) {
      snapshot = cloneState();
      return { rows: [] };
    }
    if (/^COMMIT$/i.test(normalized)) {
      snapshot = null;
      return { rows: [] };
    }
    if (/^ROLLBACK$/i.test(normalized)) {
      if (snapshot) restoreState(snapshot);
      snapshot = null;
      return { rows: [] };
    }
    if (/pg_advisory_xact_lock/i.test(normalized)) {
      return { rows: [{ pg_advisory_xact_lock: "" }] };
    }

    if (/^(UPDATE|DELETE)\s+(FROM\s+)?stock_ledger_entries/i.test(normalized)) {
      const op = /^UPDATE/i.test(normalized) ? "UPDATE" : "DELETE";
      throw new Error(`stock_ledger_entries is append-only; ${op} operations are not permitted`);
    }
    if (/^DELETE\s+FROM\s+physical_stock_counts/i.test(normalized)) {
      throw new Error("physical_stock_counts cannot be deleted; original count history must be preserved");
    }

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
    if (/DELETE FROM sessions WHERE sid = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.sid !== params[0]);
      return { rows: [] };
    }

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

    if (/SELECT (?:id, )?from_category, to_category, quantity/i.test(normalized)) {
      return {
        rows: stockLedger.filter((r) => r.confirmation_status === "confirmed")
      };
    }

    if (/SELECT movement_type, quantity, occurred_at FROM stock_ledger_entries/i.test(normalized)) {
      return {
        rows: stockLedger.filter((r) => r.confirmation_status === "confirmed")
      };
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

    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = stockLedger.find((r) => r.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }

    if (/FROM stock_ledger_entries ORDER BY occurred_at DESC/i.test(normalized)) {
      const sorted = [...stockLedger].sort((a, b) => {
        const tDiff = new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime();
        return tDiff !== 0 ? tDiff : b.id - a.id;
      });
      return { rows: sorted };
    }

    if (/INSERT INTO stock_ledger_entries/i.test(normalized)) {
      let movement_type;
      let cylinder_status;
      let from_category;
      let to_category;
      let quantity;
      let occurred_at;
      let related_employee_id;
      let related_trip_id;
      let recorded_by;
      let audit_ref;
      let count_id;
      let entry_kind = "normal";
      let reverses_entry_id = null;
      let correction_request_id = null;
      let notes;
      let idempotency_key;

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

      if (idempotency_key && stockLedger.some((r) => r.idempotency_key === idempotency_key)) {
        throw new Error("duplicate key value violates unique constraint idx_stock_ledger_idempotency");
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

    if (/SELECT id, count_code, status FROM physical_stock_counts WHERE id = \$1/i.test(normalized)) {
      const row = physicalCounts.find((c) => c.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }

    if (/FROM physical_stock_counts WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = physicalCounts.find((c) => c.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }

    if (/FROM physical_stock_counts ORDER BY count_date DESC/i.test(normalized)) {
      const sorted = [...physicalCounts].sort((a, b) => b.id - a.id);
      return { rows: sorted };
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
        resolved_by: null,
        resolved_at: null,
        resolution_note: ""
      };
      physicalCounts.push(row);
      return { rows: [row] };
    }

    if (/UPDATE physical_stock_counts SET status = 'resolved'/i.test(normalized)) {
      const [resolved_by, resolution_note, id] = params;
      const target = physicalCounts.find((c) => c.id === Number(id));
      if (!target || target.status !== "discrepancy_flagged") {
        throw new Error("physical_stock_counts original figures cannot be modified");
      }
      target.status = "resolved";
      target.resolved_by = resolved_by;
      target.resolved_at = new Date().toISOString();
      target.resolution_note = resolution_note;
      return { rows: [target] };
    }

    throw new Error(`Unhandled in-memory SQL in Phase 3 test: ${normalized}`);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Phase 3: Append-only Cylinder Stock Ledger, Derived Balances, Physical Counts, and RBAC", () => {
  let pool;
  let app;
  let usingRealPostgres = false;
  let managerUser;
  let godownUser;
  let deliveryAgent;
  let officeUser;
  let driverUser;

  before(async () => {
    const testDbUrl = process.env.TEST_DATABASE_URL || "";
    if (testDbUrl) {
      usingRealPostgres = true;
      pool = createPool(testDbUrl);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE stock_ledger_entries, physical_stock_counts, sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createPhase3InMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });

    app = createApp({
      pool,
      config: {
        sessionSecret: "test-secret-key-phase3-stock",
        cookieName: "hpg_sid",
        sessionTtlMs: 12 * 60 * 60 * 1000,
        scannerMode: "none",
        isProduction: false
      },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });

    const adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    managerUser = (
      await adminAgent.post("/api/users").send({
        name: "Prakash Reddy",
        username: "godownmgr",
        password: "ManagerPassword1",
        role: "godown_manager"
      })
    ).body.employee;

    godownUser = (
      await adminAgent.post("/api/users").send({
        name: "Mohan Rao",
        username: "godown1",
        password: "GodownPassword1",
        role: "godown"
      })
    ).body.employee;

    deliveryAgent = (
      await adminAgent.post("/api/users").send({
        name: "Ramesh Kumar",
        username: "delivery1",
        password: "DeliveryPassword1",
        role: "delivery"
      })
    ).body.employee;

    officeUser = (
      await adminAgent.post("/api/users").send({
        name: "Lakshmi Narayana",
        username: "office1",
        password: "OfficePassword1",
        role: "office"
      })
    ).body.employee;

    driverUser = (
      await adminAgent.post("/api/users").send({
        name: "Srinivasulu G",
        username: "driver1",
        password: "DriverPassword1",
        role: "driver"
      })
    ).body.employee;
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces server-side RBAC on stock pages and APIs (401/403)", async () => {
    assert.equal((await request(app).get("/api/stock/balances")).status, 401);
    assert.equal((await request(app).get("/pages/stock.html")).status, 401);

    const officeAgent = request.agent(app);
    await officeAgent.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });
    // Phase 5 gives office read-only access to balances & ledger, 403 on counts and mutations
    assert.equal((await officeAgent.get("/api/stock/balances")).status, 200);
    assert.equal((await officeAgent.get("/api/stock/ledger")).status, 200);
    assert.equal((await officeAgent.get("/api/stock/counts")).status, 403);
    assert.equal((await officeAgent.get("/pages/stock.html")).status, 200);
    assert.equal((await officeAgent.get("/pages/stock-ledger.html")).status, 200);
    assert.equal((await officeAgent.get("/pages/stock-count.html")).status, 403);
    assert.equal((await officeAgent.post("/api/stock/movements").send({ movementType: "plant_full_receipt", quantity: 1 })).status, 403);

    const deliverySession = request.agent(app);
    await deliverySession.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });
    assert.equal((await deliverySession.get("/api/stock/balances")).status, 403);
    assert.equal((await deliverySession.post("/api/stock/movements").send({ movementType: "plant_full_receipt", quantity: 1 })).status, 403);

    const driverSession = request.agent(app);
    await driverSession.post("/api/auth/login").send({ username: "driver1", password: "DriverPassword1" });
    assert.equal((await driverSession.get("/api/stock/balances")).status, 403);

    // Godown staff can view, cannot mutate
    const godownAgent = request.agent(app);
    await godownAgent.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });
    assert.equal((await godownAgent.get("/pages/stock.html")).status, 200);
    assert.equal((await godownAgent.get("/pages/stock-ledger.html")).status, 200);
    assert.equal((await godownAgent.get("/pages/stock-count.html")).status, 200);
    assert.equal((await godownAgent.get("/api/stock/balances")).status, 200);
    assert.equal((await godownAgent.get("/api/stock/ledger")).status, 200);
    assert.equal((await godownAgent.get("/api/stock/counts")).status, 200);
    assert.equal(
      (await godownAgent.post("/api/stock/movements").send({ movementType: "plant_full_receipt", quantity: 5 })).status,
      403
    );
    assert.equal(
      (
        await godownAgent.post("/api/stock/counts").send({
          countType: "opening",
          physicalFull: 0,
          physicalEmpty: 0,
          physicalDamaged: 0
        })
      ).status,
      403
    );

    // Godown manager cannot enter go-live opening_stock or approved_adjustment (admin-only)
    const mgrAgent = request.agent(app);
    await mgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "opening_stock",
          toCategory: "full",
          quantity: 10,
          notes: "Unauthorized opening"
        })
      ).status,
      403
    );
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "approved_adjustment",
          fromCategory: null,
          toCategory: "full",
          quantity: 1,
          notes: "Unauthorized adjustment"
        })
      ).status,
      403
    );
  });

  it("reproduces derived balances from ledger entries across plant exchange, agent trip, and damaged classification", async () => {
    const adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    const mgrAgent = request.agent(app);
    await mgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });

    // Go-live opening stock by admin: 40 full, 60 empty, 2 damaged (total = 102)
    assert.equal(
      (
        await adminAgent.post("/api/stock/movements").send({
          movementType: "opening_stock",
          toCategory: "full",
          quantity: 40,
          notes: "Go-live opening full"
        })
      ).status,
      201
    );
    assert.equal(
      (
        await adminAgent.post("/api/stock/movements").send({
          movementType: "opening_stock",
          toCategory: "empty",
          quantity: 60,
          notes: "Go-live opening empty"
        })
      ).status,
      201
    );
    assert.equal(
      (
        await adminAgent.post("/api/stock/movements").send({
          movementType: "opening_stock",
          toCategory: "damaged",
          quantity: 2,
          notes: "Go-live opening damaged"
        })
      ).status,
      201
    );

    // Example 1: Plant delivery with 50 empties exchanged (refill is movement, total stays 102)
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "plant_empty_out",
          fromCategory: "empty",
          quantity: 50,
          relatedEmployeeId: driverUser.id,
          notes: "50 empties sent to filling plant"
        })
      ).status,
      201
    );
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "plant_refill_return",
          toCategory: "full",
          quantity: 50,
          relatedEmployeeId: driverUser.id,
          notes: "50 refilled full cylinders returned"
        })
      ).status,
      201
    );

    // Example 2: Delivery agent's trip (6 out, 2 back undelivered, 4 delivered, 4 empties back)
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "dispatch_out",
          quantity: 6,
          relatedEmployeeId: deliveryAgent.id,
          notes: "Morning trip dispatch"
        })
      ).status,
      201
    );
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "return_full_undelivered",
          quantity: 2,
          relatedEmployeeId: deliveryAgent.id,
          notes: "2 undelivered full back"
        })
      ).status,
      201
    );
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "return_empty",
          quantity: 4,
          relatedEmployeeId: deliveryAgent.id,
          notes: "4 empties returned"
        })
      ).status,
      201
    );

    // Example 3: Damaged cylinder (1 full marked damaged)
    assert.equal(
      (
        await mgrAgent.post("/api/stock/movements").send({
          movementType: "damaged_marked",
          fromCategory: "full",
          quantity: 1,
          notes: "Leaking valve found in godown"
        })
      ).status,
      201
    );

    const balRes = await mgrAgent.get("/api/stock/balances");
    assert.equal(balRes.status, 200);
    assert.deepEqual(balRes.body.balances, {
      full: 85,
      empty: 14,
      damaged: 3,
      missing_disputed: 0,
      at_filling_plant: 0,
      with_agents: 0,
      totalTracked: 102
    });

    // Independently recompute balances from GET /api/stock/ledger entries
    const ledgerRes = await mgrAgent.get("/api/stock/ledger");
    const recomputed = {
      full: 0,
      empty: 0,
      damaged: 0,
      missing_disputed: 0,
      at_filling_plant: 0,
      with_agents: 0
    };
    for (const e of ledgerRes.body.entries) {
      if (e.confirmationStatus !== "confirmed") continue;
      if (e.fromCategory) recomputed[e.fromCategory] -= e.quantity;
      if (e.toCategory) recomputed[e.toCategory] += e.quantity;
    }
    assert.equal(recomputed.full, balRes.body.balances.full);
    assert.equal(recomputed.empty, balRes.body.balances.empty);
    assert.equal(recomputed.damaged, balRes.body.balances.damaged);
    assert.equal(recomputed.at_filling_plant, balRes.body.balances.at_filling_plant);
    assert.equal(recomputed.with_agents, balRes.body.balances.with_agents);
  });

  it("blocks UPDATE and DELETE on stock_ledger_entries in the database", async () => {
    await assert.rejects(async () => {
      await pool.query("UPDATE stock_ledger_entries SET quantity = 999 WHERE id = 1");
    }, /append-only/i);

    await assert.rejects(async () => {
      await pool.query("DELETE FROM stock_ledger_entries WHERE id = 1");
    }, /append-only/i);
  });

  it("rejects any movement that would make a stock balance negative", async () => {
    const mgrAgent = request.agent(app);
    await mgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });

    const beforeBal = (await mgrAgent.get("/api/stock/balances")).body.balances;
    const beforeCount = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;

    // Try dispatching more full cylinders than available
    const overDispatch = await mgrAgent.post("/api/stock/movements").send({
      movementType: "dispatch_out",
      quantity: beforeBal.full + 5,
      relatedEmployeeId: deliveryAgent.id,
      notes: "Should fail negative"
    });
    assert.equal(overDispatch.status, 400);
    assert.match(overDispatch.body.error, /negative|insufficient/i);

    // Try returning empties when with_agents is 0
    const overReturnEmpty = await mgrAgent.post("/api/stock/movements").send({
      movementType: "return_empty",
      quantity: 1,
      relatedEmployeeId: deliveryAgent.id
    });
    assert.equal(overReturnEmpty.status, 400);
    assert.match(overReturnEmpty.body.error, /negative|insufficient/i);

    const afterCount = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;
    assert.equal(afterCount, beforeCount);
  });

  it("enforces duplicate protection so repeated submits with the same idempotencyKey create one entry only", async () => {
    const mgrAgent = request.agent(app);
    await mgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });

    const key = "dup-test-plant-receipt-001";
    const beforeFull = (await mgrAgent.get("/api/stock/balances")).body.balances.full;
    const beforeCount = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;

    const first = await mgrAgent.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 5,
      notes: "Extra allocation",
      idempotencyKey: key
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.duplicate, false);

    const second = await mgrAgent.post("/api/stock/movements").send({
      movementType: "plant_full_receipt",
      quantity: 5,
      notes: "Extra allocation",
      idempotencyKey: key
    });
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true);
    assert.equal(second.body.entry.transactionId, first.body.entry.transactionId);

    const afterFull = (await mgrAgent.get("/api/stock/balances")).body.balances.full;
    const afterCount = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;
    assert.equal(afterFull, beforeFull + 5);
    assert.equal(afterCount, beforeCount + 1);
  });

  it("flags physical count discrepancy, provides per-agent breakdown, preserves ledger history, and resolves only via admin approved_adjustment", async () => {
    const mgrAgent = request.agent(app);
    await mgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });

    const adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    const balBefore = (await mgrAgent.get("/api/stock/balances")).body.balances;
    const ledgerBefore = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;
    const today = getIstDateString();

    // Physical full is 2 short of system balance
    const countRes = await mgrAgent.post("/api/stock/counts").send({
      countType: "closing",
      countDate: today,
      physicalFull: balBefore.full - 2,
      physicalEmpty: balBefore.empty,
      physicalDamaged: balBefore.damaged,
      notes: "Evening floor count short by 2 full"
    });
    assert.equal(countRes.status, 201);
    assert.equal(countRes.body.count.status, "discrepancy_flagged");
    assert.equal(countRes.body.count.discrepancyFull, -2);
    assert.equal(countRes.body.count.discrepancyEmpty, 0);

    // Per-agent breakdown reflects today's 6 out, 2 undelivered, 4 delivered, 4 empties back
    const agentRow = countRes.body.agentBreakdown.agents.find((a) => a.employeeCode === deliveryAgent.employeeCode);
    assert.ok(agentRow);
    assert.equal(agentRow.dispatched, 6);
    assert.equal(agentRow.returnedUndelivered, 2);
    assert.equal(agentRow.delivered, 4);
    assert.equal(agentRow.emptiesReturned, 4);
    assert.equal(agentRow.openDifference, 0);

    // Ledger balance and history remain untouched by the physical count
    const balAfterCount = (await mgrAgent.get("/api/stock/balances")).body.balances;
    const ledgerAfterCount = (await mgrAgent.get("/api/stock/ledger")).body.entries.length;
    assert.equal(balAfterCount.full, balBefore.full);
    assert.equal(ledgerAfterCount, ledgerBefore);

    // Admin resolves discrepancy with approved_adjustment (2 full -> missing_disputed)
    const adjRes = await adminAgent.post("/api/stock/movements").send({
      movementType: "approved_adjustment",
      fromCategory: "full",
      toCategory: "missing_disputed",
      quantity: 2,
      countId: countRes.body.count.id,
      notes: "Admin approved shortfall move to missing/disputed after closing count"
    });
    assert.equal(adjRes.status, 201);
    assert.equal(adjRes.body.entry.movementType, "approved_adjustment");
    assert.equal(adjRes.body.balances.full, balBefore.full - 2);
    assert.equal(adjRes.body.balances.missing_disputed, 2);

    const countsAfter = (await adminAgent.get("/api/stock/counts")).body.counts;
    const updatedCount = countsAfter.find((c) => c.id === countRes.body.count.id);
    assert.equal(updatedCount.status, "resolved");
    assert.ok(typeof usingRealPostgres === "boolean");
  });
});
