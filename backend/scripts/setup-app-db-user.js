const { getConfig } = require("../src/config");
const { createPool } = require("../src/db");

function assertValidPgIdent(ident, label) {
  if (!/^[a-z_][a-z0-9_]{2,40}$/i.test(String(ident || ""))) {
    throw new Error(`${label} must be 3-41 alphanumeric/underscore characters starting with a letter or _.`);
  }
  return ident;
}

function escapeLiteral(val) {
  return "'" + String(val).replace(/'/g, "''") + "'";
}

async function configureRestrictedAppRole(pool, { username, password }) {
  const roleName = assertValidPgIdent(username, "APP_DB_USER");
  const pwd = String(password || "");
  if (pwd.length < 12) {
    throw new Error("APP_DB_PASSWORD must be at least 12 characters.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const existsRes = await client.query(
      "SELECT 1 FROM pg_roles WHERE rolname = $1",
      [roleName]
    );
    if (existsRes.rows.length === 0) {
      await client.query(
        `CREATE ROLE "${roleName}" LOGIN PASSWORD ${escapeLiteral(pwd)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`
      );
    } else {
      await client.query(
        `ALTER ROLE "${roleName}" WITH LOGIN PASSWORD ${escapeLiteral(pwd)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`
      );
    }

    await client.query(`GRANT CONNECT ON DATABASE current_database() TO "${roleName}"`).catch(async () => {
      const dbRes = await client.query("SELECT current_database() AS db");
      const dbName = dbRes.rows[0].db.replace(/"/g, "\"\"");
      await client.query(`GRANT CONNECT ON DATABASE "${dbName}" TO "${roleName}"`);
    });
    const dbRes = await client.query("SELECT current_database() AS db");
    const dbName = dbRes.rows[0].db.replace(/"/g, "\"\"");
    await client.query(`GRANT CONNECT ON DATABASE "${dbName}" TO "${roleName}"`);

    await client.query(`GRANT USAGE ON SCHEMA public TO "${roleName}"`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${roleName}"`);

    // Strictly append-only tables: SELECT + INSERT only (NO UPDATE, DELETE, or TRUNCATE)
    const appendOnlyTables = ["audit_log", "stock_ledger_entries", "trip_revisions"];
    for (const tbl of appendOnlyTables) {
      await client.query(`GRANT SELECT, INSERT ON TABLE ${tbl} TO "${roleName}"`);
    }

    // Read + insert + update operational tables (NO DELETE, NO TRUNCATE)
    const mutableNoDeleteTables = [
      "users",
      "fingerprint_templates",
      "attendance_records",
      "physical_stock_counts",
      "trips",
      "trip_requests",
      "correction_requests",
      "pending_orders",
      "incoming_stock",
      "planning_settings"
    ];
    for (const tbl of mutableNoDeleteTables) {
      await client.query(`GRANT SELECT, INSERT, UPDATE ON TABLE ${tbl} TO "${roleName}"`);
    }

    // Sessions table needs DELETE for logout / user deactivation
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sessions TO "${roleName}"`);

    // Migration metadata read-only
    await client.query(`GRANT SELECT ON TABLE schema_migrations TO "${roleName}"`);

    // Sequences for SERIAL primary keys
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${roleName}"`);

    await client.query("COMMIT");
    return { roleName };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const cfg = getConfig();
  if (!cfg.databaseUrl) {
    throw new Error("DATABASE_URL is not set.");
  }
  const username = process.env.APP_DB_USER || "hpg_app_user";
  const password = process.env.APP_DB_PASSWORD || "";
  const pool = createPool(cfg.databaseUrl);
  try {
    const res = await configureRestrictedAppRole(pool, { username, password });
    console.log(`Configured restricted database role "${res.roleName}" with append-only privileges on ledger/audit tables.`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Failed to configure restricted DB role:", err.message);
    process.exit(1);
  });
}

module.exports = {
  configureRestrictedAppRole
};
