const { Pool } = require("pg");

function isLocalDatabaseUrl(databaseUrl) {
  const raw = String(databaseUrl || "").trim();
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    const host = (parsed.hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "";
  } catch (err) {
    return /@(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(raw);
  }
}

function resolvePgSslOption(databaseUrl, options = {}) {
  const envSsl = String(
    options.ssl !== undefined ? options.ssl : (process.env.DATABASE_SSL || "")
  )
    .trim()
    .toLowerCase();
  if (envSsl === "false" || envSsl === "0" || envSsl === "disable") {
    return false;
  }

  let sslMode = "";
  try {
    sslMode = (new URL(String(databaseUrl || "")).searchParams.get("sslmode") || "").toLowerCase();
  } catch (err) {
    sslMode = "";
  }
  if (sslMode === "disable") {
    return false;
  }

  const shouldUseSsl =
    envSsl === "true" ||
    envSsl === "1" ||
    envSsl === "require" ||
    Boolean(sslMode && sslMode !== "disable") ||
    process.env.VERCEL === "1" ||
    !isLocalDatabaseUrl(databaseUrl);

  if (!shouldUseSsl) {
    return false;
  }

  const strictVerify =
    process.env.PG_SSL_REJECT_UNAUTHORIZED === "true" ||
    sslMode === "verify-full" ||
    sslMode === "verify-ca";

  return { rejectUnauthorized: strictVerify };
}

function createPool(databaseUrl, options = {}) {
  const ssl = resolvePgSslOption(databaseUrl, options);
  const isServerless = Boolean(process.env.VERCEL);

  return new Pool({
    connectionString: databaseUrl,
    ...(ssl ? { ssl } : {}),
    ...(isServerless
      ? {
          max: Number(process.env.PG_POOL_MAX || 3),
          min: 0,
          idleTimeoutMillis: 10000,
          connectionTimeoutMillis: 10000,
          allowExitOnIdle: true
        }
      : {})
  });
}

module.exports = {
  createPool,
  isLocalDatabaseUrl,
  resolvePgSslOption
};
