const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const request = require("supertest");

const { createApp } = require("../backend/src/app");
const { createPool } = require("../backend/src/db");
const { parsePagination } = require("../backend/src/utils/pagination");
const { findSessionUser } = require("../backend/src/services/sessionService");
const { runMigrations } = require("../backend/scripts/migrate");

function createMinimalMockPool(queryLog = []) {
  const adminHash = bcrypt.hashSync("Pass123!", 4);
  return {
    async query(sql, params) {
      queryLog.push(String(sql).replace(/\s+/g, " ").trim());
      if (/SELECT 1/i.test(sql)) return { rows: [{ "?column?": 1 }] };
      if (/FROM sessions s\s+JOIN users u/i.test(sql)) {
        return {
          rows: [
            {
              id: 1,
              employee_code: "EMP-001",
              name: "Admin",
              username: "admin",
              role: "admin",
              phone: "0000000001",
              active: true,
              joined_date: "2025-01-01",
              created_at: new Date(),
              last_activity_at: new Date(),
              impersonated_user_id: null
            }
          ]
        };
      }
      if (/FROM session_portal_switches/i.test(sql)) {
        return { rows: [] };
      }
      if (/FROM users WHERE LOWER\(username\)/i.test(sql)) {
        return {
          rows: [{ id: 1, employee_code: "EMP-001", name: "Admin", username: "admin", password_hash: adminHash, role: "admin", phone: "0000000001", active: true }]
        };
      }
      return { rows: [] };
    },
    async connect() {
      return { query: this.query, release() {} };
    },
    async end() {}
  };
}

describe("Optimisation: Compression, Caching, Pagination & Query Budgets", () => {
  const rootDir = path.resolve(__dirname, "..");

  it("minifies CSS, strips seed-data.js, injects font preloads & versioned immutable cache headers", async () => {
    const mockPool = createMinimalMockPool();
    const app = createApp({
      pool: mockPool,
      rootDir,
      config: {
        port: 0,
        databaseUrl: "postgresql://localhost/unused",
        sessionSecret: "opt-test-session-secret-0123456789abcdef",
        biometricKey: "opt-test-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });

    const loginHtml = await request(app)
      .get("/pages/login.html")
      .set("Accept-Encoding", "gzip")
      .expect(200);

    assert.match(loginHtml.headers["vary"] || "", /Accept-Encoding/i);
    assert.equal(loginHtml.headers["cache-control"], "private, no-cache");
    assert.ok(!/seed-data\.js/.test(loginHtml.text), "HTTP server HTML must omit file:// seed-data.js");
    assert.match(loginHtml.text, /rel="preload" href="\.\.\/assets\/fonts\/source-sans-3-400\.woff2"/);
    assert.match(loginHtml.text, /rel="preload" href="\.\.\/assets\/fonts\/barlow-condensed-600\.woff2"/);
    assert.match(loginHtml.text, /window\.__HPG_ASSET_V__="[a-f0-9]+";/);
    assert.match(loginHtml.text, /window\.__HPG_BOOT_USER__=null;/);
    assert.ok(
      loginHtml.text.indexOf("window.__HPG_BOOT_USER__=null;") < loginHtml.text.indexOf("</head>"),
      "Unauthenticated HTML must define __HPG_BOOT_USER__=null inside <head> before body scripts run"
    );

    const verMatch = loginHtml.text.match(/assets\/css\/base\.css\?v=([a-f0-9]+)/);
    assert.ok(verMatch, "HTML links must include cache-busting version query");

    const diskHtml = fs.readFileSync(path.join(rootDir, "pages/login.html"), "utf8");
    assert.match(diskHtml, /seed-data\.js/, "On-disk HTML must still load seed-data.js for file:// mode");

    const cssRes = await request(app)
      .get(`/assets/css/base.css?v=${verMatch[1]}`)
      .set("Accept-Encoding", "gzip")
      .expect(200);
    assert.equal(cssRes.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.ok(cssRes.text.length < fs.statSync(path.join(rootDir, "assets/css/base.css")).size);

    const jsRes = await request(app)
      .get("/assets/js/api.js")
      .set("Accept-Encoding", "gzip")
      .expect(200);
    assert.equal(jsRes.headers["cache-control"], "public, max-age=3600");

    const pngRes = await request(app)
      .get(`/assets/img/hp-gas-logo.png?v=${verMatch[1]}`)
      .expect(200);
    assert.equal(pngRes.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.ok(Number(pngRes.headers["content-length"]) < 60000, "Optimised PNG logo should stay compact");

    // Verify GET /api/auth/csrf executes 0 DB queries and issues hpg_csrf cookie
    const qLog = [];
    const csrfApp = createApp({
      pool: createMinimalMockPool(qLog),
      rootDir,
      config: {
        port: 0,
        databaseUrl: "postgresql://localhost/unused",
        sessionSecret: "opt-test-session-secret-0123456789abcdef",
        biometricKey: "opt-test-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });
    const csrfRes = await request(csrfApp).get("/api/auth/csrf").set("Cookie", "hpg_sid=fake").expect(200);
    assert.ok((csrfRes.headers["set-cookie"] || []).some((c) => c.startsWith("hpg_csrf=")));
    assert.equal(qLog.length, 0, "GET /api/auth/csrf must not query PostgreSQL");

    // Verify unauthenticated API requests return JSON 401 (never HTML from mounted routers)
    const unauthMe = await request(csrfApp).get("/api/auth/me").expect(401);
    assert.match(unauthMe.headers["content-type"] || "", /application\/json/i);
    assert.equal(unauthMe.body.error, "Sign in required.");

    // Verify authenticated dashboard HTML embeds __HPG_BOOT_USER__ inside <head> with no-store cache headers
    const dashHtml = await request(csrfApp)
      .get("/pages/dashboard.html")
      .set("Cookie", "hpg_sid=valid-sid")
      .set("Accept-Encoding", "gzip")
      .expect(200);
    assert.equal(dashHtml.headers["cache-control"], "private, no-store, no-cache");
    assert.match(dashHtml.text, /window\.__HPG_BOOT_USER__=/);
    assert.ok(
      dashHtml.text.indexOf("window.__HPG_BOOT_USER__=") < dashHtml.text.indexOf("</head>"),
      "Authenticated HTML must inject __HPG_BOOT_USER__ inside <head> before body scripts execute"
    );
    assert.match(dashHtml.text, /hpg_theme/);

    const baseCss = fs.readFileSync(path.join(rootDir, "assets/css/base.css"), "utf8");
    const tokensCss = fs.readFileSync(path.join(rootDir, "assets/css/tokens.css"), "utf8");
    const compCss = fs.readFileSync(path.join(rootDir, "assets/css/components.css"), "utf8");
    const uiJs = fs.readFileSync(path.join(rootDir, "assets/js/ui.js"), "utf8");
    assert.ok(!/filter:\s*drop-shadow/i.test(baseCss), "base.css must not apply full-viewport drop-shadow filters");
    assert.match(uiJs, /__HPG_ASSET_V__/);
    assert.match(tokensCss, /html\[data-theme="dark"\]/);
    assert.match(compCss, /\.theme-toggle\b/);
    assert.match(uiJs, /toggleTheme/);
  });

  it("configures Vercel CDN immutable routes cleanly without region override and configures serverless pool exit", () => {
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(rootDir, "vercel.json"), "utf8"));
    assert.equal(vercelCfg.regions, undefined, "vercel.json must not hardcode a cross-region override");
    const versionedHeaderRoute = vercelCfg.routes.find((r) => r.headers && /31536000.*immutable/.test(r.headers["Cache-Control"] || ""));
    assert.ok(versionedHeaderRoute, "vercel.json should set immutable cache headers for versioned CDN assets");
    assert.equal(versionedHeaderRoute.continue, undefined, "Versioned asset route must stop routing before generic max-age=3600 rule");
    assert.equal(versionedHeaderRoute.dest, "/assets/$1");
    const fontsRoute = vercelCfg.routes.find((r) => r.headers && /2592000.*immutable/.test(r.headers["Cache-Control"] || ""));
    assert.ok(fontsRoute && fontsRoute.continue === undefined && fontsRoute.dest === "/assets/$1");
    const cdnDestRoute = vercelCfg.routes.find((r) => r.dest === "/assets/$1");
    assert.ok(cdnDestRoute, "vercel.json should route /assets/* directly to Vercel Edge CDN");

    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      const p = createPool("postgresql://user:pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres");
      assert.equal(p.options.allowExitOnIdle, true);
      assert.equal(p.options.max, 3);
      assert.equal(p.options.min, 0);
      p.end();
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }
  });

  it("clamps pagination bounds safely via parsePagination", () => {
    assert.deepEqual(parsePagination({}), { limit: 200, offset: 0 });
    assert.deepEqual(parsePagination({ limit: "9999", offset: "-5" }), { limit: 500, offset: 0 });
    assert.deepEqual(parsePagination({ limit: "50", offset: "100" }, { defaultLimit: 100, maxLimit: 200 }), {
      limit: 50,
      offset: 100
    });
  });

  it("skips session_portal_switches and avoids session writes when idle age < 5 min", async () => {
    const queries = [];
    const pool = createMinimalMockPool(queries);
    const origQuery = pool.query.bind(pool);
    pool.query = async (sql, params) => {
      if (/FROM sessions s\s+JOIN users u/i.test(sql)) {
        queries.push(String(sql).replace(/\s+/g, " ").trim());
        return {
          rows: [
            {
              id: 1,
              employee_code: "EMP-001",
              name: "Admin",
              username: "admin",
              role: "admin",
              phone: "0000000001",
              active: true,
              joined_date: "2025-01-01",
              created_at: new Date(),
              last_activity_at: new Date(Date.now() - 2 * 60 * 1000),
              max_idle_minutes: 30
            }
          ]
        };
      }
      return origQuery(sql, params);
    };

    await findSessionUser(pool, "sid-1", "test-secret", "", { checkPortalSwitch: false });
    assert.equal(queries.length, 1);
    assert.ok(!queries.some((q) => /UPDATE sessions/i.test(q)));
    assert.ok(!queries.some((q) => /session_portal_switches/i.test(q)));

    queries.length = 0;
    await findSessionUser(pool, "sid-1", "test-secret", "", { checkPortalSwitch: true });
    assert.equal(queries.length, 2);
    assert.ok(queries.some((q) => /session_portal_switches/i.test(q)));
  });

  it("enforces <=5 DB queries and bounded pagination on real PostgreSQL", async (t) => {
    const testDbUrl = process.env.TEST_DATABASE_URL || "";
    if (!testDbUrl) {
      t.skip("TEST_DATABASE_URL is not set; skipping live PostgreSQL query-budget test.");
      return;
    }

    const rawPool = createPool(testDbUrl);
    after(async () => {
      await rawPool.end();
    });
    await runMigrations(rawPool, path.join(rootDir, "database/migrations"));

    let count = 0;
    const countedPool = {
      async query(sql, params) {
        count += 1;
        return rawPool.query(sql, params);
      },
      async connect() {
        const c = await rawPool.connect();
        return {
          async query(sql, params) {
            count += 1;
            return c.query(sql, params);
          },
          release() {
            return c.release();
          }
        };
      },
      async end() {}
    };

    // Ensure at least one admin user exists
    const adminHash = bcrypt.hashSync("AdminPass123!", 4);
    await rawPool.query(
      `INSERT INTO users (employee_code, name, username, password_hash, role, phone, active, joined_date)
       VALUES ('EMP-OPT', 'Opt Admin', 'optadmin', $1, 'admin', '9999999999', TRUE, '2025-01-01')
       ON CONFLICT (username) DO NOTHING`,
      [adminHash]
    );

    const app = createApp({
      pool: countedPool,
      rootDir,
      config: {
        port: 0,
        databaseUrl: testDbUrl,
        sessionSecret: "opt-pg-session-secret-0123456789abcdef",
        biometricKey: "opt-pg-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });

    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ username: "optadmin", password: "AdminPass123!" });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers["set-cookie"] || []).map((c) => c.split(";")[0]).join("; ");

    const budgetedRoutes = [
      "/api/auth/me",
      "/api/dashboard",
      "/api/stock/balances",
      "/api/stock/counts",
      "/api/stock/ledger?limit=10&offset=0",
      "/api/audit-log?limit=10&offset=0",
      "/api/attendance?limit=10&offset=0",
      "/api/trips?limit=10&offset=0",
      "/api/corrections/targets?limit=10",
      "/api/planning",
      "/api/reports/daily?date=2025-12-15",
      "/api/reports/agent-performance?date=2025-12-15"
    ];

    for (const r of budgetedRoutes) {
      count = 0;
      const res = await request(app).get(r).set("Cookie", cookie);
      assert.equal(res.status, 200, `${r} failed with status ${res.status}`);
      assert.ok(count <= 5, `${r} used ${count} queries (expected <= 5)`);
    }
  });
});
