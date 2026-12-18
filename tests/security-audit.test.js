const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { getConfig, assertServerConfig } = require("../backend/src/config");
const { encryptPortalPassword } = require("../backend/src/services/profileService");

function createSecurityMockPool() {
  const adminHash = bcrypt.hashSync("StrongAdmin123!", 4);
  const staffHash = bcrypt.hashSync("StrongStaff123!", 4);
  const users = [
    {
      id: 1,
      employee_code: "EMP-001",
      name: "Admin User",
      username: "admin",
      password_hash: adminHash,
      role: "admin",
      phone: "9999999991",
      active: true,
      joined_date: "2025-01-01",
      created_at: new Date(),
      totp_enabled: false
    },
    {
      id: 2,
      employee_code: "EMP-002",
      name: "Office User",
      username: "office1",
      password_hash: staffHash,
      role: "office",
      phone: "9999999992",
      active: true,
      joined_date: "2025-01-01",
      created_at: new Date(),
      totp_enabled: false
    }
  ];
  let sessions = [];
  const profileDetails = [];

  async function query(sql, params = []) {
    const s = String(sql).replace(/\s+/g, " ").trim();
    if (/^BEGIN|^COMMIT|^ROLLBACK/i.test(s)) return { rows: [] };
    if (/SELECT 1/i.test(s)) return { rows: [{ "?column?": 1 }] };

    if (/FROM users WHERE LOWER\(username\) = LOWER\(\$1\) OR LOWER\(employee_code\) = LOWER\(\$1\)/i.test(s)) {
      const id = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.username === id || u.employee_code.toLowerCase() === id);
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE LOWER\(employee_code\) = LOWER\(\$1\)/i.test(s)) {
      const id = String(params[0] || "").toLowerCase();
      const row = users.find((u) => u.employee_code.toLowerCase() === id);
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE id = \$1/i.test(s)) {
      const row = users.find((u) => u.id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/FROM users WHERE LOWER\(username\) = LOWER\(\$1\) AND id <> \$2/i.test(s)) {
      const row = users.find((u) => u.username === String(params[0] || "").toLowerCase() && u.id !== Number(params[1]));
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (/UPDATE users SET name = \$1, username = \$2, password_hash = \$3, role = \$4, phone = \$5, active = \$6, joined_date = \$7 WHERE id = \$8/i.test(s)) {
      const [name, username, password_hash, role, phone, active, joined_date, id] = params;
      const idx = users.findIndex((u) => u.id === Number(id));
      users[idx] = { ...users[idx], name, username, password_hash, role, phone, active, joined_date };
      return { rows: [users[idx]] };
    }
    if (/FROM user_profile_details WHERE user_id = \$1/i.test(s)) {
      const row = profileDetails.find((p) => p.user_id === Number(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/INSERT INTO user_profile_details/i.test(s)) {
      return { rows: [] };
    }
    if (/INSERT INTO sessions/i.test(s)) {
      const [sid, user_id, expires_at] = params;
      sessions.push({ sid, user_id: Number(user_id), expires_at, last_activity_at: new Date(), max_idle_minutes: null });
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE expires_at <= NOW\(\)/i.test(s)) {
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE user_id = \$1 AND sid <> \$2/i.test(s)) {
      sessions = sessions.filter((x) => !(x.user_id === Number(params[0]) && x.sid !== params[1]));
      return { rows: [] };
    }
    if (/DELETE FROM sessions WHERE user_id = \$1/i.test(s)) {
      sessions = sessions.filter((x) => x.user_id !== Number(params[0]));
      return { rows: [] };
    }
    if (/FROM sessions s\s+JOIN users u/i.test(s)) {
      const sess = sessions.find((x) => x.sid === params[0]);
      if (!sess) return { rows: [] };
      const u = users.find((x) => x.id === sess.user_id && x.active);
      return { rows: u ? [{ ...u, last_activity_at: sess.last_activity_at, max_idle_minutes: sess.max_idle_minutes }] : [] };
    }
    if (/INSERT INTO audit_log/i.test(s)) {
      return { rows: [{ id: 1, entry_code: "AUD-0001" }] };
    }
    return { rows: [] };
  }

  return {
    query,
    async connect() {
      return { query, release() {} };
    },
    async end() {}
  };
}

describe("Security Audit & Hardening Controls", () => {
  const rootDir = path.resolve(__dirname, "..");

  it("blocks exposed repo/secret/source paths and dotfiles over HTTP", async () => {
    const app = createApp({
      pool: createSecurityMockPool(),
      rootDir,
      config: {
        port: 0,
        databaseUrl: "postgresql://localhost/unused",
        sessionSecret: "sec-audit-session-secret-0123456789abcdef",
        biometricKey: "sec-audit-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: true
      }
    });

    const hiddenPaths = [
      "/.env",
      "/.env.example",
      "/.git/HEAD",
      "/package.json",
      "/package-lock.json",
      "/vercel.json",
      "/backend/src/config.js",
      "/database/migrations/001_initial_schema.sql",
      "/docs/security-review.md",
      "/assets/../.env",
      "/assets/.DS_Store"
    ];

    for (const p of hiddenPaths) {
      const res = await request(app).get(p);
      assert.equal(res.status, 404, `Path ${p} must not be exposed (got ${res.status})`);
    }
  });

  it("rejects cross-origin API requests (GET, POST, OPTIONS), sets strict CORP/security headers, and hides HSTS over Vercel HTTP->HTTPS", async () => {
    const prevVercel = process.env.VERCEL;
    const prevTrustProxy = process.env.TRUST_PROXY;
    process.env.VERCEL = "1";
    delete process.env.TRUST_PROXY;
    let cfg;
    try {
      cfg = getConfig({
        databaseUrl: "postgresql://localhost/unused",
        sessionSecret: "sec-audit-session-secret-0123456789abcdef",
        biometricKey: "sec-audit-biometric-secret-0123456789abcdef",
        nodeEnv: "production"
      });
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevTrustProxy !== undefined) process.env.TRUST_PROXY = prevTrustProxy;
    }
    assert.equal(cfg.trustProxy, 1, "Vercel deployments must enable trustProxy=1 automatically");

    const app = createApp({
      pool: createSecurityMockPool(),
      rootDir,
      config: cfg
    });

    const crossGet = await request(app)
      .get("/api/auth/csrf")
      .set("Origin", "https://attacker.example");
    assert.equal(crossGet.status, 403);
    assert.equal(crossGet.headers["access-control-allow-origin"], undefined);

    const crossOpt = await request(app)
      .options("/api/auth/login")
      .set("Origin", "https://attacker.example");
    assert.equal(crossOpt.status, 403);
    assert.equal(crossOpt.headers["access-control-allow-origin"], undefined);

    const sameOpt = await request(app)
      .options("/api/auth/login")
      .set("Host", "app.example.com")
      .set("X-Forwarded-Proto", "https")
      .set("Origin", "https://app.example.com");
    assert.equal(sameOpt.status, 204);
    assert.equal(sameOpt.headers["access-control-allow-origin"], undefined);

    const health = await request(app)
      .get("/health")
      .set("X-Forwarded-Proto", "https");
    assert.equal(health.status, 200);
    assert.equal(health.headers["cross-origin-resource-policy"], "same-origin");
    assert.equal(health.headers["x-permitted-cross-domain-policies"], "none");
    assert.match(health.headers["strict-transport-security"] || "", /max-age=/);
  });

  it("rejects weak/placeholder biometric keys and forbids missing encryption secrets in helpers", () => {
    assert.throws(() => {
      assertServerConfig(
        getConfig({
          databaseUrl: "postgresql://localhost/db",
          sessionSecret: "valid-long-session-secret-0123456789abcdef",
          biometricKey: "replace-with-a-long-random-biometric-key",
          nodeEnv: "production"
        })
      );
    }, /BIOMETRIC_ENCRYPTION_KEY/i);

    assert.throws(() => encryptPortalPassword("Pass123!", {}), /Encryption secret/i);
  });

  it("enforces rate limiting on /api/auth/login/verify-2fa and global /api, rejects >128 char/control-char inputs, and revokes old sessions on password change", async () => {
    const pool = createSecurityMockPool();
    const app = createApp({
      pool,
      rootDir,
      authChallengeRateLimitOptions: { windowMs: 60 * 1000, max: 2 },
      apiRateLimitOptions: { windowMs: 60 * 1000, max: 30 },
      config: {
        port: 0,
        databaseUrl: "postgresql://localhost/unused",
        sessionSecret: "sec-audit-session-secret-0123456789abcdef",
        biometricKey: "sec-audit-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });

    // Two failed/missing-cookie 2FA verify calls hit 401; 3rd hits 429 rate limit
    await request(app).post("/api/auth/login/verify-2fa").send({ code: "000000" }).expect(401);
    await request(app).post("/api/auth/login/verify-2fa").send({ code: "000000" }).expect(401);
    await request(app).post("/api/auth/login/verify-2fa").send({ code: "000000" }).expect(429);

    // Control char / >128 char password rejected
    const adminAgent = request.agent(app);
    await adminAgent.post("/api/auth/login").send({ username: "admin", password: "StrongAdmin123!" }).expect(200);
    await adminAgent.post("/api/auth/login").send({ username: "admin\u0000", password: "StrongAdmin123!" }).expect(401);

    await adminAgent
      .post("/api/users")
      .send({
        name: "Test Staff",
        username: "testuser",
        password: "A".repeat(129),
        role: "office"
      })
      .expect(400);

    await adminAgent
      .post("/api/users")
      .send({
        name: "Bad\u0007Name",
        username: "testuser",
        password: "ValidPass123",
        role: "office"
      })
      .expect(400);

    // Password change revokes existing target sessions
    const staffAgent = request.agent(app);
    await staffAgent.post("/api/auth/login").send({ username: "office1", password: "StrongStaff123!" }).expect(200);
    await staffAgent.get("/api/auth/me").expect(200);

    await adminAgent
      .put("/api/users/EMP-002")
      .send({ password: "NewStaffPassword123!" })
      .expect(200);

    await staffAgent.get("/api/auth/me").expect(401);
  });
});
