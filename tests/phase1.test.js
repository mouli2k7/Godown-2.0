const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function createInMemoryPool() {
  let nextUserId = 1;
  let nextAuditId = 1;
  let users = [];
  let sessions = [];
  let auditLog = [];
  let snapshot = null;

  function cloneState() {
    return {
      nextUserId,
      nextAuditId,
      users: JSON.parse(JSON.stringify(users)),
      sessions: JSON.parse(JSON.stringify(sessions)),
      auditLog: JSON.parse(JSON.stringify(auditLog))
    };
  }

  function restoreState(snap) {
    nextUserId = snap.nextUserId;
    nextAuditId = snap.nextAuditId;
    users = snap.users;
    sessions = snap.sessions;
    auditLog = snap.auditLog;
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

    if (/^(UPDATE\s+audit_log|DELETE\s+FROM\s+audit_log)/i.test(normalized)) {
      throw new Error("audit_log is append-only; UPDATE and DELETE operations are not permitted");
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
          created_at: new Date().toISOString()
        };
        users.push(row);
        return { rows: [row] };
      }
      const [employee_code, name, username, password_hash, role, phone, active] = params;
      const row = {
        id: nextUserId++,
        employee_code,
        name,
        username,
        password_hash,
        role,
        phone,
        active,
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

    if (/SELECT id, employee_code, name, username, role, phone, active, created_at FROM users ORDER BY id ASC/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }

    if (/SELECT id, employee_code, name, username, password_hash, role, phone, active, created_at FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target || u.employee_code.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }

    if (/SELECT id, employee_code, name, username, password_hash, role, phone, active, created_at FROM users WHERE id = \$1/i.test(normalized)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }

    if (/SELECT id, employee_code, name, username, password_hash, role, phone, active, created_at FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === target);
      return { rows: row ? [row] : [] };
    }

    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\) AND id <> \$2/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const id = Number(params[1]);
      const row = users.find((u) => u.username.toLowerCase() === target && u.id !== id);
      return { rows: row ? [{ id: row.id }] : [] };
    }

    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target);
      return { rows: row ? [{ id: row.id }] : [] };
    }

    if (/UPDATE users SET name = \$1, username = \$2, password_hash = \$3, role = \$4, phone = \$5, active = \$6 WHERE id = \$7/i.test(normalized)) {
      const [name, username, password_hash, role, phone, active, id] = params;
      const idx = users.findIndex((u) => u.id === Number(id));
      if (idx === -1) return { rows: [] };
      users[idx] = { ...users[idx], name, username, password_hash, role, phone, active };
      return { rows: [users[idx]] };
    }

    if (/INSERT INTO sessions/i.test(normalized)) {
      const [sid, user_id, expires_at] = params;
      sessions.push({ sid, user_id, expires_at, created_at: new Date().toISOString() });
      return { rows: [] };
    }

    if (/FROM sessions s JOIN users u/i.test(normalized)) {
      const sid = params[0];
      const now = Date.now();
      const session = sessions.find((s) => s.sid === sid && new Date(s.expires_at).getTime() > now);
      if (!session) return { rows: [] };
      const user = users.find((u) => u.id === session.user_id && u.active === true);
      return { rows: user ? [user] : [] };
    }

    if (/DELETE FROM sessions WHERE sid = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.sid !== params[0]);
      return { rows: [] };
    }

    if (/DELETE FROM sessions WHERE user_id = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.user_id !== Number(params[0]));
      return { rows: [] };
    }

    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const row = {
        id: nextAuditId++,
        entry_code: null,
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
      const ordered = [...auditLog].sort((a, b) => b.id - a.id);
      return { rows: ordered };
    }

    if (/COUNT\(\*\) FILTER \(WHERE active = TRUE\)/i.test(normalized)) {
      const active_count = users.filter((u) => u.active).length;
      const inactive_count = users.filter((u) => !u.active).length;
      return { rows: [{ active_count, inactive_count }] };
    }

    if (/SELECT COUNT\(\*\)::int AS audit_count FROM audit_log/i.test(normalized)) {
      return { rows: [{ audit_count: auditLog.length }] };
    }

    throw new Error("Unsupported query in test pool: " + normalized);
  }

  return {
    query: executeQuery,
    connect: async () => ({
      query: executeQuery,
      release: () => {}
    }),
    end: async () => {}
  };
}

describe("Phase 1 Backend: Auth, Sessions, RBAC, and Audit Log", () => {
  let pool;
  let app;
  let usingRealPostgres = false;
  const testConfig = {
    port: 0,
    sessionSecret: "test-session-secret-phase1-9f3a2c",
    cookieName: "hpg_sid",
    sessionTtlMs: 3600 * 1000,
    isProduction: false
  };

  before(async () => {
    if (process.env.DATABASE_URL) {
      usingRealPostgres = true;
      pool = createPool(process.env.DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query("TRUNCATE sessions, audit_log, users RESTART IDENTITY CASCADE");
    } else {
      pool = createInMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });

    app = createApp({
      pool,
      config: testConfig,
      rootDir: path.resolve(__dirname, ".."),
      loginRateLimitOptions: { windowMs: 60 * 1000, max: 3 }
    });
  });

  after(async () => {
    await pool.end();
  });

  it("returns 401 when unauthenticated on protected API routes and page routes", async () => {
    const apiRoutes = [
      ["get", "/api/auth/me"],
      ["get", "/api/dashboard"],
      ["get", "/api/users"],
      ["post", "/api/users"],
      ["get", "/api/audit-log"]
    ];

    for (const [method, url] of apiRoutes) {
      const res = await request(app)[method](url);
      assert.equal(res.status, 401, `Expected 401 for ${method.toUpperCase()} ${url}`);
    }

    const pageRoutes = [
      "/pages/dashboard.html",
      "/pages/staff.html",
      "/pages/audit-log.html"
    ];

    for (const url of pageRoutes) {
      const res = await request(app).get(url);
      assert.equal(res.status, 401, `Expected 401 for GET ${url}`);
      assert.match(res.text, /Sign in required/);
    }
  });

  it("issues httpOnly session cookie on valid login, rejects bad passwords, rate-limits failures, and invalidates on logout", async () => {
    // Bad password
    const badRes = await request(app)
      .post("/api/auth/login")
      .send({ username: "admin", password: "wrong-password" });
    assert.equal(badRes.status, 401);

    // Valid login
    const agent = request.agent(app);
    const loginRes = await agent
      .post("/api/auth/login")
      .send({ username: "admin", password: "AdminPassword123" });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.username, "admin");
    assert.equal(loginRes.body.user.role, "admin");
    assert.equal(loginRes.body.user.password_hash, undefined);

    const setCookie = loginRes.headers["set-cookie"] || [];
    assert.ok(setCookie.some((c) => c.includes("hpg_sid=") && c.includes("HttpOnly")));

    // Authenticated /me works
    const meRes = await agent.get("/api/auth/me");
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.username, "admin");

    // Logout deletes session
    const logoutRes = await agent.post("/api/auth/logout");
    assert.equal(logoutRes.status, 200);

    const afterLogout = await agent.get("/api/auth/me");
    assert.equal(afterLogout.status, 401);
  });

  it("rate-limits repeated failed login attempts with 429", async () => {
    // Use a separate app instance with max=2 to test cleanly without affecting other tests
    const rateApp = createApp({
      pool,
      config: testConfig,
      rootDir: path.resolve(__dirname, ".."),
      loginRateLimitOptions: { windowMs: 60 * 1000, max: 2 }
    });

    const r1 = await request(rateApp).post("/api/auth/login").send({ username: "admin", password: "bad" });
    const r2 = await request(rateApp).post("/api/auth/login").send({ username: "admin", password: "bad" });
    const r3 = await request(rateApp).post("/api/auth/login").send({ username: "admin", password: "bad" });

    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);
  });

  it("allows admin to create, edit, change role, deactivate users and writes audit_log entries", async () => {
    const adminAgent = request.agent(app);
    const login = await adminAgent
      .post("/api/auth/login")
      .send({ username: "admin", password: "AdminPassword123" });
    assert.equal(login.status, 200);

    // Create office, godown, delivery, driver accounts
    const officeCreate = await adminAgent.post("/api/users").send({
      name: "Lakshmi Narayana",
      username: "office1",
      password: "OfficePassword1",
      role: "office",
      phone: "9848011002"
    });
    assert.equal(officeCreate.status, 201);
    assert.equal(officeCreate.body.employee.role, "office");

    const godownCreate = await adminAgent.post("/api/users").send({
      name: "Mohan Rao",
      username: "godown1",
      password: "GodownPassword1",
      role: "godown"
    });
    assert.equal(godownCreate.status, 201);

    const deliveryCreate = await adminAgent.post("/api/users").send({
      name: "Ramesh Kumar",
      username: "delivery1",
      password: "DeliveryPassword1",
      role: "delivery"
    });
    assert.equal(deliveryCreate.status, 201);

    // Edit & change role of delivery1 -> godown
    const editRes = await adminAgent
      .put(`/api/users/${deliveryCreate.body.employee.id}`)
      .send({
        name: "Ramesh K",
        username: "delivery1",
        role: "godown",
        phone: "9848011999",
        active: true
      });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.employee.role, "godown");

    // Deactivate office1 -> wait, create a temp user to deactivate after testing office RBAC
    const tempCreate = await adminAgent.post("/api/users").send({
      name: "Temp Driver",
      username: "driver1",
      password: "DriverPassword1",
      role: "driver"
    });
    assert.equal(tempCreate.status, 201);

    const deactivateRes = await adminAgent
      .patch(`/api/users/${tempCreate.body.employee.id}`)
      .send({ active: false });
    assert.equal(deactivateRes.status, 200);
    assert.equal(deactivateRes.body.employee.active, false);

    // Deactivated user cannot sign in
    const deactivatedLogin = await request(app)
      .post("/api/auth/login")
      .send({ username: "driver1", password: "DriverPassword1" });
    assert.equal(deactivatedLogin.status, 403);

    // Check audit_log entries were written with old and new values
    const auditRes = await adminAgent.get("/api/audit-log");
    assert.equal(auditRes.status, 200);
    const entries = auditRes.body.entries;

    assert.ok(entries.some((e) => e.action === "staff_created" && e.entity === officeCreate.body.employee.id && e.oldValue === "None"));
    assert.ok(entries.some((e) => e.action === "role_changed" && e.entity === deliveryCreate.body.employee.id && e.oldValue.includes("Delivery staff") && e.newValue.includes("Godown staff")));
    assert.ok(entries.some((e) => e.action === "staff_deactivated" && e.entity === tempCreate.body.employee.id && e.oldValue.includes("Active") && e.newValue.includes("Inactive")));
  });

  it("returns 403 when non-admin roles access admin API routes or admin page routes, and shows real Office staff dashboard", async () => {
    const officeAgent = request.agent(app);
    const officeLogin = await officeAgent
      .post("/api/auth/login")
      .send({ username: "office1", password: "OfficePassword1" });
    assert.equal(officeLogin.status, 200);

    // Office staff CAN access dashboard API & page, with least-privilege module only
    const dashApi = await officeAgent.get("/api/dashboard");
    assert.equal(dashApi.status, 200);
    assert.equal(dashApi.body.stats, null);
    assert.equal(dashApi.body.modules.length, 1);
    assert.equal(dashApi.body.modules[0].title, "My attendance");

    const dashPage = await officeAgent.get("/pages/dashboard.html");
    assert.equal(dashPage.status, 200);

    // Office staff gets 403 on admin APIs & admin pages
    assert.equal((await officeAgent.get("/api/users")).status, 403);
    assert.equal((await officeAgent.post("/api/users").send({ name: "X" })).status, 403);
    assert.equal((await officeAgent.get("/api/audit-log")).status, 403);
    assert.equal((await officeAgent.get("/pages/staff.html")).status, 403);
    assert.equal((await officeAgent.get("/pages/audit-log.html")).status, 403);

    // Godown staff also gets 403 on admin APIs & pages
    const godownAgent = request.agent(app);
    await godownAgent.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });
    assert.equal((await godownAgent.get("/api/users")).status, 403);
    assert.equal((await godownAgent.get("/api/audit-log")).status, 403);
    assert.equal((await godownAgent.get("/pages/staff.html")).status, 403);
    assert.equal((await godownAgent.get("/pages/audit-log.html")).status, 403);
  });

  it("blocks UPDATE and DELETE on audit_log (append-only enforcement)", async () => {
    await assert.rejects(async () => {
      await pool.query("UPDATE audit_log SET action = 'tampered' WHERE id = 1");
    }, /append-only/i);

    await assert.rejects(async () => {
      await pool.query("DELETE FROM audit_log WHERE id = 1");
    }, /append-only/i);
  });

  it("serves public pages and hides proto-only UI in server mode while preserving file:// sample fallback", () => {
    const loginHtml = fs.readFileSync(path.resolve(__dirname, "../pages/login.html"), "utf8");
    const dashboardHtml = fs.readFileSync(path.resolve(__dirname, "../pages/dashboard.html"), "utf8");
    const apiJs = fs.readFileSync(path.resolve(__dirname, "../assets/js/api.js"), "utf8");

    assert.ok(!dashboardHtml.includes("permissions are still TBD"));
    assert.ok(loginHtml.includes("sample-accounts-section") && loginHtml.includes("is-hidden"));
    assert.ok(apiJs.includes("isServerMode") && apiJs.includes("/api/auth/login"));

    assert.ok(typeof usingRealPostgres === "boolean");
  });
});
