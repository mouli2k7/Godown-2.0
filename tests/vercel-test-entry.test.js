const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { resolvePgSslOption, isLocalDatabaseUrl, createPool } = require("../backend/src/db");
const { getVercelApp } = require("../api/index");

describe("Vercel Test-Only Entry, Pooled SSL DB Helper & Config Safety", () => {
  const rootDir = path.resolve(__dirname, "..");

  it("enables SSL for external PostgreSQL URLs and Vercel while keeping localhost unchanged", () => {
    assert.equal(isLocalDatabaseUrl("postgresql://user:pass@localhost:5432/hp_gas_ops"), true);
    assert.equal(isLocalDatabaseUrl("postgresql://user:pass@127.0.0.1:5432/hp_gas_ops"), true);
    assert.equal(isLocalDatabaseUrl("postgresql://user:pass@ep-cool-host.ap-south-1.aws.neon.tech:5432/neondb"), false);

    assert.equal(resolvePgSslOption("postgresql://user:pass@localhost:5432/hp_gas_ops"), false);
    assert.deepEqual(
      resolvePgSslOption("postgresql://user:pass@ep-cool-host.ap-south-1.aws.neon.tech:5432/neondb?sslmode=require"),
      { rejectUnauthorized: false }
    );
    assert.deepEqual(
      resolvePgSslOption("postgresql://user:pass@db.example.com:5432/hp_gas_ops?sslmode=verify-full"),
      { rejectUnauthorized: true }
    );
    assert.equal(
      resolvePgSslOption("postgresql://user:pass@localhost:5432/hp_gas_ops?sslmode=disable"),
      false
    );

    const extPool = createPool("postgresql://user:pass@db.example.com:5432/hp_gas_ops?sslmode=require");
    assert.ok(extPool.options.ssl);
    extPool.end();
  });

  it("routes pages, assets, health check, and RBAC unchanged through api/index.js", async () => {
    const mockPool = {
      async query(sql) {
        if (/SELECT 1/i.test(sql)) return { rows: [{ "?column?": 1 }] };
        return { rows: [] };
      },
      async connect() {
        return { query: this.query, release() {} };
      },
      async end() {}
    };

    const app = getVercelApp({
      forceNew: true,
      pool: mockPool,
      rootDir,
      config: {
        port: 0,
        databaseUrl: "postgresql://user:pass@db.example.com:5432/hp_gas_ops?sslmode=require",
        sessionSecret: "vercel-test-only-session-secret-0123456789abcdef",
        biometricKey: "vercel-test-only-biometric-secret-0123456789abcdef",
        scannerMode: "none",
        trustProxy: 1,
        requireTrustedKiosk: true,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: true
      }
    });

    const health = await request(app).get("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.status, "ok");
    assert.equal(health.body.scannerMode, "none");

    const loginPage = await request(app).get("/pages/login.html");
    assert.equal(loginPage.status, 200);
    assert.ok(loginPage.text.includes("Rajahmundry Gas Company"));

    const protectedPage = await request(app).get("/pages/staff.html");
    assert.equal(protectedPage.status, 401);

    const cssAsset = await request(app).get("/assets/css/base.css");
    assert.equal(cssAsset.status, 200);
    assert.ok(cssAsset.text.includes(".dealership-logo"));
  });

  it("keeps vercel.json routing strict and puts no secrets in repo files", () => {
    const vJson = JSON.parse(fs.readFileSync(path.join(rootDir, "vercel.json"), "utf8"));
    const catchAll = vJson.routes[vJson.routes.length - 1];
    assert.equal(catchAll.src, "/(.*)");
    assert.equal(catchAll.dest, "/api/index.js");
    const cdnAssetRoute = vJson.routes.find((r) => r.dest === "/assets/$1");
    assert.ok(cdnAssetRoute, "vercel.json should serve /assets/* directly via Edge CDN");
    assert.ok(vJson.functions["api/index.js"].includeFiles.includes("pages/**"));
    assert.ok(vJson.functions["api/index.js"].includeFiles.includes("assets/**"));
    assert.ok(vJson.functions["api/index.js"].includeFiles.includes("backend/**"));
    assert.equal(vJson.env, undefined);

    const entrySrc = fs.readFileSync(path.join(rootDir, "api/index.js"), "utf8");
    const docSrc = fs.readFileSync(path.join(rootDir, "docs/vercel-test.md"), "utf8");
    assert.ok(entrySrc.includes("assertServerConfig"));
    assert.ok(docSrc.includes("TEST-ONLY"));
    assert.ok(!/postgres(ql)?:\/\/[^<>\s]+:[^<>\s]+@[^localhost]/i.test(entrySrc));
  });
});
