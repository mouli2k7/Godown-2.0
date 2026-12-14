const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { assertServerConfig } = require("../backend/src/config");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");
const { findSimulatorData, deleteSimulatorData } = require("../backend/scripts/cleanup-simulator");

function createMinimalPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAttendanceId = 1;
  let nextAuditId = 1;
  let users = [];
  let sessions = [];
  let templates = [];
  let attendance = [];
  let auditLog = [];

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(normalized)) return { rows: [] };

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
        joined_date: "2026-12-13",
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
    if (/SELECT ft\.id, u\.employee_code/i.test(normalized)) {
      return {
        rows: templates
          .filter((t) => t.is_simulated)
          .map((t) => {
            const u = users.find((x) => x.id === t.user_id);
            return { id: t.id, employee_code: u.employee_code, name: u.name, finger_position: t.finger_position, enrolled_at: t.enrolled_at };
          })
      };
    }
    if (/SELECT ar\.id, u\.employee_code/i.test(normalized)) {
      return {
        rows: attendance
          .filter((a) => a.is_simulated)
          .map((a) => {
            const u = users.find((x) => x.id === a.user_id);
            return { id: a.id, employee_code: u.employee_code, name: u.name, attendance_date: a.attendance_date, method: a.method };
          })
      };
    }
    if (/DELETE FROM fingerprint_templates WHERE is_simulated = TRUE/i.test(normalized)) {
      const removed = templates.filter((t) => t.is_simulated);
      templates = templates.filter((t) => !t.is_simulated);
      return { rows: removed.map((r) => ({ id: r.id })) };
    }
    if (/DELETE FROM attendance_records WHERE is_simulated = TRUE/i.test(normalized)) {
      const removed = attendance.filter((a) => a.is_simulated);
      attendance = attendance.filter((a) => !a.is_simulated);
      return { rows: removed.map((r) => ({ id: r.id })) };
    }
    if (/INSERT INTO fingerprint_templates/i.test(normalized)) {
      const [user_id, finger_position, template_hash, is_simulated, enrolled_by] = params;
      const row = { id: nextTemplateId++, user_id, finger_position, template_hash, is_simulated, enrolled_by, enrolled_at: new Date().toISOString() };
      templates.push(row);
      return { rows: [row] };
    }
    if (/SELECT id FROM attendance_records WHERE user_id = \$1 AND attendance_date = \$2/i.test(normalized)) {
      const found = attendance.find((a) => a.user_id === Number(params[0]) && a.attendance_date === params[1]);
      return { rows: found ? [{ id: found.id }] : [] };
    }
    if (/INSERT INTO attendance_records/i.test(normalized)) {
      const row = {
        id: nextAttendanceId++,
        user_id: params[0],
        attendance_date: params[1],
        check_in_at: params[2].toISOString(),
        check_out_at: null,
        duration_minutes: null,
        method: "manual",
        check_out_method: null,
        verification_result: "manual_entry",
        approval_status: "approved",
        status: "incomplete",
        entered_by_admin: true,
        is_simulated: false,
        entry_reason: params[10] || ""
      };
      attendance.push(row);
      return { rows: [{ id: row.id }] };
    }
    if (/FROM attendance_records ar JOIN users u/i.test(normalized)) {
      return {
        rows: attendance.map((r) => {
          const u = users.find((x) => x.id === r.user_id);
          return { ...r, employee_code: u.employee_code, employee_name: u.name, employee_role: u.role };
        })
      };
    }
    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const row = { id: nextAuditId++, time: new Date().toISOString(), actor, actor_id, actor_role, action, entity, old_value, new_value, summary };
      auditLog.push(row);
      return { rows: [row] };
    }
    throw new Error("Unsupported query in scanner-mode test pool: " + normalized);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Scanner Mode Enforcement & Cleanup", () => {
  let pool;

  before(async () => {
    if (process.env.TEST_DATABASE_URL) {
      pool = createPool(process.env.TEST_DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query("TRUNCATE sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE");
    } else {
      pool = createMinimalPool();
    }

    await seedAdmin(pool, {
      name: "Rajesh Kumar",
      username: "admin",
      password: "AdminPassword123"
    });
  });

  after(async () => {
    await pool.end();
  });

  it("refuses to start in simulator mode when NODE_ENV=production", () => {
    assert.throws(() => {
      assertServerConfig({
        databaseUrl: "postgresql://localhost/test",
        sessionSecret: "strong-secret-value-123456",
        scannerMode: "simulator",
        isProduction: true
      });
    }, /NODE_ENV=production/i);

    assert.throws(() => {
      createApp({
        pool,
        config: {
          sessionSecret: "strong-secret-value-123456",
          scannerMode: "simulator",
          cookieName: "hpg_sid",
          sessionTtlMs: 3600000,
          isProduction: true
        },
        rootDir: path.resolve(__dirname, "..")
      });
    }, /NODE_ENV=production/i);
  });

  it("with SCANNER_MODE=none: returns unavailable error, rejects simulator templates, saves nothing, and still allows manual attendance", async () => {
    const appNone = createApp({
      pool,
      config: {
        sessionSecret: "test-secret-none-mode",
        scannerMode: "none",
        cookieName: "hpg_sid",
        sessionTtlMs: 3600000,
        isProduction: false
      },
      rootDir: path.resolve(__dirname, "..")
    });

    const agent = request.agent(appNone);
    await agent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    const statusRes = await agent.get("/api/scanner/status");
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.mode, "none");
    assert.equal(statusRes.body.available, false);

    // Attempt enrollment without scanner -> 503 error and nothing saved
    const enrollFail = await agent.post("/api/employees/EMP-001/fingers").send({
      fingerPosition: "thumb"
    });
    assert.equal(enrollFail.status, 503);
    assert.match(enrollFail.body.error, /Fingerprint scanner not available/i);

    // Attempt sneaking a simulator template when SCANNER_MODE=none -> 403 rejected
    const sneakFail = await agent.post("/api/employees/EMP-001/fingers").send({
      fingerPosition: "thumb",
      protectedTemplate: "sim-tpl-fake-123456"
    });
    assert.equal(sneakFail.status, 403);

    // Fingers stay Not enrolled
    const fingersRes = await agent.get("/api/employees/EMP-001/fingers");
    assert.equal(fingersRes.status, 200);
    assert.ok(fingersRes.body.fingers.every((f) => f.enrolled === false));

    // Attempt kiosk scan without scanner -> 503 error
    const scanFail = await agent.post("/api/attendance/scan").send({ employeeId: "EMP-001" });
    assert.equal(scanFail.status, 503);
    assert.match(scanFail.body.error, /Fingerprint scanner not available/i);

    // Manual attendance STILL works when SCANNER_MODE=none
    const manualRes = await agent.post("/api/attendance/manual").send({
      employeeId: "EMP-001",
      attendanceDate: "2026-12-13",
      checkInAt: "2026-12-13T03:30:00Z",
      reason: "Scanner not connected yet"
    });
    assert.equal(manualRes.status, 201);
    assert.equal(manualRes.body.record.method, "manual");
    assert.equal(manualRes.body.record.isSimulated, false);
  });

  it("with SCANNER_MODE=device: reports not implemented and saves nothing", async () => {
    const appDevice = createApp({
      pool,
      config: {
        sessionSecret: "test-secret-device-mode",
        scannerMode: "device",
        cookieName: "hpg_sid",
        sessionTtlMs: 3600000,
        isProduction: false
      },
      rootDir: path.resolve(__dirname, "..")
    });

    const agent = request.agent(appDevice);
    await agent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    const statusRes = await agent.get("/api/scanner/status");
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.mode, "device");
    assert.equal(statusRes.body.available, false);
    assert.match(statusRes.body.message, /not implemented/i);

    const enrollRes = await agent.post("/api/employees/EMP-001/fingers").send({
      fingerPosition: "thumb"
    });
    assert.equal(enrollRes.status, 501);
    assert.match(enrollRes.body.error, /not implemented/i);
  });

  it("in simulator mode: shows simulated banner in UI, marks templates isSimulated=true, and cleanup script removes only simulated data", async () => {
    const enrollHtml = fs.readFileSync(path.resolve(__dirname, "../pages/finger-enrollment.html"), "utf8");
    const kioskHtml = fs.readFileSync(path.resolve(__dirname, "../pages/attendance-kiosk.html"), "utf8");
    assert.ok(enrollHtml.includes("Simulated scanner. Not real fingerprints."));
    assert.ok(kioskHtml.includes("Simulated scanner. Not real fingerprints."));
    assert.ok(kioskHtml.includes("Ask office staff to mark attendance manually"));

    const appSim = createApp({
      pool,
      config: {
        sessionSecret: "test-secret-sim-mode",
        scannerMode: "simulator",
        cookieName: "hpg_sid",
        sessionTtlMs: 3600000,
        isProduction: false
      },
      rootDir: path.resolve(__dirname, "..")
    });

    const agent = request.agent(appSim);
    await agent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    const statusRes = await agent.get("/api/scanner/status");
    assert.equal(statusRes.body.mode, "simulator");
    assert.equal(statusRes.body.isSimulated, true);
    assert.equal(statusRes.body.message, "Simulated scanner. Not real fingerprints.");

    const enrollRes = await agent.post("/api/employees/EMP-001/fingers").send({
      fingerPosition: "thumb",
      protectedTemplate: "sim-tpl-emp001-thumb-999"
    });
    assert.equal(enrollRes.status, 201);
    const thumb = enrollRes.body.fingers.find((f) => f.fingerPosition === "thumb");
    assert.equal(thumb.enrolled, true);
    assert.equal(thumb.isSimulated, true);

    const preview = await findSimulatorData(pool);
    assert.equal(preview.templates.length, 1);

    const cleaned = await deleteSimulatorData(pool);
    assert.equal(cleaned.deletedTemplates, 1);

    const afterClean = await findSimulatorData(pool);
    assert.equal(afterClean.templates.length, 0);
  });
});
