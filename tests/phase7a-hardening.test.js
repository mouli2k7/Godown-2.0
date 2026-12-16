const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("child_process");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { assertServerConfig, getConfig } = require("../backend/src/config");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");
const { seedDemo } = require("../backend/scripts/seed-demo");
const { decryptAesGcm } = require("../backend/src/utils/cryptoBox");
const { computeBalances } = require("../backend/src/services/stockService");
const { configureRestrictedAppRole } = require("../backend/scripts/setup-app-db-user");
const { createEncryptedBackup } = require("../backend/scripts/backup");
const { restoreEncryptedBackup } = require("../backend/scripts/restore");

const BIOMETRIC_SECRET = "test-biometric-secret-0123456789abcdef";
const SESSION_SECRET = "test-session-secret-0123456789abcdef";

function createHardeningMemoryPool() {
  let nextUserId = 1;
  let nextLedgerId = 1;
  let nextTemplateId = 1;
  let nextAuditId = 1;
  let users = [];
  let sessions = [];
  let ledger = [];
  let templates = [];
  let auditLog = [];
  let incomingStock = [];
  let physicalCounts = [];
  let snapshot = null;
  let txQueue = Promise.resolve();
  let releaseTx = null;

  function clone() {
    return JSON.parse(
      JSON.stringify({ nextUserId, nextLedgerId, nextTemplateId, nextAuditId, users, sessions, ledger, templates, auditLog, incomingStock, physicalCounts })
    );
  }
  function restore(s) {
    nextUserId = s.nextUserId;
    nextLedgerId = s.nextLedgerId;
    nextTemplateId = s.nextTemplateId;
    nextAuditId = s.nextAuditId;
    users = s.users;
    sessions = s.sessions;
    ledger = s.ledger;
    templates = s.templates;
    auditLog = s.auditLog;
    incomingStock = s.incomingStock;
    physicalCounts = s.physicalCounts;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (/^BEGIN$/i.test(normalized)) {
      let prev = txQueue;
      let nextRelease;
      txQueue = new Promise((r) => { nextRelease = r; });
      await prev;
      releaseTx = nextRelease;
      snapshot = clone();
      return { rows: [] };
    }
    if (/^COMMIT$/i.test(normalized)) {
      snapshot = null;
      if (releaseTx) { const fn = releaseTx; releaseTx = null; fn(); }
      return { rows: [] };
    }
    if (/^ROLLBACK$/i.test(normalized)) {
      if (snapshot) restore(snapshot);
      snapshot = null;
      if (releaseTx) { const fn = releaseTx; releaseTx = null; fn(); }
      return { rows: [] };
    }
    if (/^SELECT pg_advisory_xact_lock/i.test(normalized) || /^SELECT 1$/i.test(normalized)) {
      return { rows: [{ ok: 1 }] };
    }

    if (/INSERT INTO users/i.test(normalized)) {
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
        joined_date: "2026-12-16",
        created_at: new Date().toISOString()
      };
      users.push(row);
      return { rows: [row] };
    }
    if (/SELECT id, employee_code, username, role FROM users/i.test(normalized)) {
      return { rows: users.slice(0, 1) };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\)/i.test(normalized)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === t || u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE id = \$1/i.test(normalized)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT id, employee_code, name, role, active FROM users/i.test(normalized) || /SELECT id, employee_code, name, username, role, phone, active, joined_date, created_at FROM users/i.test(normalized)) {
      return { rows: users };
    }
    if (/INSERT INTO sessions/i.test(normalized)) {
      sessions.push({ sid: params[0], user_id: params[1], expires_at: params[2] });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u/i.test(normalized)) {
      const s = sessions.find((x) => x.sid === params[0] && new Date(x.expires_at).getTime() > Date.now());
      if (!s) return { rows: [] };
      const u = users.find((x) => x.id === s.user_id && x.active);
      return { rows: u ? [u] : [] };
    }
    if (/SELECT id FROM fingerprint_templates WHERE user_id = \$1 AND finger_position = \$2/i.test(normalized)) {
      const row = templates.find((t) => t.user_id === Number(params[0]) && t.finger_position === params[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/SELECT finger_position, enrolled_at, is_simulated FROM fingerprint_templates/i.test(normalized)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/INSERT INTO fingerprint_templates/i.test(normalized)) {
      const [user_id, finger_position, template_hash, is_simulated, enrolled_by] = params;
      const idx = templates.findIndex((t) => t.user_id === user_id && t.finger_position === finger_position);
      const row = { id: idx === -1 ? nextTemplateId++ : templates[idx].id, user_id, finger_position, template_hash, is_simulated, enrolled_by, enrolled_at: new Date().toISOString() };
      if (idx === -1) templates.push(row); else templates[idx] = row;
      return { rows: [row] };
    }
    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(normalized)) {
      const found = ledger.find((l) => l.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM stock_ledger_entries WHERE confirmation_status = 'confirmed'/i.test(normalized)) {
      return { rows: ledger.filter((l) => l.confirmation_status === "confirmed") };
    }
    if (/FROM stock_ledger_entries/i.test(normalized)) {
      return { rows: [...ledger] };
    }
    if (/INSERT INTO stock_ledger_entries/i.test(normalized)) {
      const [
        movement_type, cylinder_status, from_category, to_category,
        quantity, occurred_at, related_employee_id, related_trip_id,
        recorded_by, audit_ref, count_id, notes, idempotency_key
      ] = params;
      const row = {
        id: nextLedgerId++,
        transaction_id: `TX-${String(nextLedgerId - 1).padStart(4, "0")}`,
        movement_type,
        cylinder_status,
        from_category,
        to_category,
        quantity,
        occurred_at: occurred_at || new Date().toISOString(),
        related_employee_id,
        related_trip_id,
        confirmation_status: "confirmed",
        recorded_by,
        audit_ref,
        count_id,
        notes,
        idempotency_key,
        entry_kind: "original",
        created_at: new Date().toISOString()
      };
      ledger.push(row);
      return { rows: [row] };
    }
    if (/FROM physical_stock_counts/i.test(normalized)) {
      return { rows: physicalCounts };
    }
    if (/FROM incoming_stock/i.test(normalized)) {
      return { rows: incomingStock };
    }
    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const row = {
        id: nextAuditId++,
        entry_code: `AUD-${String(nextAuditId - 1).padStart(4, "0")}`,
        actor,
        actor_id,
        actor_role,
        action,
        entity,
        old_value,
        new_value,
        summary,
        time: new Date().toISOString()
      };
      auditLog.push(row);
      return { rows: [row] };
    }
    throw new Error(`Unhandled SQL in hardening test memory pool: ${normalized}`);
  }

  return {
    query: executeQuery,
    async connect() {
      return { query: executeQuery, release() {} };
    },
    async end() {},
    _raw: {
      getTemplates: () => templates,
      getLedger: () => ledger
    }
  };
}

describe("Phase 7a: Security, Failure Handling, Backup/Restore & Mobile Polish", () => {
  const testDbUrl = process.env.TEST_DATABASE_URL || "";
  const usingRealPg = Boolean(testDbUrl);
  let pool;
  let app;

  before(async () => {
    if (usingRealPg) {
      pool = createPool(testDbUrl);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE TABLE trip_requests, trip_revisions, correction_requests, incoming_stock, pending_orders, planning_settings, trips, physical_stock_counts, stock_ledger_entries, attendance_records, fingerprint_templates, sessions, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createHardeningMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Owner",
      username: "admin",
      password: "AdminPassword123"
    });

    app = createApp({
      pool,
      config: {
        port: 0,
        databaseUrl: testDbUrl || "memory",
        sessionSecret: SESSION_SECRET,
        biometricKey: BIOMETRIC_SECRET,
        scannerMode: "simulator",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces production guards on config, seeders, and generic login errors + security headers", async () => {
    assert.throws(() => {
      assertServerConfig(
        getConfig({
          databaseUrl: "postgresql://localhost/db",
          sessionSecret: "01234567890123456789012345678901",
          scannerMode: "simulator",
          nodeEnv: "production"
        })
      );
    }, /SCANNER_MODE=simulator/);

    assert.throws(() => {
      assertServerConfig(
        getConfig({
          databaseUrl: "postgresql://localhost/db",
          sessionSecret: "short-secret",
          scannerMode: "none",
          nodeEnv: "production"
        })
      );
    }, /at least 32 characters/i);

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await assert.rejects(async () => seedDemo(pool), /NODE_ENV=production/);
      await assert.rejects(
        async () => seedAdmin(pool, { password: "change-me-1234" }),
        /default admin password in production/i
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    const healthRes = await request(app).get("/health");
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.status, "ok");
    assert.equal(healthRes.body.database, "connected");
    assert.equal(healthRes.headers["x-content-type-options"], "nosniff");
    assert.equal(healthRes.headers["x-frame-options"], "DENY");
    assert.ok(healthRes.headers["content-security-policy"].includes("frame-ancestors 'none'"));
    assert.equal(healthRes.headers["x-powered-by"], undefined);

    const badLogin = await request(app)
      .post("/api/auth/login")
      .send({ username: "nobody", password: "wrong" });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.body.error, "Invalid username or password.");
  });

  it("enforces CSRF protection on state-changing requests and encrypts biometric templates at rest", async () => {
    const agent = request.agent(app);
    const csrfInit = await agent.get("/api/auth/csrf");
    assert.equal(csrfInit.status, 200);
    const csrfToken = csrfInit.body.csrfToken;
    assert.ok(csrfToken && csrfToken.length === 64);

    // Login without X-CSRF-Token when hpg_csrf cookie is present is blocked (403)
    const missingTokenLogin = await agent
      .post("/api/auth/login")
      .send({ username: "admin", password: "AdminPassword123" });
    assert.equal(missingTokenLogin.status, 403);

    // Valid CSRF token succeeds
    const loginOk = await agent
      .post("/api/auth/login")
      .set("X-CSRF-Token", csrfToken)
      .send({ username: "admin", password: "AdminPassword123" });
    assert.equal(loginOk.status, 200);

    // Cross-site Origin / Sec-Fetch-Site / mismatched token / form content-type all get 403
    assert.equal(
      (
        await agent
          .post("/api/stock/movements")
          .set("X-CSRF-Token", "wrong-token")
          .send({ movementType: "opening_stock", toCategory: "full", quantity: 10, notes: "test" })
      ).status,
      403
    );
    assert.equal(
      (
        await agent
          .post("/api/stock/movements")
          .set("X-CSRF-Token", csrfToken)
          .set("Sec-Fetch-Site", "cross-site")
          .send({ movementType: "opening_stock", toCategory: "full", quantity: 10, notes: "test" })
      ).status,
      403
    );
    assert.equal(
      (
        await agent
          .post("/api/stock/movements")
          .set("X-CSRF-Token", csrfToken)
          .set("Origin", "https://evil.example.com")
          .send({ movementType: "opening_stock", toCategory: "full", quantity: 10, notes: "test" })
      ).status,
      403
    );
    assert.equal(
      (
        await agent
          .post("/api/stock/movements")
          .set("X-CSRF-Token", csrfToken)
          .set("Content-Type", "application/x-www-form-urlencoded")
          .send("quantity=10")
      ).status,
      403
    );

    // Biometric enrollment stores encrypted envelope at rest and API never leaks template_hash
    const enrollRes = await agent
      .post("/api/employees/EMP-001/fingers")
      .set("X-CSRF-Token", csrfToken)
      .send({ fingerPosition: "thumb", protectedTemplate: "sim-tpl-EMP-001-thumb-secret" });
    assert.equal(enrollRes.status, 201);
    const fingerJson = JSON.stringify(enrollRes.body);
    assert.ok(!fingerJson.includes("enc-v1"));
    assert.ok(!fingerJson.includes("sim-tpl-EMP-001"));

    const rawRows = usingRealPg
      ? (await pool.query("SELECT template_hash FROM fingerprint_templates WHERE finger_position = 'thumb'")).rows
      : pool._raw.getTemplates();
    assert.ok(rawRows.length >= 1);
    assert.ok(rawRows[0].template_hash.startsWith("enc-v1:"));
    const decrypted = decryptAesGcm(rawRows[0].template_hash, BIOMETRIC_SECRET, "hpg-biometric-template-v1").toString("utf8");
    assert.ok(decrypted.includes("EMP-001:thumb:sim-tpl-EMP-001-thumb-secret"));
  });

  it("handles mid-transaction crashes (rollback), concurrent double clicks, DB outage (503), and zero stack traces", async () => {
    const agent = request.agent(app);
    const csrfRes = await agent.get("/api/auth/csrf");
    const csrf = csrfRes.body.csrfToken;
    await agent
      .post("/api/auth/login")
      .set("X-CSRF-Token", csrf)
      .send({ username: "admin", password: "AdminPassword123" });

    // 1. Concurrent double-click with identical idempotencyKey writes exactly once
    const [r1, r2] = await Promise.all([
      agent
        .post("/api/stock/movements")
        .set("X-CSRF-Token", csrf)
        .send({
          movementType: "opening_stock",
          toCategory: "full",
          quantity: 50,
          notes: "Go-live opening stock",
          idempotencyKey: "double-click-open-50"
        }),
      agent
        .post("/api/stock/movements")
        .set("X-CSRF-Token", csrf)
        .send({
          movementType: "opening_stock",
          toCategory: "full",
          quantity: 50,
          notes: "Go-live opening stock",
          idempotencyKey: "double-click-open-50"
        })
    ]);
    assert.ok([200, 201].includes(r1.status), `Expected 200/201 for r1, got ${r1.status}: ${JSON.stringify(r1.body)}`);
    assert.ok([200, 201].includes(r2.status), `Expected 200/201 for r2, got ${r2.status}: ${JSON.stringify(r2.body)}`);
    assert.equal((await computeBalances(pool)).full, 50);

    // 2. Simulated crash / server kill mid-transaction rolls back completely
    const crashPool = {
      async query(sql, params) {
        return pool.query(sql, params);
      },
      async connect() {
        const realClient = await pool.connect();
        return {
          async query(sql, params) {
            if (/INSERT INTO audit_log/i.test(sql)) {
              throw new Error("Simulated server crash before COMMIT");
            }
            return realClient.query(sql, params);
          },
          release() {
            realClient.release();
          }
        };
      }
    };
    const crashApp = createApp({
      pool: crashPool,
      config: {
        port: 0,
        databaseUrl: "crash-test",
        sessionSecret: SESSION_SECRET,
        biometricKey: BIOMETRIC_SECRET,
        scannerMode: "none",
        trustProxy: false,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });
    const crashAgent = request.agent(crashApp);
    const crashCsrf = (await crashAgent.get("/api/auth/csrf")).body.csrfToken;
    await crashAgent
      .post("/api/auth/login")
      .set("X-CSRF-Token", crashCsrf)
      .send({ username: "admin", password: "AdminPassword123" });

    const midCrash = await crashAgent
      .post("/api/stock/movements")
      .set("X-CSRF-Token", crashCsrf)
      .send({
        movementType: "plant_full_receipt",
        toCategory: "full",
        quantity: 25,
        notes: "Should rollback on mid-tx crash",
        idempotencyKey: "crash-mid-tx-25"
      });
    assert.equal(midCrash.status, 500);
    assert.equal(midCrash.body.error, "Request could not be completed. Nothing was saved.");
    assert.ok(!JSON.stringify(midCrash.body).includes("Simulated server crash"));
    assert.ok(!JSON.stringify(midCrash.body).includes("at "));
    // Verify balance did NOT change from 50
    assert.equal((await computeBalances(pool)).full, 50);

    // 3. Database unavailable -> /health returns 503 and API saves nothing
    const downPool = {
      async query() {
        throw new Error("ECONNREFUSED secret://postgres:pass@db:5432");
      },
      async connect() {
        throw new Error("ECONNREFUSED secret://postgres:pass@db:5432");
      }
    };
    const downApp = createApp({
      pool: downPool,
      config: {
        port: 0,
        databaseUrl: "down",
        sessionSecret: SESSION_SECRET,
        biometricKey: BIOMETRIC_SECRET,
        scannerMode: "none",
        trustProxy: false,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: true
      }
    });
    const downHealth = await request(downApp).get("/health");
    assert.equal(downHealth.status, 503);
    assert.equal(downHealth.body.database, "unavailable");
    assert.ok(!JSON.stringify(downHealth.body).includes("ECONNREFUSED"));
    assert.ok(!JSON.stringify(downHealth.body).includes("pass"));

    // Verify client api.js handles network errors & timeouts cleanly with no offline queue
    const apiJs = fs.readFileSync(path.resolve(__dirname, "../assets/js/api.js"), "utf8");
    assert.ok(apiJs.includes("AbortController"));
    assert.ok(apiJs.includes("Nothing was saved"));
  });

  it("verifies mobile/tablet CSS rules, godown tap targets, and responsive tables across pages", () => {
    const baseCss = fs.readFileSync(path.resolve(__dirname, "../assets/css/base.css"), "utf8");
    const compCss = fs.readFileSync(path.resolve(__dirname, "../assets/css/components.css"), "utf8");
    const dispatchHtml = fs.readFileSync(path.resolve(__dirname, "../pages/dispatch.html"), "utf8");
    const returnHtml = fs.readFileSync(path.resolve(__dirname, "../pages/return.html"), "utf8");

    assert.ok(baseCss.includes("overflow-x: clip"));
    assert.ok(compCss.includes(".field-row"));
    assert.ok(compCss.includes(".godown-mode .btn-primary") && compCss.includes("min-height: 56px"));
    assert.ok(compCss.includes(".ledger.ledger-responsive"));
    assert.ok(dispatchHtml.includes("godown-mode"));
    assert.ok(returnHtml.includes("godown-mode"));

    const pagesDir = path.resolve(__dirname, "../pages");
    for (const file of fs.readdirSync(pagesDir)) {
      if (!file.endsWith(".html")) continue;
      const html = fs.readFileSync(path.join(pagesDir, file), "utf8");
      const matches = [...html.matchAll(/<table[^>]*class="([^"]*)"/g)];
      for (const m of matches) {
        const classes = m[1].split(/\s+/);
        if (classes.includes("ledger")) {
          assert.ok(classes.includes("ledger-responsive"), `${file} has a .ledger table missing ledger-responsive`);
        }
      }
    }
  });

  it("enforces restricted PostgreSQL app user & proves encrypted backup -> fresh DB restore", { skip: !usingRealPg }, async () => {
    // 1. Restricted DB user (no UPDATE/DELETE/TRUNCATE on stock_ledger_entries or audit_log)
    await configureRestrictedAppRole(pool, {
      username: "hpg_app_test_user",
      password: "AppRoleStrongPassword123!"
    });

    const parsedUrl = new URL(testDbUrl);
    parsedUrl.username = "hpg_app_test_user";
    parsedUrl.password = "AppRoleStrongPassword123!";
    const restrictedPool = createPool(parsedUrl.toString());

    try {
      const sel = await restrictedPool.query("SELECT COUNT(*)::int AS cnt FROM stock_ledger_entries");
      assert.ok(Number(sel.rows[0].cnt) >= 1);

      await assert.rejects(async () => {
        await restrictedPool.query("UPDATE stock_ledger_entries SET quantity = 999 WHERE id = 1");
      }, /permission denied/i);

      await assert.rejects(async () => {
        await restrictedPool.query("DELETE FROM audit_log WHERE id = 1");
      }, /permission denied/i);

      await assert.rejects(async () => {
        await restrictedPool.query("TRUNCATE TABLE stock_ledger_entries");
      }, /permission denied/i);
    } finally {
      await restrictedPool.end();
    }

    // 2. Encrypted backup + restore into a brand new fresh database
    const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "hpg-backup-test-"));
    const backupKey = "backup-test-encryption-key-2026-abcdef";
    const restoreDbName = `hp_gas_restore_verify_${Date.now()}`;
    const restoreUrlObj = new URL(testDbUrl);
    restoreUrlObj.pathname = `/${restoreDbName}`;
    const restoreDbUrl = restoreUrlObj.toString();

    const adminUrlObj = new URL(testDbUrl);
    adminUrlObj.pathname = "/postgres";
    const pgAdminPool = createPool(adminUrlObj.toString());

    try {
      const preBalances = await computeBalances(pool);
      const bkp = createEncryptedBackup({
        databaseUrl: testDbUrl,
        backupDir: tmpBackupDir,
        encryptionKey: backupKey,
        retentionDays: 30
      });

      assert.ok(fs.existsSync(bkp.backupFile));
      assert.ok(fs.existsSync(bkp.checksumFile));
      const encContent = fs.readFileSync(bkp.backupFile, "utf8");
      assert.ok(encContent.startsWith("enc-v1:"));
      assert.ok(!encContent.includes("CREATE TABLE"));
      assert.ok(!encContent.includes("stock_ledger_entries"));

      await pgAdminPool.query(`CREATE DATABASE "${restoreDbName}"`);
      restoreEncryptedBackup({
        backupFile: bkp.backupFile,
        targetDatabaseUrl: restoreDbUrl,
        encryptionKey: backupKey
      });

      const restoredPool = createPool(restoreDbUrl);
      try {
        const postBalances = await computeBalances(restoredPool);
        assert.deepEqual(postBalances, preBalances);

        // Verify login against restored DB still works cleanly
        const restoredApp = createApp({
          pool: restoredPool,
          config: {
            port: 0,
            databaseUrl: restoreDbUrl,
            sessionSecret: SESSION_SECRET,
            biometricKey: BIOMETRIC_SECRET,
            scannerMode: "none",
            trustProxy: false,
            cookieName: "hpg_sid",
            csrfCookieName: "hpg_csrf",
            sessionTtlMs: 3600 * 1000,
            isProduction: false
          }
        });
        const loginRes = await request(restoredApp)
          .post("/api/auth/login")
          .send({ username: "admin", password: "AdminPassword123" });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.body.user.username, "admin");
      } finally {
        await restoredPool.end();
      }
    } finally {
      await pgAdminPool.query(`DROP DATABASE IF EXISTS "${restoreDbName}" WITH (FORCE)`).catch(() => {});
      await pgAdminPool.end();
      fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    }
  });
});
