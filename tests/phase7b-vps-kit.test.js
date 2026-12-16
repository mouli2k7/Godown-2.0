const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { runMigrations } = require("../backend/scripts/migrate");
const { seedAdmin } = require("../backend/scripts/seed");
const { generateTotpCode } = require("../backend/src/utils/totp");

const SESSION_SECRET = "phase7b-session-secret-0123456789abcdef";
const BIOMETRIC_SECRET = "phase7b-biometric-secret-0123456789abcd";

function createPhase7bMemoryPool() {
  let nextUserId = 1;
  let nextTemplateId = 1;
  let nextAttendanceId = 1;
  let nextLedgerId = 1;
  let nextTripId = 1;
  let nextAuditId = 1;
  let nextKioskId = 1;
  let nextRecoveryId = 1;

  let users = [];
  let sessions = [];
  let mfaChallenges = [];
  let recoveryCodes = [];
  let kiosks = [];
  let templates = [];
  let attendance = [];
  let ledger = [];
  let trips = [];
  let auditLog = [];
  let snapshot = null;

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        nextUserId, nextTemplateId, nextAttendanceId, nextLedgerId, nextTripId,
        nextAuditId, nextKioskId, nextRecoveryId,
        users, sessions, mfaChallenges, recoveryCodes, kiosks,
        templates, attendance, ledger, trips, auditLog
      })
    );
  }

  function restoreState(s) {
    nextUserId = s.nextUserId;
    nextTemplateId = s.nextTemplateId;
    nextAttendanceId = s.nextAttendanceId;
    nextLedgerId = s.nextLedgerId;
    nextTripId = s.nextTripId;
    nextAuditId = s.nextAuditId;
    nextKioskId = s.nextKioskId;
    nextRecoveryId = s.nextRecoveryId;
    users = s.users;
    sessions = s.sessions;
    mfaChallenges = s.mfaChallenges;
    recoveryCodes = s.recoveryCodes;
    kiosks = s.kiosks;
    templates = s.templates;
    attendance = s.attendance;
    ledger = s.ledger;
    trips = s.trips;
    auditLog = s.auditLog;
  }

  async function executeQuery(sql, params = []) {
    const n = sql.replace(/\s+/g, " ").trim();

    if (/^BEGIN$/i.test(n)) { snapshot = cloneState(); return { rows: [] }; }
    if (/^COMMIT$/i.test(n)) { snapshot = null; return { rows: [] }; }
    if (/^ROLLBACK$/i.test(n)) { if (snapshot) restoreState(snapshot); snapshot = null; return { rows: [] }; }
    if (/^SELECT pg_advisory_xact_lock/i.test(n) || /^SELECT 1$/i.test(n)) return { rows: [{ ok: 1 }] };

    // USERS
    if (/INSERT INTO users/i.test(n)) {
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
          created_at: new Date().toISOString(),
          totp_enabled: false,
          totp_secret_encrypted: null,
          totp_pending_secret_encrypted: null,
          totp_failed_attempts: 0,
          totp_locked_until: null,
          totp_last_used_step: null,
          totp_enabled_at: null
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
        created_at: new Date().toISOString(),
        totp_enabled: false,
        totp_secret_encrypted: null,
        totp_pending_secret_encrypted: null,
        totp_failed_attempts: 0,
        totp_locked_until: null,
        totp_last_used_step: null,
        totp_enabled_at: null
      };
      users.push(row);
      return { rows: [row] };
    }
    if (/SELECT id, employee_code, username, role FROM users/i.test(n)) {
      const target = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === target || u.role === "admin");
      return { rows: row ? [row] : [] };
    }
    if (/SELECT employee_code FROM users/i.test(n)) {
      return { rows: users.map((u) => ({ employee_code: u.employee_code })) };
    }
    if (/SELECT id FROM users WHERE LOWER\(username\) = LOWER\(\$1\)/i.test(n)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === t);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/SELECT id, totp_enabled, totp_secret_encrypted, totp_pending_secret_encrypted/i.test(n)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT id, password_hash, totp_enabled, totp_secret_encrypted FROM users/i.test(n)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\)/i.test(n)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username.toLowerCase() === t || u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(n)) {
      const t = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE id = \$1/i.test(n)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT .+ FROM users WHERE active = TRUE/i.test(n)) {
      return { rows: users.filter((u) => u.active).sort((a, b) => a.id - b.id) };
    }
    if (/SELECT .+ FROM users ORDER BY id ASC/i.test(n) || /SELECT id, employee_code, name, role, active FROM users/i.test(n)) {
      return { rows: [...users].sort((a, b) => a.id - b.id) };
    }
    if (/UPDATE users SET totp_pending_secret_encrypted = \$1 WHERE id = \$2/i.test(n)) {
      const u = users.find((x) => x.id === Number(params[1]));
      if (u) u.totp_pending_secret_encrypted = params[0];
      return { rows: [] };
    }
    if (/UPDATE users SET totp_enabled = TRUE/i.test(n)) {
      const u = users.find((x) => x.id === Number(params[1]));
      if (u) {
        u.totp_enabled = true;
        u.totp_secret_encrypted = u.totp_pending_secret_encrypted;
        u.totp_pending_secret_encrypted = null;
        u.totp_failed_attempts = 0;
        u.totp_locked_until = null;
        u.totp_last_used_step = params[0];
        u.totp_enabled_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (/UPDATE users SET totp_failed_attempts = \$1/i.test(n)) {
      const u = users.find((x) => x.id === Number(params[2]));
      if (u) {
        u.totp_failed_attempts = params[0];
        if (params[1]) u.totp_locked_until = params[1];
      }
      return { rows: [] };
    }
    if (/UPDATE users SET totp_failed_attempts = 0, totp_locked_until = NULL, totp_last_used_step/i.test(n)) {
      const u = users.find((x) => x.id === Number(params[1]));
      if (u) {
        u.totp_failed_attempts = 0;
        u.totp_locked_until = null;
        if (params[0] !== null && params[0] !== undefined) u.totp_last_used_step = params[0];
      }
      return { rows: [] };
    }
    if (/UPDATE users SET totp_enabled = FALSE/i.test(n)) {
      const u = users.find((x) => x.id === Number(params[0]));
      if (u) {
        u.totp_enabled = false;
        u.totp_secret_encrypted = null;
        u.totp_pending_secret_encrypted = null;
        u.totp_failed_attempts = 0;
        u.totp_locked_until = null;
        u.totp_last_used_step = null;
        u.totp_enabled_at = null;
      }
      return { rows: [] };
    }

    // SESSIONS & MFA
    if (/INSERT INTO sessions/i.test(n)) {
      const [sid, user_id, expires_at, max_idle_minutes] = params;
      sessions.push({
        sid,
        user_id,
        expires_at: expires_at instanceof Date ? expires_at.toISOString() : expires_at,
        last_activity_at: new Date().toISOString(),
        max_idle_minutes: max_idle_minutes || null
      });
      return { rows: [] };
    }
    if (/FROM sessions s JOIN users u/i.test(n)) {
      const sid = params[0];
      const s = sessions.find((x) => x.sid === sid && new Date(x.expires_at).getTime() > Date.now());
      if (!s) return { rows: [] };
      const u = users.find((x) => x.id === s.user_id && x.active);
      if (!u) return { rows: [] };
      return { rows: [{ ...u, last_activity_at: s.last_activity_at, max_idle_minutes: s.max_idle_minutes }] };
    }
    if (/UPDATE sessions SET last_activity_at = NOW\(\) WHERE sid = \$1/i.test(n)) {
      const s = sessions.find((x) => x.sid === params[0]);
      if (s) s.last_activity_at = new Date().toISOString();
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE sid = \$1/i.test(n)) {
      sessions = sessions.filter((x) => x.sid !== params[0]);
      return { rows: [] };
    }

    if (/INSERT INTO mfa_challenges/i.test(n)) {
      mfaChallenges.push({
        challenge_hash: params[0],
        user_id: Number(params[1]),
        expires_at: params[2] instanceof Date ? params[2].toISOString() : params[2]
      });
      return { rows: [] };
    }
    if (/FROM mfa_challenges c JOIN users u/i.test(n)) {
      const ch = mfaChallenges.find((c) => c.challenge_hash === params[0] && new Date(c.expires_at).getTime() > Date.now());
      if (!ch) return { rows: [] };
      const u = users.find((x) => x.id === ch.user_id && x.active);
      return { rows: u ? [{ ...ch, ...u }] : [] };
    }
    if (/DELETE FROM mfa_challenges WHERE challenge_hash = \$1/i.test(n)) {
      mfaChallenges = mfaChallenges.filter((c) => c.challenge_hash !== params[0]);
      return { rows: [] };
    }

    if (/DELETE FROM totp_recovery_codes WHERE user_id = \$1/i.test(n)) {
      recoveryCodes = recoveryCodes.filter((r) => r.user_id !== Number(params[0]));
      return { rows: [] };
    }
    if (/INSERT INTO totp_recovery_codes/i.test(n)) {
      recoveryCodes.push({ id: nextRecoveryId++, user_id: Number(params[0]), code_hash: params[1], used_at: null });
      return { rows: [] };
    }
    if (/SELECT COUNT\(\*\)::int AS cnt FROM totp_recovery_codes/i.test(n)) {
      const cnt = recoveryCodes.filter((r) => r.user_id === Number(params[0]) && !r.used_at).length;
      return { rows: [{ cnt }] };
    }
    if (/SELECT id FROM totp_recovery_codes WHERE user_id = \$1 AND code_hash = \$2 AND used_at IS NULL/i.test(n)) {
      const found = recoveryCodes.find((r) => r.user_id === Number(params[0]) && r.code_hash === params[1] && !r.used_at);
      return { rows: found ? [{ id: found.id }] : [] };
    }
    if (/UPDATE totp_recovery_codes SET used_at = NOW\(\) WHERE id = \$1/i.test(n)) {
      const rec = recoveryCodes.find((r) => r.id === Number(params[0]));
      if (rec) rec.used_at = new Date().toISOString();
      return { rows: [] };
    }

    // TRUSTED KIOSK DEVICES
    if (/FROM trusted_kiosk_devices d/i.test(n)) {
      return {
        rows: kiosks.map((k) => {
          const reg = users.find((u) => u.id === k.registered_by);
          const rev = users.find((u) => u.id === k.revoked_by);
          return { ...k, registered_by_name: reg ? reg.name : null, revoked_by_name: rev ? rev.name : null };
        })
      };
    }
    if (/INSERT INTO trusted_kiosk_devices/i.test(n)) {
      const id = nextKioskId++;
      const row = {
        id,
        device_code: `KIOSK-${String(id).padStart(4, "0")}`,
        device_name: params[0],
        device_scope: params[1],
        token_hash: params[2],
        active: true,
        registered_by: Number(params[3]),
        registered_at: new Date().toISOString(),
        last_seen_at: null,
        revoked_by: null,
        revoked_at: null,
        revoked_reason: ""
      };
      kiosks.push(row);
      return { rows: [row] };
    }
    if (/SELECT \* FROM trusted_kiosk_devices WHERE id = \$1/i.test(n)) {
      const row = kiosks.find((k) => k.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/SELECT \* FROM trusted_kiosk_devices WHERE LOWER\(device_code\) = LOWER\(\$1\)/i.test(n)) {
      const t = String(params[0] || "").toLowerCase();
      const row = kiosks.find((k) => k.device_code.toLowerCase() === t);
      return { rows: row ? [row] : [] };
    }
    if (/SELECT \* FROM trusted_kiosk_devices WHERE token_hash = \$1 AND active = TRUE/i.test(n)) {
      const row = kiosks.find((k) => k.token_hash === params[0] && k.active);
      return { rows: row ? [row] : [] };
    }
    if (/UPDATE trusted_kiosk_devices SET active = FALSE/i.test(n)) {
      const row = kiosks.find((k) => k.id === Number(params[2]));
      if (row) {
        row.active = false;
        row.revoked_by = Number(params[0]);
        row.revoked_at = new Date().toISOString();
        row.revoked_reason = params[1];
      }
      return { rows: row ? [row] : [] };
    }
    if (/UPDATE trusted_kiosk_devices SET last_seen_at = NOW\(\) WHERE id = \$1/i.test(n)) {
      const row = kiosks.find((k) => k.id === Number(params[0]));
      if (row) row.last_seen_at = new Date().toISOString();
      return { rows: [] };
    }

    // FINGERS & ATTENDANCE
    if (/SELECT id FROM fingerprint_templates WHERE user_id = \$1 AND finger_position = \$2/i.test(n)) {
      const r = templates.find((t) => t.user_id === Number(params[0]) && t.finger_position === params[1]);
      return { rows: r ? [{ id: r.id }] : [] };
    }
    if (/SELECT finger_position, enrolled_at, is_simulated FROM fingerprint_templates/i.test(n)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/SELECT finger_position FROM fingerprint_templates WHERE user_id = \$1/i.test(n)) {
      return { rows: templates.filter((t) => t.user_id === Number(params[0])) };
    }
    if (/INSERT INTO fingerprint_templates/i.test(n)) {
      const [user_id, finger_position, template_hash, is_simulated, enrolled_by] = params;
      const idx = templates.findIndex((t) => t.user_id === user_id && t.finger_position === finger_position);
      const row = { id: idx === -1 ? nextTemplateId++ : templates[idx].id, user_id, finger_position, template_hash, is_simulated, enrolled_by, enrolled_at: new Date().toISOString() };
      if (idx === -1) templates.push(row); else templates[idx] = row;
      return { rows: [row] };
    }
    if (/SELECT .* FROM attendance_records WHERE user_id = \$1 AND attendance_date = \$2/i.test(n)) {
      return { rows: attendance.filter((a) => a.user_id === Number(params[0]) && a.attendance_date === params[1]) };
    }
    if (/INSERT INTO attendance_records/i.test(n)) {
      const row = {
        id: nextAttendanceId++,
        user_id: params[0],
        attendance_date: params[1],
        check_in_at: params[2] instanceof Date ? params[2].toISOString() : params[2],
        check_out_at: null,
        duration_minutes: null,
        method: "scanner",
        check_out_method: null,
        verification_result: params[3],
        approval_status: "approved",
        status: "incomplete",
        is_simulated: params[4],
        last_scan_at: params[2] instanceof Date ? params[2].toISOString() : params[2]
      };
      attendance.push(row);
      return { rows: [{ id: row.id }] };
    }
    if (/FROM attendance_records ar JOIN users u/i.test(n)) {
      const hydrate = (r) => {
        const u = users.find((x) => x.id === r.user_id);
        return { ...r, employee_code: u.employee_code, employee_name: u.name, employee_role: u.role };
      };
      if (/WHERE ar\.id = \$1/i.test(n)) {
        const f = attendance.find((a) => a.id === Number(params[0]));
        return { rows: f ? [hydrate(f)] : [] };
      }
      return { rows: attendance.map(hydrate) };
    }

    // STOCK & TRIPS
    if (/FROM stock_ledger_entries WHERE idempotency_key = \$1/i.test(n)) {
      const found = ledger.find((l) => l.idempotency_key === params[0]);
      return { rows: found ? [found] : [] };
    }
    if (/FROM stock_ledger_entries WHERE confirmation_status = 'confirmed'/i.test(n)) {
      return { rows: ledger.filter((l) => l.confirmation_status === "confirmed") };
    }
    if (/INSERT INTO stock_ledger_entries/i.test(n)) {
      const row = {
        id: nextLedgerId++,
        transaction_id: `TX-${String(nextLedgerId - 1).padStart(4, "0")}`,
        movement_type: params[0],
        cylinder_status: params[1],
        from_category: params[2],
        to_category: params[3],
        quantity: params[4],
        occurred_at: params[5],
        related_employee_id: params[6],
        related_trip_id: params[7],
        confirmation_status: "confirmed",
        recorded_by: params[8],
        audit_ref: params[9],
        count_id: params[10],
        notes: params[11],
        idempotency_key: params[12],
        created_at: new Date().toISOString()
      };
      ledger.push(row);
      return { rows: [row] };
    }
    if (/FROM physical_stock_counts/i.test(n) || /FROM incoming_stock/i.test(n)) {
      return { rows: [] };
    }
    if (/SELECT id, trip_code, status FROM trips WHERE delivery_agent_id = \$1/i.test(n)) {
      return { rows: trips.filter((t) => t.delivery_agent_id === Number(params[0]) && ["pending", "open"].includes(t.status)) };
    }
    if (/SELECT \* FROM trips WHERE dispatch_idempotency_key = \$1/i.test(n)) {
      return { rows: trips.filter((t) => t.dispatch_idempotency_key === params[0]) };
    }
    if (/SELECT \* FROM trips WHERE return_idempotency_key = \$1/i.test(n)) {
      return { rows: trips.filter((t) => t.return_idempotency_key === params[0]) };
    }
    if (/SELECT \* FROM trips WHERE id = \$1/i.test(n)) {
      return { rows: trips.filter((t) => t.id === Number(params[0])) };
    }
    if (/SELECT \* FROM trips WHERE LOWER\(trip_code\) = LOWER\(\$1\)/i.test(n)) {
      const code = String(params[0] || "").toLowerCase();
      return { rows: trips.filter((t) => t.trip_code.toLowerCase() === code) };
    }
    if (/INSERT INTO trips/i.test(n)) {
      const id = nextTripId++;
      const row = {
        id,
        trip_code: `T-${String(id).padStart(4, "0")}`,
        delivery_agent_id: params[0],
        full_dispatched: params[1],
        dispatch_recorded_by: params[2],
        dispatch_confirmation_status: "pending",
        dispatch_idempotency_key: params[3],
        status: "pending",
        created_at: new Date().toISOString()
      };
      trips.push(row);
      return { rows: [row] };
    }
    if (/UPDATE trips SET status = 'open'/i.test(n)) {
      const t = trips.find((x) => x.id === Number(params[6]));
      if (t) {
        t.dispatch_at = params[0];
        t.dispatch_confirmation_status = "confirmed";
        t.dispatch_verification_method = params[1];
        t.dispatch_manual_reason = params[2];
        t.dispatch_confirmed_by = params[3];
        t.dispatch_confirmed_at = params[0];
        t.dispatch_ledger_entry_id = params[4];
        if (params[5]) t.dispatch_idempotency_key = params[5];
        t.status = "open";
      }
      return { rows: [t] };
    }
    if (/UPDATE trips SET status = \$1/i.test(n)) {
      const t = trips.find((x) => x.id === Number(params[15]));
      if (t) {
        t.status = params[0];
        t.return_at = params[1];
        t.empty_returned = params[2];
        t.full_returned_undelivered = params[3];
        t.delivered_count = params[4];
        t.trip_duration_minutes = params[5];
        t.return_recorded_by = params[6];
        t.return_confirmation_status = "confirmed";
        t.return_verification_method = params[7];
        t.return_manual_reason = params[8];
        t.return_confirmed_by = params[9];
        t.return_confirmed_at = params[1];
        t.return_exception_note = params[10];
        t.undelivered_reason = params[11];
        t.return_full_ledger_entry_id = params[12];
        t.return_empty_ledger_entry_id = params[13];
        t.return_idempotency_key = params[14];
      }
      return { rows: [t] };
    }

    // AUDIT LOG
    if (/INSERT INTO audit_log/i.test(n)) {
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
    if (/FROM audit_log/i.test(n)) {
      return { rows: [...auditLog].reverse() };
    }

    throw new Error(`Unhandled SQL in Phase 7b memory pool: ${n}`);
  }

  return {
    query: executeQuery,
    async connect() {
      return { query: executeQuery, release() {} };
    },
    async end() {},
    _raw: {
      backdateSession(idleMinutesAgo) {
        const ts = new Date(Date.now() - idleMinutesAgo * 60 * 1000).toISOString();
        for (const s of sessions) s.last_activity_at = ts;
      },
      expireTotpLock() {
        for (const u of users) u.totp_locked_until = new Date(Date.now() - 1000).toISOString();
      },
      getUsers: () => users
    }
  };
}

describe("Phase 7b: Trusted Kiosk Devices & Admin TOTP 2FA", () => {
  const testDbUrl = process.env.TEST_DATABASE_URL || "";
  const usingRealPg = Boolean(testDbUrl);
  let pool;
  let app;

  before(async () => {
    if (usingRealPg) {
      pool = createPool(testDbUrl);
      await runMigrations(pool, path.resolve(__dirname, "../database/migrations"));
      await pool.query(
        "TRUNCATE TABLE trusted_kiosk_devices, totp_recovery_codes, mfa_challenges, trip_requests, trip_revisions, correction_requests, incoming_stock, pending_orders, planning_settings, trips, physical_stock_counts, stock_ledger_entries, attendance_records, fingerprint_templates, sessions, users RESTART IDENTITY CASCADE"
      );
    } else {
      pool = createPhase7bMemoryPool();
    }

    await seedAdmin(pool, {
      name: "Dealership Owner",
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
        requireTrustedKiosk: true,
        adminIdleTimeoutMinutes: 30,
        adminSessionTtlMs: 4 * 60 * 60 * 1000,
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        kioskCookieName: "hpg_kiosk",
        mfaCookieName: "hpg_mfa",
        sessionTtlMs: 12 * 3600 * 1000,
        isProduction: false
      },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("enforces trusted kiosk registration, scope, revocation, and audit logging on attendance and fingerprint confirmations", async () => {
    const adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    // Create office, godown, delivery staff & enroll delivery finger + opening stock
    await adminSession.post("/api/users").send({ name: "Office One", username: "office1", password: "OfficePassword1", role: "office" });
    await adminSession.post("/api/users").send({ name: "Godown One", username: "godown1", password: "GodownPassword1", role: "godown" });
    const delivRes = await adminSession.post("/api/users").send({ name: "Agent One", username: "delivery1", password: "DeliveryPassword1", role: "delivery" });
    const agentCode = delivRes.body.employee.employeeCode;

    await adminSession.post(`/api/employees/${agentCode}/fingers`).send({
      fingerPosition: "thumb",
      protectedTemplate: `sim-tpl-${agentCode}-thumb`
    });
    await adminSession.post("/api/stock/movements").send({
      movementType: "opening_stock",
      toCategory: "full",
      quantity: 20,
      notes: "Phase 7b opening",
      idempotencyKey: "p7b-open-20"
    });

    const officeSession = request.agent(app);
    await officeSession.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });
    const godownSession = request.agent(app);
    await godownSession.post("/api/auth/login").send({ username: "godown1", password: "GodownPassword1" });

    // Non-admins cannot register or list or revoke kiosk devices (403)
    assert.equal((await officeSession.get("/api/kiosks")).status, 403);
    assert.equal((await officeSession.post("/api/kiosks").send({ deviceName: "Home PC" })).status, 403);
    assert.equal((await godownSession.post("/api/kiosks").send({ deviceName: "Godown PC" })).status, 403);

    // 1. Unregistered home browser cannot mark kiosk attendance or confirm dispatch/return
    const untrustedScan = await officeSession
      .post("/api/attendance/scan")
      .send({ employeeId: agentCode, outcome: "success" });
    assert.equal(untrustedScan.status, 403);
    assert.equal(untrustedScan.body.code, "UNTRUSTED_DEVICE");

    const pendingRes = await godownSession
      .post("/api/trips/dispatch-pending")
      .send({ deliveryAgentId: agentCode, fullDispatched: 5, idempotencyKey: "p7b-dsp-1" });
    assert.equal(pendingRes.status, 201);
    const tripCode = pendingRes.body.trip.tripCode;

    const untrustedDispatch = await godownSession
      .post(`/api/trips/${tripCode}/confirm-dispatch`)
      .send({ scannedEmployeeId: agentCode, outcome: "success", idempotencyKey: "p7b-dsp-conf-1" });
    assert.equal(untrustedDispatch.status, 403);
    assert.equal(untrustedDispatch.body.code, "UNTRUSTED_DEVICE");

    // 2. Admin registers an attendance-only kiosk
    const attKioskRes = await adminSession
      .post("/api/kiosks")
      .send({ deviceName: "Entrance Attendance Tablet", deviceScope: "attendance", bindBrowser: false });
    assert.equal(attKioskRes.status, 201);
    const attToken = attKioskRes.body.rawToken;
    const attCode = attKioskRes.body.device.deviceCode;
    assert.ok(attToken && attToken.startsWith("hpgk_"));

    // Attendance-only token works for /api/attendance/scan...
    const trustedScan = await officeSession
      .post("/api/attendance/scan")
      .set("X-Kiosk-Token", attToken)
      .send({ employeeId: agentCode, outcome: "success" });
    assert.equal(trustedScan.status, 201);

    // ...but is rejected with wrong scope on /confirm-dispatch
    const wrongScopeDispatch = await godownSession
      .post(`/api/trips/${tripCode}/confirm-dispatch`)
      .set("X-Kiosk-Token", attToken)
      .send({ scannedEmployeeId: agentCode, outcome: "success", idempotencyKey: "p7b-dsp-conf-1" });
    assert.equal(wrongScopeDispatch.status, 403);
    assert.equal(wrongScopeDispatch.body.code, "UNTRUSTED_DEVICE_SCOPE");

    // 3. Register godown kiosk -> dispatch + return confirmations succeed
    const gdwKioskRes = await adminSession
      .post("/api/kiosks")
      .send({ deviceName: "Godown Dispatch Tablet", deviceScope: "godown", bindBrowser: false });
    assert.equal(gdwKioskRes.status, 201);
    const gdwToken = gdwKioskRes.body.rawToken;

    const okDispatch = await godownSession
      .post(`/api/trips/${tripCode}/confirm-dispatch`)
      .set("X-Kiosk-Token", gdwToken)
      .send({ scannedEmployeeId: agentCode, outcome: "success", idempotencyKey: "p7b-dsp-conf-1" });
    assert.equal(okDispatch.status, 200);
    assert.equal(okDispatch.body.trip.status, "open");

    const okReturn = await godownSession
      .post(`/api/trips/${tripCode}/confirm-return`)
      .set("X-Kiosk-Token", gdwToken)
      .send({ emptyReturned: 4, fullReturnedUndelivered: 1, scannedEmployeeId: agentCode, outcome: "success", idempotencyKey: "p7b-ret-conf-1" });
    assert.equal(okReturn.status, 200);
    assert.equal(okReturn.body.trip.status, "returned");

    // 4. Revoke attendance kiosk -> immediate 403
    const revokeRes = await adminSession
      .post(`/api/kiosks/${attCode}/revoke`)
      .send({ reason: "Tablet replaced" });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.body.device.active, false);

    const revokedScan = await officeSession
      .post("/api/attendance/scan")
      .set("X-Kiosk-Token", attToken)
      .send({ employeeId: agentCode, outcome: "success" });
    assert.equal(revokedScan.status, 403);

    // 5. Audit log recorded registration & revocation
    const auditRes = await adminSession.get("/api/audit-log");
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.body.entries.some((e) => e.action === "kiosk_device_registered" && e.entity === attCode));
    assert.ok(auditRes.body.entries.some((e) => e.action === "kiosk_device_revoked" && e.entity === attCode));

    // 6. Verify SCANNER_MODE=none still blocks even with a valid trusted kiosk token
    const noneApp = createApp({
      pool,
      config: {
        port: 0,
        databaseUrl: testDbUrl || "memory",
        sessionSecret: SESSION_SECRET,
        biometricKey: BIOMETRIC_SECRET,
        scannerMode: "none",
        requireTrustedKiosk: true,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        kioskCookieName: "hpg_kiosk",
        mfaCookieName: "hpg_mfa",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      },
      loginRateLimitOptions: { windowMs: 60000, max: 100 }
    });
    const noneOffice = request.agent(noneApp);
    await noneOffice.post("/api/auth/login").send({ username: "office1", password: "OfficePassword1" });
    const noneScan = await noneOffice
      .post("/api/attendance/scan")
      .set("X-Kiosk-Token", gdwKioskRes.body.rawToken) // won't pass because scope is godown, test with new 'both' token
      .send({ employeeId: agentCode, outcome: "success" });
    assert.equal(noneScan.status, 403);
    const bothKiosk = await adminSession.post("/api/kiosks").send({ deviceName: "Both Scope", deviceScope: "both", bindBrowser: false });
    const noneBothScan = await noneOffice
      .post("/api/attendance/scan")
      .set("X-Kiosk-Token", bothKiosk.body.rawToken)
      .send({ employeeId: agentCode, outcome: "success" });
    assert.equal(noneBothScan.status, 503);
  });

  it("enforces Admin TOTP 2FA setup, challenge, lockout after 5 failures, single-use recovery codes, and session idle timeout", async () => {
    const adminSession = request.agent(app);
    await adminSession.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });

    // Setup TOTP
    const setupRes = await adminSession.post("/api/auth/totp/setup").send({});
    assert.equal(setupRes.status, 200);
    const { secret, otpauthUri } = setupRes.body;
    assert.ok(secret && otpauthUri.startsWith("otpauth://totp/"));

    // Wrong verification code fails
    const badVerify = await adminSession.post("/api/auth/totp/verify-setup").send({ code: "000000" });
    assert.equal(badVerify.status, 400);

    // Valid TOTP activates 2FA and returns 8 single-use recovery codes
    const validSetupCode = generateTotpCode(secret);
    const verifyRes = await adminSession.post("/api/auth/totp/verify-setup").send({ code: validSetupCode });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.enabled, true);
    assert.equal(verifyRes.body.recoveryCodes.length, 8);
    const recoveryList = verifyRes.body.recoveryCodes;

    // 1. New login pauses at Step 2 (requiresTwoFactor=true) and does NOT grant /api/users access yet
    const admin2 = request.agent(app);
    const step1 = await admin2.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    assert.equal(step1.status, 200);
    assert.equal(step1.body.requiresTwoFactor, true);
    assert.equal((await admin2.get("/api/users")).status, 401);

    // 2. Five bad 2FA attempts lock out the Admin account (HTTP 423)
    for (let i = 0; i < 4; i++) {
      const fail = await admin2.post("/api/auth/login/verify-2fa").send({ code: "000000" });
      assert.equal(fail.status, 401);
    }
    const lockRes = await admin2.post("/api/auth/login/verify-2fa").send({ code: "000000" });
    assert.equal(lockRes.status, 423);
    assert.equal(lockRes.body.code, "MFA_LOCKED");

    // Even a valid code or fresh login is blocked while locked
    const whileLocked = await admin2.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    assert.equal(whileLocked.status, 423);

    // Expire lockout timestamp in test DB to verify successful recovery & TOTP verification next
    if (usingRealPg) {
      await pool.query("UPDATE users SET totp_locked_until = NOW() - INTERVAL '1 minute' WHERE username = 'admin'");
    } else {
      pool._raw.expireTotpLock();
    }

    // 3. Complete Step 2 with a valid TOTP code (using +60s step cleanly so it differs from setup step anti-replay)
    const loginStep1 = await admin2.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    assert.equal(loginStep1.status, 200);
    assert.equal(loginStep1.body.requiresTwoFactor, true);

    // Wait-free valid TOTP check via next step (+30s within ±1 windowSteps)
    const nextStepCode = generateTotpCode(secret, Date.now() + 30000);
    const ok2fa = await admin2.post("/api/auth/login/verify-2fa").send({ code: nextStepCode });
    assert.equal(ok2fa.status, 200);
    assert.equal((await admin2.get("/api/users")).status, 200);

    // 4. Single-use recovery code login + block reuse
    const adminRec = request.agent(app);
    await adminRec.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    const useRec = await adminRec.post("/api/auth/login/verify-2fa").send({ recoveryCode: recoveryList[0] });
    assert.equal(useRec.status, 200);

    const adminRecReuse = request.agent(app);
    await adminRecReuse.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    const reuseFail = await adminRecReuse.post("/api/auth/login/verify-2fa").send({ recoveryCode: recoveryList[0] });
    assert.equal(reuseFail.status, 401);

    // 5. Admin idle timeout (> 30 minutes idle invalidates session)
    if (usingRealPg) {
      await pool.query("UPDATE sessions SET last_activity_at = NOW() - INTERVAL '31 minutes'");
    } else {
      pool._raw.backdateSession(31);
    }
    const timedOut = await adminRec.get("/api/users");
    assert.equal(timedOut.status, 401);

    // 6. Regenerate recovery codes & disable 2FA cleanly
    const adminFin = request.agent(app);
    await adminFin.post("/api/auth/login").send({ username: "admin", password: "AdminPassword123" });
    const step2Rec = await adminFin.post("/api/auth/login/verify-2fa").send({ recoveryCode: recoveryList[1] });
    assert.equal(step2Rec.status, 200);

    const disRes = await adminFin.post("/api/auth/totp/disable").send({
      password: "AdminPassword123",
      recoveryCode: recoveryList[2]
    });
    assert.equal(disRes.status, 200);
    assert.equal(disRes.body.enabled, false);
  });

  it("checks syntax of updated login, staff, and staff-profile pages", () => {
    for (const f of ["pages/login.html", "pages/staff.html", "pages/staff-profile.html"]) {
      const html = fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
      for (const m of scripts) {
        new Function(m[1]);
      }
    }
  });
});
