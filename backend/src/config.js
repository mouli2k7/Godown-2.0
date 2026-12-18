const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const VALID_SCANNER_MODES = ["none", "simulator", "device"];
const WEAK_SECRETS = new Set([
  "",
  "replace-with-a-long-random-secret",
  "replace-with-a-long-random-biometric-key",
  "replace-with-a-long-random-backup-key",
  "change-me-1234",
  "dev-secret",
  "changeme",
  "secret"
]);

function parseTrustProxy(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return false;
  }
  const s = String(raw).trim().toLowerCase();
  if (s === "false" || s === "0" || s === "off" || s === "no") {
    return false;
  }
  if (s === "true" || s === "on" || s === "yes") {
    return 1;
  }
  if (/^\d+$/.test(s)) {
    return Number(s);
  }
  return String(raw).trim();
}

function getConfig(overrides = {}) {
  const port = Number(overrides.port || process.env.PORT || 3000);
  const databaseUrl = overrides.databaseUrl || process.env.DATABASE_URL || "";
  const sessionSecret = overrides.sessionSecret || process.env.SESSION_SECRET || "";
  const biometricKey =
    overrides.biometricKey ||
    process.env.BIOMETRIC_ENCRYPTION_KEY ||
    sessionSecret;
  const backupEncryptionKey =
    overrides.backupEncryptionKey ||
    process.env.BACKUP_ENCRYPTION_KEY ||
    "";
  const scannerMode = String(overrides.scannerMode || process.env.SCANNER_MODE || "none")
    .trim()
    .toLowerCase();
  const rawTrustProxy =
    overrides.trustProxy !== undefined
      ? overrides.trustProxy
      : process.env.TRUST_PROXY !== undefined && process.env.TRUST_PROXY !== ""
        ? process.env.TRUST_PROXY
        : process.env.VERCEL === "1"
          ? 1
          : undefined;
  const trustProxy = parseTrustProxy(rawTrustProxy);
  const isProduction = (overrides.nodeEnv || process.env.NODE_ENV) === "production";
  const requireTrustedKiosk = isProduction
    ? true
    : overrides.requireTrustedKiosk !== undefined
      ? Boolean(overrides.requireTrustedKiosk)
      : process.env.REQUIRE_TRUSTED_KIOSK === "true";

  const adminIdleTimeoutMinutes = Number(
    overrides.adminIdleTimeoutMinutes || process.env.ADMIN_IDLE_TIMEOUT_MINUTES || 30
  );
  const adminSessionTtlMs =
    Number(overrides.adminSessionHours || process.env.ADMIN_SESSION_HOURS || 4) * 60 * 60 * 1000;

  return {
    port,
    databaseUrl,
    sessionSecret,
    biometricKey,
    backupEncryptionKey,
    scannerMode,
    trustProxy,
    requireTrustedKiosk,
    adminIdleTimeoutMinutes,
    adminSessionTtlMs,
    cookieName: "hpg_sid",
    csrfCookieName: "hpg_csrf",
    kioskCookieName: "hpg_kiosk",
    mfaCookieName: "hpg_mfa",
    sessionTtlMs: 12 * 60 * 60 * 1000,
    isProduction
  };
}

function assertServerConfig(cfg) {
  if (!cfg.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure PostgreSQL.");
  }
  if (WEAK_SECRETS.has(String(cfg.sessionSecret || "").trim())) {
    throw new Error("SESSION_SECRET must be set to a strong secret in .env.");
  }
  if (!VALID_SCANNER_MODES.includes(cfg.scannerMode)) {
    throw new Error(`Invalid SCANNER_MODE "${cfg.scannerMode}". Expected one of: none, simulator, device.`);
  }
  if (cfg.isProduction && cfg.scannerMode === "simulator") {
    throw new Error("Refusing to start: SCANNER_MODE=simulator is not allowed when NODE_ENV=production.");
  }
  const effectiveBioKey = cfg.biometricKey !== undefined ? cfg.biometricKey : cfg.sessionSecret;
  if (WEAK_SECRETS.has(String(effectiveBioKey || "").trim())) {
    throw new Error("BIOMETRIC_ENCRYPTION_KEY must be set to a strong secret.");
  }
  if (cfg.isProduction && String(cfg.sessionSecret).length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters in production.");
  }
  if (cfg.isProduction && String(effectiveBioKey).length < 32) {
    throw new Error("BIOMETRIC_ENCRYPTION_KEY must be at least 32 characters in production.");
  }
}

module.exports = {
  VALID_SCANNER_MODES,
  parseTrustProxy,
  getConfig,
  assertServerConfig
};
