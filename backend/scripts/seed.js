const bcrypt = require("bcryptjs");
const { getConfig } = require("../src/config");
const { createPool } = require("../src/db");
const { insertAuditLog } = require("../src/services/auditService");
const { upsertUserProfileDetails } = require("../src/services/profileService");

async function seedAdmin(pool, options = {}) {
  const name = String(options.name || process.env.ADMIN_NAME || "Dealership Admin").trim();
  const username = String(options.username || process.env.ADMIN_USERNAME || "admin")
    .trim()
    .toLowerCase();
  const password = String(options.password || process.env.ADMIN_PASSWORD || "change-me-1234");

  if (process.env.NODE_ENV === "production" && password === "change-me-1234") {
    throw new Error("Refusing to seed default admin password in production. Set a strong ADMIN_PASSWORD in .env.");
  }

  if (!password || password.length < 6) {
    throw new Error("ADMIN_PASSWORD must be at least 6 characters.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const existing = await client.query(
      "SELECT id, employee_code, username, role FROM users WHERE LOWER(username) = LOWER($1) OR role = 'admin' LIMIT 1",
      [username]
    );

    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      return { created: false, admin: existing.rows[0] };
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const inserted = await client.query(
      `INSERT INTO users (employee_code, name, username, password_hash, role, phone, active)
       VALUES ('EMP-001', $1, $2, $3, 'admin', '', TRUE)
       RETURNING id, employee_code, name, username, role, active, created_at`,
      [name, username, passwordHash]
    );

    const admin = inserted.rows[0];

    await insertAuditLog(client, {
      actor: admin,
      action: "system_initialized",
      entity: admin.employee_code,
      oldValue: "None",
      newValue: `${admin.name} (${admin.username}, Admin)`,
      summary: `Seeded initial administrator account ${admin.employee_code} (${admin.username}).`
    });

    await client.query("COMMIT");
    const cfg = getConfig();
    if (cfg.biometricKey || cfg.sessionSecret) {
      await upsertUserProfileDetails(
        pool,
        admin.id,
        { designation: "Owner / Administrator", plainPassword: password },
        cfg
      );
    }
    return { created: true, admin };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const config = getConfig();
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure PostgreSQL.");
  }

  const pool = createPool(config.databaseUrl);
  try {
    const result = await seedAdmin(pool);
    if (result.created) {
      console.log(`Created initial admin account: ${result.admin.username} (${result.admin.employee_code})`);
    } else {
      console.log(`Admin account already exists: ${result.admin.username} (${result.admin.employee_code})`);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Seed failed:", err.message);
    process.exit(1);
  });
}

module.exports = {
  seedAdmin
};
