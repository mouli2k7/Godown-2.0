const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");

function createProfilesMemoryPool() {
  let nextUserId = 1;
  let nextAuditId = 1;
  let nextReqId = 1;
  let users = [];
  let userProfileDetails = [];
  let profileChangeRequests = [];
  let sessions = [];
  let sessionPortalSwitches = [];
  let portalTabSessions = [];
  let auditLog = [];
  let fingers = [];
  let attendance = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId,
        nextAuditId,
        nextReqId,
        users,
        userProfileDetails,
        profileChangeRequests,
        sessions,
        sessionPortalSwitches,
        portalTabSessions,
        auditLog,
        fingers,
        attendance
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextAuditId = s.nextAuditId;
    nextReqId = s.nextReqId;
    users = s.users;
    userProfileDetails = s.userProfileDetails;
    profileChangeRequests = s.profileChangeRequests;
    sessions = s.sessions;
    sessionPortalSwitches = s.sessionPortalSwitches;
    portalTabSessions = s.portalTabSessions;
    auditLog = s.auditLog;
    fingers = s.fingers;
    attendance = s.attendance;
  }

  function joinProfileReq(r) {
    const u = users.find((x) => x.id === r.user_id) || {};
    const rev = users.find((x) => x.id === r.reviewed_by) || {};
    return {
      ...r,
      employee_code: u.employee_code || "",
      employee_name: u.name || "",
      role: u.role || "",
      reviewed_by_name: rev.name || ""
    };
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
          joined_date: "2026-12-16",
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
        joined_date: joined_date || "2026-12-16",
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
    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\)$/i.test(normalized)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/SELECT employee_code FROM users/i.test(normalized)) {
      return { rows: users.map((u) => ({ employee_code: u.employee_code })) };
    }
    if (/SELECT .+ FROM users ORDER BY id ASC/i.test(normalized)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\)/i.test(normalized)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === t || u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(username\) = LOWER\(\$1\) AND id <> \$2/i.test(normalized)) {
      const t = String(params[0] || "").toLowerCase();
      const excludeId = Number(params[1]);
      const row = users.find((u) => u.username.toLowerCase() === t && u.id !== excludeId);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE id = \$1/i.test(normalized)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(normalized)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/UPDATE users SET name = \$1, username = \$2, password_hash = \$3, phone = \$4 WHERE id = \$5/i.test(normalized)) {
      const [name, username, password_hash, phone, id] = params;
      const idx = users.findIndex((u) => u.id === Number(id));
      if (idx === -1) return { rows: [] };
      users[idx] = { ...users[idx], name, username, password_hash, phone };
      return { rows: [users[idx]] };
    }

    if (/INSERT INTO user_profile_details/i.test(normalized)) {
      const [user_id, email, designation, credential_encrypted] = params;
      const idx = userProfileDetails.findIndex((d) => d.user_id === Number(user_id));
      if (idx === -1) {
        userProfileDetails.push({
          user_id: Number(user_id),
          email,
          designation,
          credential_encrypted,
          updated_at: new Date().toISOString()
        });
      } else {
        const cur = userProfileDetails[idx];
        userProfileDetails[idx] = {
          ...cur,
          email,
          designation,
          credential_encrypted: credential_encrypted ? credential_encrypted : cur.credential_encrypted,
          updated_at: new Date().toISOString()
        };
      }
      return { rows: [] };
    }
    if (/FROM user_profile_details WHERE user_id = \$1/i.test(normalized)) {
      const row = userProfileDetails.find((d) => d.user_id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/FROM user_profile_details/i.test(normalized)) {
      return { rows: userProfileDetails };
    }

    if (/SELECT id FROM profile_change_requests WHERE user_id = \$1 AND status = 'pending'/i.test(normalized)) {
      const row = profileChangeRequests.find((r) => r.user_id === Number(params[0]) && r.status === "pending");
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/INSERT INTO profile_change_requests/i.test(normalized)) {
      const [
        user_id, old_name, old_designation, old_phone, old_email, old_username,
        new_name, new_designation, new_phone, new_email, new_username,
        new_password_hash, new_credential_encrypted, has_password_change, reason
      ] = params;
      const id = nextReqId++;
      const row = {
        id,
        request_code: `PCR-${String(id).padStart(4, "0")}`,
        user_id: Number(user_id),
        status: "pending",
        old_name,
        old_designation,
        old_phone,
        old_email,
        old_username,
        new_name,
        new_designation,
        new_phone,
        new_email,
        new_username,
        new_password_hash,
        new_credential_encrypted,
        has_password_change,
        reason,
        requested_at: new Date().toISOString(),
        reviewed_by: null,
        reviewed_at: null,
        review_comment: ""
      };
      profileChangeRequests.push(row);
      return { rows: [{ id: row.id }] };
    }
    if (/UPDATE profile_change_requests SET status = '(approved|rejected)'/i.test(normalized)) {
      const status = /status = 'approved'/i.test(normalized) ? "approved" : "rejected";
      const [reviewed_by, review_comment, id] = params;
      const idx = profileChangeRequests.findIndex((r) => r.id === Number(id));
      if (idx !== -1) {
        profileChangeRequests[idx] = {
          ...profileChangeRequests[idx],
          status,
          reviewed_by: Number(reviewed_by),
          reviewed_at: new Date().toISOString(),
          review_comment
        };
      }
      return { rows: [] };
    }
    if (/FROM profile_change_requests r JOIN users u ON u\.id = r\.user_id/i.test(normalized)) {
      if (/WHERE r\.id = \$1/i.test(normalized)) {
        const found = profileChangeRequests.find((r) => r.id === Number(params[0]));
        return { rows: found ? [joinProfileReq(found)] : [] };
      }
      if (/WHERE LOWER\(r\.request_code\) = LOWER\(\$1\)/i.test(normalized)) {
        const found = profileChangeRequests.find(
          (r) => r.request_code.toLowerCase() === String(params[0] || "").toLowerCase()
        );
        return { rows: found ? [joinProfileReq(found)] : [] };
      }
      let rows = [...profileChangeRequests];
      if (/WHERE r\.user_id = \$1/i.test(normalized)) {
        rows = rows.filter((r) => r.user_id === Number(params[0]));
        if (/AND r\.status = \$2/i.test(normalized)) {
          rows = rows.filter((r) => r.status === params[1]);
        }
      } else if (/WHERE r\.status = \$1/i.test(normalized)) {
        rows = rows.filter((r) => r.status === params[0]);
      }
      rows.sort((a, b) => b.id - a.id);
      return { rows: rows.map(joinProfileReq) };
    }

    if (/INSERT INTO sessions/i.test(normalized)) {
      const [sid, user_id, expires_at, max_idle_minutes = null] = params;
      sessions = sessions.filter((s) => s.sid !== sid);
      sessions.push({ sid, user_id: Number(user_id), expires_at, max_idle_minutes, last_activity_at: new Date().toISOString() });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u ON u\.id = s\.user_id WHERE s\.sid = \$1/i.test(normalized)) {
      const s = sessions.find((x) => x.sid === params[0] && new Date(x.expires_at).getTime() > Date.now());
      if (!s) return { rows: [] };
      const u = users.find((x) => x.id === s.user_id && x.active);
      if (!u) return { rows: [] };
      return { rows: [{ ...u, last_activity_at: s.last_activity_at, max_idle_minutes: s.max_idle_minutes }] };
    }
    if (/INSERT INTO session_portal_switches/i.test(normalized)) {
      const [sid, admin_user_id, target_user_id] = params;
      sessionPortalSwitches = sessionPortalSwitches.filter((x) => x.sid !== sid);
      sessionPortalSwitches.push({ sid, admin_user_id: Number(admin_user_id), target_user_id: Number(target_user_id) });
      return { rows: [] };
    }
    if (/FROM session_portal_switches sps JOIN users tu/i.test(normalized)) {
      const sw = sessionPortalSwitches.find((x) => x.sid === params[0]);
      if (!sw) return { rows: [] };
      const target = users.find((u) => u.id === sw.target_user_id && u.active);
      return { rows: target ? [target] : [] };
    }
    if (/DELETE FROM session_portal_switches WHERE sid = \$1/i.test(normalized)) {
      sessionPortalSwitches = sessionPortalSwitches.filter((x) => x.sid !== params[0]);
      return { rows: [] };
    }
    if (/INSERT INTO portal_tab_sessions/i.test(normalized)) {
      const [portal_token_hash, sid, admin_user_id, target_user_id] = params;
      portalTabSessions = portalTabSessions.filter((x) => x.portal_token_hash !== portal_token_hash);
      portalTabSessions.push({ portal_token_hash, sid, admin_user_id: Number(admin_user_id), target_user_id: Number(target_user_id) });
      return { rows: [] };
    }
    if (/FROM portal_tab_sessions pts JOIN users tu/i.test(normalized)) {
      const [portalHash, sid] = params;
      const tab = portalTabSessions.find((x) => x.portal_token_hash === portalHash && x.sid === sid);
      if (!tab) return { rows: [] };
      const target = users.find((u) => u.id === tab.target_user_id && u.active);
      return { rows: target ? [target] : [] };
    }
    if (/DELETE FROM portal_tab_sessions WHERE portal_token_hash = \$1/i.test(normalized)) {
      portalTabSessions = portalTabSessions.filter((x) => x.portal_token_hash !== params[0]);
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE user_id = \$1 AND sid <> \$2/i.test(normalized)) {
      sessions = sessions.filter((s) => !(s.user_id === Number(params[0]) && s.sid !== params[1]));
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE user_id = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.user_id !== Number(params[0]));
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE sid = \$1/i.test(normalized)) {
      sessions = sessions.filter((s) => s.sid !== params[0]);
      return { rows: [] };
    }

    if (/FROM fingerprint_templates WHERE user_id = \$1/i.test(normalized)) {
      return { rows: fingers.filter((f) => f.user_id === Number(params[0])) };
    }
    if (/FROM attendance_records WHERE user_id = \$1/i.test(normalized)) {
      return { rows: attendance.filter((a) => a.user_id === Number(params[0])) };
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
    if (/FROM audit_log/i.test(normalized)) {
      return { rows: [...auditLog].reverse() };
    }

    throw new Error(`Unsupported query in profiles test pool: ${normalized}`);
  }

  return {
    query: executeQuery,
    async connect() {
      return { query: executeQuery, release() {} };
    },
    async end() {},
    _raw: {
      getDetails: () => userProfileDetails,
      getRequests: () => profileChangeRequests,
      getAudit: () => auditLog
    }
  };
}

describe("Staff Profiles, Profile Change Requests & Admin Portal Access", () => {
  const testDbUrl = process.env.TEST_DATABASE_URL || "";
  const usingRealPg = Boolean(testDbUrl);
  let pool;
  let app;
  let adminAgent;
  let deliveryAgent;
  let deliveryEmpCode;

  before(async () => {
    if (usingRealPg) {
      pool = createPool(testDbUrl);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE TABLE portal_tab_sessions, session_portal_switches, profile_change_requests, user_profile_details, trip_requests, trip_revisions, correction_requests, incoming_stock, pending_orders, planning_settings, trips, physical_stock_counts, stock_ledger_entries, attendance_records, fingerprint_templates, mfa_challenges, totp_recovery_codes, trusted_kiosk_devices, sessions, audit_log, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createProfilesMemoryPool();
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
        sessionSecret: "profile-test-session-secret-0123456789abcdef",
        biometricKey: "profile-test-biometric-secret-0123456789abcdef",
        scannerMode: "simulator",
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });

    adminAgent = request.agent(app);
    deliveryAgent = request.agent(app);

    const loginAdmin = await adminAgent.post("/api/auth/login").send({
      username: "admin",
      password: "AdminPassword123"
    });
    assert.equal(loginAdmin.status, 200);

    const createDel = await adminAgent.post("/api/users").send({
      name: "Ramesh Delivery",
      username: "delivery1",
      password: "DeliveryPassword1",
      role: "delivery",
      designation: "Route Agent",
      email: "ramesh@rgc.example",
      phone: "9876543210"
    });
    assert.equal(createDel.status, 201);
    deliveryEmpCode = createDel.body.employee.employeeCode;

    const loginDel = await deliveryAgent.post("/api/auth/login").send({
      username: "delivery1",
      password: "DeliveryPassword1"
    });
    assert.equal(loginDel.status, 200);
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("shows Admin profile with name, designation, phone, mail ID, user ID, password and lets Admin update directly", async () => {
    const profRes = await adminAgent.get("/api/employees/EMP-001/profile");
    assert.equal(profRes.status, 200);
    assert.equal(profRes.body.employee.name, "Rajesh Owner");
    assert.equal(profRes.body.employee.username, "admin");
    assert.equal(profRes.body.employee.loginPassword, "AdminPassword123");

    const updRes = await adminAgent.put("/api/employees/EMP-001/profile").send({
      name: "Rajesh Owner Updated",
      designation: "Managing Partner",
      phone: "9998887776",
      email: "owner@rgc.example",
      username: "owner_rajesh",
      password: "AdminPassword456"
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.body.employee.name, "Rajesh Owner Updated");
    assert.equal(updRes.body.employee.designation, "Managing Partner");
    assert.equal(updRes.body.employee.email, "owner@rgc.example");
    assert.equal(updRes.body.employee.username, "owner_rajesh");
    assert.equal(updRes.body.employee.loginPassword, "AdminPassword456");

    // Re-login with updated Admin User ID & Password
    const freshAdmin = request.agent(app);
    const reLogin = await freshAdmin.post("/api/auth/login").send({
      username: "owner_rajesh",
      password: "AdminPassword456"
    });
    assert.equal(reLogin.status, 200);
    assert.equal(reLogin.body.user.username, "owner_rajesh");

    // Verify password is stored encrypted (never plaintext) in DB
    const det = usingRealPg
      ? (await pool.query("SELECT credential_encrypted FROM user_profile_details WHERE user_id = 1")).rows[0]
      : pool._raw.getDetails().find((d) => d.user_id === 1);
    assert.ok(det.credential_encrypted.startsWith("enc-v1:"));
    assert.equal(det.credential_encrypted.includes("AdminPassword456"), false);
  });

  it("requires Admin approval when non-admin staff request User ID, password, or profile changes", async () => {
    // Non-admin cannot bypass with direct PUT
    const directPut = await deliveryAgent.put(`/api/employees/${deliveryEmpCode}/profile`).send({
      username: "hacked_id"
    });
    assert.equal(directPut.status, 403);

    // Non-admin cannot submit request for another user
    const otherReq = await deliveryAgent.post("/api/employees/EMP-001/profile-requests").send({
      name: "Someone Else"
    });
    assert.equal(otherReq.status, 403);

    // Delivery agent submits profile & User ID change request
    const submitRes = await deliveryAgent.post(`/api/employees/${deliveryEmpCode}/profile-requests`).send({
      name: "Ramesh K",
      designation: "Senior Route Agent",
      phone: "9111222333",
      email: "rameshk@rgc.example",
      username: "ramesh_route1",
      password: "NewDeliveryPassword2",
      reason: "Updating personal User ID and mail"
    });
    assert.equal(submitRes.status, 201);
    const reqCode = submitRes.body.request.requestCode;
    assert.equal(submitRes.body.request.status, "pending");

    // While pending, original User ID still applies and new User ID does NOT work yet
    const dupSubmit = await deliveryAgent.post(`/api/employees/${deliveryEmpCode}/profile-requests`).send({
      name: "Another Try"
    });
    assert.equal(dupSubmit.status, 409);

    const newLoginEarly = await request(app).post("/api/auth/login").send({
      username: "ramesh_route1",
      password: "NewDeliveryPassword2"
    });
    assert.equal(newLoginEarly.status, 401);

    // Non-admin cannot approve their own request
    const selfApprove = await deliveryAgent.post(`/api/employees/profile-requests/${reqCode}/approve`).send({});
    assert.equal(selfApprove.status, 403);

    // Admin approves request -> changes apply atomically
    const approveRes = await adminAgent.post(`/api/employees/profile-requests/${reqCode}/approve`).send({
      comment: "Verified"
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.request.status, "approved");
    assert.equal(approveRes.body.employee.username, "ramesh_route1");
    assert.equal(approveRes.body.employee.email, "rameshk@rgc.example");
    assert.equal(approveRes.body.employee.designation, "Senior Route Agent");
    assert.equal(approveRes.body.employee.loginPassword, "NewDeliveryPassword2");

    // New User ID & password now work for login, old User ID fails
    const oldLoginAfter = await request(app).post("/api/auth/login").send({
      username: "delivery1",
      password: "DeliveryPassword1"
    });
    assert.equal(oldLoginAfter.status, 401);

    const newLoginAfter = await deliveryAgent.post("/api/auth/login").send({
      username: "ramesh_route1",
      password: "NewDeliveryPassword2"
    });
    assert.equal(newLoginAfter.status, 200);
    assert.equal(newLoginAfter.body.user.username, "ramesh_route1");
  });

  it("lets Admin view all staff User IDs & passwords and open/exit another staff portal", async () => {
    // Non-admin cannot read staff credentials list
    const forbiddenCreds = await deliveryAgent.get("/api/users/credentials");
    assert.equal(forbiddenCreds.status, 403);

    const credsRes = await adminAgent.get("/api/users/credentials");
    assert.equal(credsRes.status, 200);
    const delCred = credsRes.body.employees.find((e) => e.employeeCode === deliveryEmpCode);
    assert.ok(delCred);
    assert.equal(delCred.username, "ramesh_route1");
    assert.equal(delCred.loginPassword, "NewDeliveryPassword2");

    // Non-admin cannot impersonate
    const nonAdminImp = await deliveryAgent.post("/api/auth/impersonate").send({ targetUserId: "EMP-001" });
    assert.equal(nonAdminImp.status, 403);

    // Tab-scoped portal opening keeps Tab 1 as Admin while Tab 2 uses X-Portal-Token as Delivery
    const tabImpRes = await adminAgent.post("/api/auth/impersonate").send({
      targetUserId: deliveryEmpCode,
      tabScoped: true
    });
    assert.equal(tabImpRes.status, 200);
    assert.ok(tabImpRes.body.portalToken);
    assert.equal(tabImpRes.body.user.role, "delivery");
    assert.equal(tabImpRes.body.user.impersonatedBy.portalTabScoped, true);

    // Tab 1 (no X-Portal-Token) remains Admin
    const tab1Me = await adminAgent.get("/api/auth/me");
    assert.equal(tab1Me.status, 200);
    assert.equal(tab1Me.body.user.role, "admin");
    assert.equal(tab1Me.body.user.impersonatedBy, undefined);

    // Tab 2 (with X-Portal-Token) is Delivery Staff and blocked from admin-only endpoints
    const tab2Me = await adminAgent.get("/api/auth/me").set("X-Portal-Token", tabImpRes.body.portalToken);
    assert.equal(tab2Me.status, 200);
    assert.equal(tab2Me.body.user.employeeCode, deliveryEmpCode);
    assert.equal(tab2Me.body.user.role, "delivery");
    assert.equal(tab2Me.body.user.impersonatedBy.portalTabScoped, true);

    const tab2AdminBlocked = await adminAgent
      .get("/api/users/credentials")
      .set("X-Portal-Token", tabImpRes.body.portalToken);
    assert.equal(tab2AdminBlocked.status, 403);

    // Tab 1 is still Admin even while Tab 2 is active
    const tab1Creds = await adminAgent.get("/api/users/credentials");
    assert.equal(tab1Creds.status, 200);

    // Closing Tab 2 portal via stop-impersonate clears only Tab 2's portalToken
    const stopTabRes = await adminAgent
      .post("/api/auth/stop-impersonate")
      .set("X-Portal-Token", tabImpRes.body.portalToken)
      .send({});
    assert.equal(stopTabRes.status, 200);
    assert.equal(stopTabRes.body.user.role, "admin");

    const tab2AfterStop = await adminAgent.get("/api/auth/me").set("X-Portal-Token", tabImpRes.body.portalToken);
    assert.equal(tab2AfterStop.status, 200);
    assert.equal(tab2AfterStop.body.user.role, "admin");
    assert.equal(tab2AfterStop.body.user.impersonatedBy, undefined);

    // Non-tab-scoped impersonate also still works cleanly
    const impRes = await adminAgent.post("/api/auth/impersonate").send({ targetUserId: deliveryEmpCode });
    assert.equal(impRes.status, 200);
    assert.equal(impRes.body.user.role, "delivery");
    assert.equal(impRes.body.user.impersonatedBy.role, "admin");

    const meInsidePortal = await adminAgent.get("/api/auth/me");
    assert.equal(meInsidePortal.status, 200);
    assert.equal(meInsidePortal.body.user.employeeCode, deliveryEmpCode);
    assert.equal(meInsidePortal.body.user.role, "delivery");

    // Inside delivery portal, admin-only pages/APIs are restricted just like that delivery user's portal
    const adminOnlyInside = await adminAgent.get("/api/users/credentials");
    assert.equal(adminOnlyInside.status, 403);

    // Admin returns cleanly to Admin portal
    const stopRes = await adminAgent.post("/api/auth/stop-impersonate").send({});
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.body.user.role, "admin");
    assert.equal(stopRes.body.user.impersonatedBy, undefined);

    const credsAgain = await adminAgent.get("/api/users/credentials");
    assert.equal(credsAgain.status, 200);
  });

  it("checks syntax of updated staff-profile.html, staff.html, ui.js, auth-sim.js, and api.js", () => {
    const rootDir = path.resolve(__dirname, "..");
    for (const rel of ["pages/staff-profile.html", "pages/staff.html"]) {
      const html = fs.readFileSync(path.join(rootDir, rel), "utf8");
      const m = /<script>([\s\S]*?)<\/script>\s*<\/body>/i.exec(html);
      assert.ok(m, `${rel} should have inline script`);
      assert.doesNotThrow(() => new Function(m[1]), `${rel} inline JS syntax`);
    }
    for (const rel of ["assets/js/ui.js", "assets/js/auth-sim.js", "assets/js/api.js"]) {
      const js = fs.readFileSync(path.join(rootDir, rel), "utf8");
      assert.doesNotThrow(() => new Function(js), `${rel} JS syntax`);
    }
  });
});
