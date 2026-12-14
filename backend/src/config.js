const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const VALID_SCANNER_MODES = ["none", "simulator", "device"];

function getConfig(overrides = {}) {
  const port = Number(overrides.port || process.env.PORT || 3000);
  const databaseUrl = overrides.databaseUrl || process.env.DATABASE_URL || "";
  const sessionSecret = overrides.sessionSecret || process.env.SESSION_SECRET || "";
  const scannerMode = String(overrides.scannerMode || process.env.SCANNER_MODE || "none")
    .trim()
    .toLowerCase();

  return {
    port,
    databaseUrl,
    sessionSecret,
    scannerMode,
    cookieName: "hpg_sid",
    sessionTtlMs: 12 * 60 * 60 * 1000,
    isProduction: (overrides.nodeEnv || process.env.NODE_ENV) === "production"
  };
}

function assertServerConfig(cfg) {
  if (!cfg.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure PostgreSQL.");
  }
  if (!cfg.sessionSecret || cfg.sessionSecret === "replace-with-a-long-random-secret") {
    throw new Error("SESSION_SECRET must be set to a strong secret in .env.");
  }
  if (!VALID_SCANNER_MODES.includes(cfg.scannerMode)) {
    throw new Error(`Invalid SCANNER_MODE "${cfg.scannerMode}". Expected one of: none, simulator, device.`);
  }
  if (cfg.isProduction && cfg.scannerMode === "simulator") {
    throw new Error("Refusing to start: SCANNER_MODE=simulator is not allowed when NODE_ENV=production.");
  }
}

module.exports = {
  VALID_SCANNER_MODES,
  getConfig,
  assertServerConfig
};
