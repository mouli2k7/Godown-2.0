const path = require("path");
const { getConfig, assertServerConfig } = require("../backend/src/config");
const { createPool } = require("../backend/src/db");
const { createApp } = require("../backend/src/app");

let cachedApp = null;
let cachedPool = null;

function getVercelApp(overrides = {}) {
  if (!overrides.forceNew && cachedApp) {
    return cachedApp;
  }

  const config = overrides.config || getConfig();
  assertServerConfig(config);

  const pool = overrides.pool || cachedPool || createPool(config.databaseUrl);
  if (!overrides.pool && !overrides.forceNew) {
    cachedPool = pool;
  }

  const app = createApp({
    pool,
    config,
    rootDir: overrides.rootDir || path.resolve(__dirname, "..")
  });

  if (!overrides.forceNew) {
    cachedApp = app;
  }
  return app;
}

module.exports = function vercelHandler(req, res) {
  let app;
  try {
    app = getVercelApp();
  } catch (err) {
    console.error("Vercel initialization failed:", err && err.message ? err.message : "Invalid server configuration");
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ error: "Server configuration is incomplete." }));
  }
  return app(req, res);
};

module.exports.getVercelApp = getVercelApp;
