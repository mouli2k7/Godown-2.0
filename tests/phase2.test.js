const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function createPhase2InMemoryPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAttendanceId = 1;
  let nextAuditId = 1;
  let users = [];
  let sessions = [];
  let templates = [];
  let attendance = [];
  let auditLog = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(JSON.stringify({ nextUserId, nextTemplateId, nextAttendanceId, nextAuditId, users, sessions, templates, attendance, auditLog }));
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextTemplateId = s.nextTemplateId;
    nextAttendanceId = s.nextAttendanceId;
    nextAuditId = s.nextAuditId;
    users = s.users;
    sessions = s.sessions;
    templates = s.templates;
    attendance = s.attendance;
    auditLog = s.auditLog;
  }

  async function executeQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(normalized)) { snapshot = cloneState(); return { rows: [] }; }
    if (/^COMMIT$/i.test(normalized)) { snapshot = null; return { rows: [] }; }
    if (/^ROLLBACK$/i.test(normalized)) { if (snapshot) restoreState(snapshot); snapshot = null; return { rows: [] }; }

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
    if (/SELECT .+ FROM users WHERE active = TRUE ORDER BY id ASC/i.test(normalized)) {
      return { rows: users.filter((u) => u.active).sort((a, b) => a.id - b.id) };
    }
    if (/SELECT .+ FROM users ORDER BY id ASC/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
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
    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\)/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target);
      return { rows: row ? [{ id: row.id }] : [] };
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

    if (/SELECT user_id, finger_position FROM fingerprint_templates/i.test(normalized)) {
      return { rows: templates };
    }
    if (/SELECT finger_position, enrolled_at, is_simulated FROM fingerprint_templates WHERE user_id = \$1/i.test(normalized)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/SELECT finger_position FROM fingerprint_templates WHERE user_id = \$1/i.test(normalized)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/SELECT id FROM fingerprint_templates WHERE user_id = \$1 AND finger_position = \$2/i.test(normalized)) {
      const row = templates.find((t) => t.user_id === Number(params[0]) && t.finger_position === params[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/INSERT INTO fingerprint_templates/i.test(normalized)) {
      const [user_id, finger_position, template_hash, is_simulated, enrolled_by] = params;
      const idx = templates.findIndex((t) => t.user_id === user_id && t.finger_position === finger_position);
      const row = { id: idx === -1 ? nextTemplateId++ : templates[idx].id, user_id, finger_position, template_hash, is_simulated, enrolled_by, enrolled_at: new Date().toISOString() };
      if (idx === -1) templates.push(row); else templates[idx] = row;
      return { rows: [row] };
    }

    if (/FROM attendance_records ar JOIN users u/i.test(normalized)) {
      const hydrate = (r) => {
        const u = users.find((usr) => usr.id === r.user_id);
        const ent = users.find((usr) => usr.id === r.entered_by);
        const coEnt = users.find((usr) => usr.id === r.check_out_entered_by);
        const rev = users.find((usr) => usr.id === r.reviewed_by);
        return {
          ...r,
          employee_code: u.employee_code,
          employee_name: u.name,
          employee_role: u.role,
          entered_by_name: ent ? ent.name : null,
          checkout_entered_by_name: coEnt ? coEnt.name : null,
          reviewed_by_name: rev ? rev.name : null
        };
      };
      if (/WHERE ar\.id = \$1/i.test(normalized)) {
        const found = attendance.find((a) => a.id === Number(params[0]));
        return { rows: found ? [hydrate(found)] : [] };
      }
      if (/WHERE ar\.attendance_date = \$1/i.test(normalized)) {
        return { rows: attendance.filter((a) => a.attendance_date === params[0]).map(hydrate) };
      }
      return { rows: [...attendance].reverse().map(hydrate) };
    }

    if (/SELECT id, attendance_date, check_in_at/i.test(normalized)) {
      return { rows: attendance.filter((a) => a.user_id === Number(params[0])) };
    }

    if (/SELECT id, user_id, attendance_date, check_in_at/i.test(normalized)) {
      const found = attendance.find((a) => a.user_id === Number(params[0]) && a.attendance_date === params[1]);
      return { rows: found ? [found] : [] };
    }

    if (/SELECT id FROM attendance_records WHERE user_id = \$1 AND attendance_date = \$2/i.test(normalized)) {
      const found = attendance.find((a) => a.user_id === Number(params[0]) && a.attendance_date === params[1]);
      return { rows: found ? [{ id: found.id }] : [] };
    }

    if (/INSERT INTO attendance_records/i.test(normalized)) {
      if (params.length === 5) {
        const [user_id, attendance_date, now, verification_result, is_simulated] = params;
        const row = {
          id: nextAttendanceId++,
          user_id,
          attendance_date,
          check_in_at: now.toISOString(),
          check_out_at: null,
          duration_minutes: null,
          method: "scanner",
          check_out_method: null,
          verification_result,
          approval_status: "approved",
          status: "incomplete",
          entered_by: null,
          entered_at: null,
          entry_reason: "",
          entered_by_admin: false,
          is_simulated,
          check_out_entered_by: null,
          check_out_entered_at: null,
          check_out_reason: "",
          reviewed_by: null,
          reviewed_at: null,
          review_note: "",
          last_scan_at: now.toISOString()
        };
        attendance.push(row);
        return { rows: [{ id: row.id }] };
      }
      const [
        user_id, attendance_date, checkInDate, checkOutDate, durationMinutes,
        checkOutMethod, approvalStatus, status, enteredBy, enteredAt,
        reason, enteredByAdmin, reviewedBy, reviewedAt
      ] = params;
      const row = {
        id: nextAttendanceId++,
        user_id,
        attendance_date,
        check_in_at: checkInDate.toISOString(),
        check_out_at: checkOutDate ? checkOutDate.toISOString() : null,
        duration_minutes: durationMinutes,
        method: "manual",
        check_out_method: checkOutMethod,
        verification_result: "manual_entry",
        approval_status: approvalStatus,
        status,
        entered_by: enteredBy,
        entered_at: enteredAt.toISOString(),
        entry_reason: reason,
        entered_by_admin: enteredByAdmin,
        check_out_entered_by: null,
        check_out_entered_at: null,
        check_out_reason: "",
        reviewed_by: reviewedBy,
        reviewed_at: reviewedAt ? reviewedAt.toISOString() : null,
        review_note: "",
        last_scan_at: null
      };
      attendance.push(row);
      return { rows: [{ id: row.id }] };
    }

    if (/UPDATE attendance_records SET check_out_at = \$1, check_out_method = 'scanner'/i.test(normalized)) {
      const [now, durationMinutes, id] = params;
      const row = attendance.find((a) => a.id === Number(id));
      row.check_out_at = now.toISOString();
      row.check_out_method = "scanner";
      row.duration_minutes = durationMinutes;
      row.status = "present";
      row.last_scan_at = now.toISOString();
      return { rows: [] };
    }

    if (/UPDATE attendance_records SET check_out_at = \$1, check_out_method = 'manual'/i.test(normalized)) {
      const [checkOutDate, durationMinutes, enteredBy, now, reason, id] = params;
      const row = attendance.find((a) => a.id === Number(id));
      row.check_out_at = checkOutDate.toISOString();
      row.check_out_method = "manual";
      row.duration_minutes = durationMinutes;
      row.status = "present";
      row.check_out_entered_by = enteredBy;
      row.check_out_entered_at = now.toISOString();
      row.check_out_reason = reason;
      row.entered_by_admin = true;
      return { rows: [] };
    }

    if (/UPDATE attendance_records SET approval_status = \$1, status = \$2/i.test(normalized)) {
      const [nextApproval, nextStatus, reviewedBy, now, note, id] = params;
      const row = attendance.find((a) => a.id === Number(id));
      row.approval_status = nextApproval;
      row.status = nextStatus;
      row.reviewed_by = reviewedBy;
      row.reviewed_at = now.toISOString();
      row.review_note = note;
      return { rows: [] };
    }

    if (/INSERT INTO audit_log/i.test(normalized)) {
      const [actor, actor_id, actor_role, action, entity, old_value, new_value, summary] = params;
      const row = { id: nextAuditId++, time: new Date().toISOString(), actor, actor_id, actor_role, action, entity, old_value, new_value, summary };
      auditLog.push(row);
      return { rows: [row] };
    }

    if (/FROM audit_log ORDER BY time DESC, id DESC/i.test(normalized)) {
      return { rows: [...auditLog].reverse() };
    }

    // Helper for test-only timestamp backdating
    if (/UPDATE test_backdate_scan/i.test(normalized)) {
      const [newTime, empId] = params;
      const u = users.find((x) => x.employee_code === empId);
      const row = attendance.find((a) => a.user_id === u.id);
      row.check_in_at = newTime.toISOString();
      row.last_scan_at = newTime.toISOString();
      return { rows: [] };
    }

    throw new Error("Unsupported query in Phase 2 test pool: " + normalized);
  }

  return {
    query: executeQuery,
    connect: async () => ({ query: executeQuery, release: () => {} }),
    end: async () => {}
  };
}

describe("Phase 2 Backend: Staff Profiles, 3-Finger Enrollment, Scanner Adapter, and Attendance", () => {
  let pool;
  let app;
  let usingRealPostgres = false;
  let adminAgent;
  let officeAgent;
  let deliveryAgent;
  let godownMgrAgent;

  const testConfig = {
    port: 0,
    sessionSecret: "test-session-secret-phase2-8811",
    scannerMode: "simulator",
    cookieName: "hpg_sid",
    sessionTtlMs: 3600 * 1000,
    isProduction: false
  };

  before(async () => {
    if (process.env.TEST_DATABASE_URL) {
      usingRealPostgres = true;
      pool = createPool(process.env.TEST_DATABASE_URL);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query("TRUNCATE sessions, audit_log, attendance_records, fingerprint_templates, users RESTART IDENTITY CASCADE");
    } else {
      pool = createPhase2InMemoryPool();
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
      loginRateLimitOptions: { windowMs: 60 * 1000, max: 20 }
    });

    adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    // Create office, delivery, and godown_manager users
    await adminAgent.post("/api/users").send({
      name: "Lakshmi Narayana",
      username: "office1",
      password: "OfficePassword1",
      role: "office",
      joinedDate: "2026-10-15"
    });

    await adminAgent.post("/api/users").send({
      name: "Ramesh Kumar",
      username: "delivery1",
      password: "DeliveryPassword1",
      role: "delivery",
      joinedDate: "2026-10-16"
    });

    await adminAgent.post("/api/users").send({
      name: "Prakash Reddy",
      username: "godownmgr",
      password: "ManagerPassword1",
      role: "godown_manager",
      joinedDate: "2026-11-01"
    });

    officeAgent = request.agent(app);
    await officeAgent.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });

    deliveryAgent = request.agent(app);
    await deliveryAgent.post("/api/auth/login").send({ username: "delivery1", password: "DeliveryPassword1" });

    godownMgrAgent = request.agent(app);
    await godownMgrAgent.post("/api/auth/login").send({ username: "godownmgr", password: "ManagerPassword1" });
  });

  after(async () => {
    await pool.end();
  });

  it("supports godown_manager role, joinedDate, and protects employee profiles (wrong role gets 403)", async () => {
    // Delivery agent can view own profile (EMP-003)
    const ownProfile = await deliveryAgent.get("/api/employees/EMP-003/profile");
    assert.equal(ownProfile.status, 200);
    assert.equal(ownProfile.body.employee.joinedDate, "2026-10-16");

    // Godown manager created cleanly with godown_manager role
    const mgrProfile = await godownMgrAgent.get("/api/employees/EMP-004/profile");
    assert.equal(mgrProfile.status, 200);
    assert.equal(mgrProfile.body.employee.role, "godown_manager");

    // Delivery agent CANNOT view another employee's profile -> 403
    const otherProfileApi = await deliveryAgent.get("/api/employees/EMP-001/profile");
    assert.equal(otherProfileApi.status, 403);

    const otherProfilePage = await deliveryAgent.get("/pages/staff-profile.html?id=EMP-001");
    assert.equal(otherProfilePage.status, 403);
  });

  it("enrolls 3 protected fingers per employee, rejects raw images, never exposes templates, and enforces admin-only 403", async () => {
    // Non-admin gets 403 on finger enrollment API & page
    assert.equal((await officeAgent.get("/pages/finger-enrollment.html")).status, 403);
    assert.equal((await officeAgent.post("/api/employees/EMP-003/fingers").send({ fingerPosition: "thumb", protectedTemplate: "sim-tpl-123456" })).status, 403);
    assert.equal((await deliveryAgent.post("/api/employees/EMP-003/fingers").send({ fingerPosition: "thumb", protectedTemplate: "sim-tpl-123456" })).status, 403);

    // Rejects raw image payloads
    const rawImgRes = await adminAgent.post("/api/employees/EMP-003/fingers").send({
      fingerPosition: "thumb",
      protectedTemplate: "data:image/png;base64,iVBORw0KGgo="
    });
    assert.equal(rawImgRes.status, 400);

    // Admin enrolls thumb, index, and middle for delivery1 (EMP-003)
    for (const finger of ["thumb", "index", "middle"]) {
      const enrollRes = await adminAgent.post("/api/employees/EMP-003/fingers").send({
        fingerPosition: finger,
        protectedTemplate: `sim-tpl-emp003-${finger}-123456`
      });
      assert.equal(enrollRes.status, 201);
    }

    // Verify templates are NEVER returned in fingers or profile API
    const fingersRes = await adminAgent.get("/api/employees/EMP-003/fingers");
    assert.equal(fingersRes.status, 200);
    assert.equal(fingersRes.body.fingers.length, 3);
    const jsonText = JSON.stringify(fingersRes.body);
    assert.ok(!jsonText.includes("template_hash") && !jsonText.includes("sim-tpl-"));
  });

  it("enforces kiosk role access (403 for wrong role), records check-in/out in UTC, and ignores repeat scans within 1 minute", async () => {
    // Delivery and godown_manager get 403 on kiosk page & scan API
    assert.equal((await deliveryAgent.get("/pages/attendance-kiosk.html")).status, 403);
    assert.equal((await deliveryAgent.post("/api/attendance/scan").send({ employeeId: "EMP-003", fingerPosition: "thumb" })).status, 403);
    assert.equal((await godownMgrAgent.post("/api/attendance/scan").send({ employeeId: "EMP-003", fingerPosition: "thumb" })).status, 403);

    // Office or Admin can operate kiosk: first scan = check-in (using index finger — any 1 of 3 works)
    const checkInRes = await officeAgent.post("/api/attendance/scan").send({
      employeeId: "EMP-003",
      fingerPosition: "index"
    });
    assert.equal(checkInRes.status, 201);
    assert.equal(checkInRes.body.action, "checked_in");
    assert.equal(checkInRes.body.record.status, "incomplete");

    // Repeat scan within 1 minute -> ignored & returns already_scanned
    const repeatRes = await officeAgent.post("/api/attendance/scan").send({
      employeeId: "EMP-003",
      fingerPosition: "middle"
    });
    assert.equal(repeatRes.status, 200);
    assert.equal(repeatRes.body.ignored, true);
    assert.equal(repeatRes.body.action, "already_scanned");
    assert.equal(repeatRes.body.record.checkOutAt, null);

    // Backdate check_in_at & last_scan_at by 90 minutes so second scan acts as check-out
    const ninetyMinsAgo = new Date(Date.now() - 90 * 60 * 1000);
    if (usingRealPostgres) {
      await pool.query(
        `UPDATE attendance_records ar
         SET check_in_at = $1, last_scan_at = $1
         FROM users u
         WHERE ar.user_id = u.id AND u.employee_code = $2`,
        [ninetyMinsAgo, "EMP-003"]
      );
    } else {
      await pool.query("UPDATE test_backdate_scan", [ninetyMinsAgo, "EMP-003"]);
    }

    const checkOutRes = await officeAgent.post("/api/attendance/scan").send({
      employeeId: "EMP-003",
      fingerPosition: "middle"
    });
    assert.equal(checkOutRes.status, 200);
    assert.equal(checkOutRes.body.action, "checked_out");
    assert.equal(checkOutRes.body.record.status, "present");
    assert.ok(checkOutRes.body.record.durationMinutes >= 89 && checkOutRes.body.record.durationMinutes <= 91);

    // Another scan on the same day after check-out -> 1 check-in + 1 check-out per day enforced
    if (usingRealPostgres) {
      await pool.query(
        `UPDATE attendance_records ar
         SET last_scan_at = $1
         FROM users u
         WHERE ar.user_id = u.id AND u.employee_code = $2`,
        [ninetyMinsAgo, "EMP-003"]
      );
    } else {
      await pool.query("UPDATE test_backdate_scan", [ninetyMinsAgo, "EMP-003"]);
    }
    const thirdScanRes = await officeAgent.post("/api/attendance/scan").send({
      employeeId: "EMP-003",
      fingerPosition: "thumb"
    });
    assert.equal(thirdScanRes.status, 200);
    assert.equal(thirdScanRes.body.ignored, true);
    assert.equal(thirdScanRes.body.action, "already_completed");
  });

  it("handles office pending manual entries (not counted until admin approves), admin forgotten check-out, and writes audit entries", async () => {
    // Non-office/non-admin gets 403 on manual attendance entry
    assert.equal(
      (await deliveryAgent.post("/api/attendance/manual").send({
        employeeId: "EMP-003",
        attendanceDate: "2026-12-10",
        checkInAt: "2026-12-10T03:30:00Z",
        reason: "Test"
      })).status,
      403
    );

    // Office staff enters manual attendance for Godown manager (EMP-004) when scanner failed -> stays pending
    const manualRes = await officeAgent.post("/api/attendance/manual").send({
      employeeId: "EMP-004",
      attendanceDate: "2026-12-11",
      checkInAt: "2026-12-11T03:30:00Z",
      checkOutAt: "2026-12-11T12:30:00Z",
      reason: "Scanner cable disconnected in morning"
    });
    assert.equal(manualRes.status, 201);
    assert.equal(manualRes.body.record.approvalStatus, "pending");
    assert.equal(manualRes.body.record.status, "pending");
    assert.equal(manualRes.body.record.method, "manual");

    // Pending entry MUST NOT be counted in approved totals for EMP-004
    const beforeApprove = await godownMgrAgent.get("/api/attendance");
    assert.equal(beforeApprove.status, 200);
    assert.equal(beforeApprove.body.summary.pendingCount, 1);
    assert.equal(beforeApprove.body.summary.presentCount, 0);
    assert.equal(beforeApprove.body.summary.totalApprovedMinutes, 0);

    // Office staff CANNOT approve or enter forgotten check-out -> 403
    assert.equal((await officeAgent.post(`/api/attendance/${manualRes.body.record.id}/approve`)).status, 403);
    assert.equal((await officeAgent.post(`/api/attendance/${manualRes.body.record.id}/reject`)).status, 403);

    // Admin approves the pending manual entry -> now counted!
    const approveRes = await adminAgent.post(`/api/attendance/${manualRes.body.record.id}/approve`).send({
      note: "Verified with godown register"
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.record.approvalStatus, "approved");
    assert.equal(approveRes.body.record.status, "present");

    const afterApprove = await godownMgrAgent.get("/api/attendance");
    assert.equal(afterApprove.body.summary.pendingCount, 0);
    assert.equal(afterApprove.body.summary.presentCount, 1);
    assert.equal(afterApprove.body.summary.totalApprovedMinutes, 540);

    // Admin creates an incomplete day and enters forgotten check-out -> marked enteredByAdmin
    const incompleteRes = await adminAgent.post("/api/attendance/manual").send({
      employeeId: "EMP-004",
      attendanceDate: "2026-12-10",
      checkInAt: "2026-12-10T04:00:00Z",
      reason: "Morning scanner outage"
    });
    assert.equal(incompleteRes.status, 201);
    assert.equal(incompleteRes.body.record.status, "incomplete");

    // Office cannot enter forgotten check-out -> 403
    assert.equal(
      (await officeAgent.post(`/api/attendance/${incompleteRes.body.record.id}/checkout`).send({
        checkOutAt: "2026-12-10T12:00:00Z",
        reason: "Office attempt"
      })).status,
      403
    );

    const checkoutRes = await adminAgent.post(`/api/attendance/${incompleteRes.body.record.id}/checkout`).send({
      checkOutAt: "2026-12-10T12:00:00Z",
      reason: "Employee left directly from plant delivery"
    });
    assert.equal(checkoutRes.status, 200);
    assert.equal(checkoutRes.body.record.enteredByAdmin, true);
    assert.equal(checkoutRes.body.record.status, "present");
    assert.equal(checkoutRes.body.record.durationMinutes, 480);

    // Non-admin cannot view another employee's attendance history -> 403
    assert.equal((await deliveryAgent.get("/api/attendance?employeeId=EMP-004")).status, 403);

    // Audit log recorded finger enrollment, manual entry, approval, and forgotten check-out
    const auditRes = await adminAgent.get("/api/audit-log");
    const actions = auditRes.body.entries.map((e) => e.action);
    assert.ok(actions.includes("finger_enrolled"));
    assert.ok(actions.includes("attendance_manual_entered"));
    assert.ok(actions.includes("attendance_manual_approved"));
    assert.ok(actions.includes("attendance_manual_checkout"));
  });

  it("provides scanner-sim.js adapter with enroll(employee) and identify() returning an employee", async () => {
    const code = fs.readFileSync(path.resolve(__dirname, "../assets/js/scanner-sim.js"), "utf8");
    const sandboxWindow = { setTimeout };
    const fn = new Function("window", code);
    fn(sandboxWindow);

    const emp = { id: "EMP-003", employeeCode: "EMP-003", name: "Ramesh Kumar", enrolledFingers: ["thumb", "index"] };

    // Default mode is "none" and must refuse to pretend a scanner exists
    assert.equal(sandboxWindow.HPG_SCANNER.getMode(), "none");
    const noneEnroll = await sandboxWindow.HPG_SCANNER.enroll(emp, "thumb", { delayMs: 0 });
    assert.equal(noneEnroll.ok, false);
    assert.match(noneEnroll.error, /not available/i);

    sandboxWindow.HPG_SCANNER.setMode("simulator");
    const enrollOut = await sandboxWindow.HPG_SCANNER.enroll(emp, "thumb", { delayMs: 0 });
    assert.equal(enrollOut.ok, true);
    assert.ok(enrollOut.protectedTemplate.startsWith("sim-tpl-"));

    const idOut = await sandboxWindow.HPG_SCANNER.identify([emp], { selectedEmployeeId: "EMP-003", delayMs: 0 });
    assert.equal(idOut.ok, true);
    assert.equal(idOut.employee.id, "EMP-003");
    assert.equal(idOut.fingerPosition, "thumb");

    const failOut = await sandboxWindow.HPG_SCANNER.identify([emp], { outcome: "not_matched", delayMs: 0 });
    assert.equal(failOut.ok, false);
    assert.equal(failOut.status, "not_matched");
  });

  it("formats displayed IST timestamps and kiosk clock in 12-hour format (AM/PM)", () => {
    const { formatIstDateTime } = require("../backend/src/utils/dateIst");
    const afternoon = formatIstDateTime("2026-12-18T11:35:00Z"); // 17:05 IST -> 05:05 PM IST
    const midnight = formatIstDateTime("2026-12-18T18:35:00Z");  // 00:05 IST -> 12:05 AM IST
    assert.match(afternoon, /\b0?5:05\s+PM\s+IST$/);
    assert.match(midnight, /\b12:05\s+AM\s+IST$/);

    const uiJs = fs.readFileSync(path.resolve(__dirname, "../assets/js/ui.js"), "utf8");
    const kioskHtml = fs.readFileSync(path.resolve(__dirname, "../pages/attendance-kiosk.html"), "utf8");
    assert.ok(!/hour12:\s*false/.test(uiJs), "ui.js must use 12-hour format, not hour12: false");
    assert.ok(!/hour12:\s*false/.test(kioskHtml), "attendance-kiosk.html must use 12-hour format, not hour12: false");
  });
});
