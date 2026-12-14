const { getConfig } = require("../src/config");
const { createPool } = require("../src/db");
const { insertAuditLog } = require("../src/services/auditService");

async function findSimulatorData(pool) {
  const tplRes = await pool.query(
    `SELECT ft.id, u.employee_code, u.name, ft.finger_position, ft.enrolled_at
     FROM fingerprint_templates ft
     JOIN users u ON u.id = ft.user_id
     WHERE ft.is_simulated = TRUE
     ORDER BY ft.id ASC`
  );

  const attRes = await pool.query(
    `SELECT ar.id, u.employee_code, u.name, ar.attendance_date, ar.check_in_at, ar.check_out_at, ar.method
     FROM attendance_records ar
     JOIN users u ON u.id = ar.user_id
     WHERE ar.is_simulated = TRUE
     ORDER BY ar.id ASC`
  );

  return {
    templates: tplRes.rows,
    attendance: attRes.rows
  };
}

async function deleteSimulatorData(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const deletedTpl = await client.query(
      `DELETE FROM fingerprint_templates
       WHERE is_simulated = TRUE
       RETURNING id`
    );

    const deletedAtt = await client.query(
      `DELETE FROM attendance_records
       WHERE is_simulated = TRUE
       RETURNING id`
    );

    const tplCount = deletedTpl.rows.length;
    const attCount = deletedAtt.rows.length;

    if (tplCount > 0 || attCount > 0) {
      await insertAuditLog(client, {
        actor: null,
        action: "simulator_data_cleaned",
        entity: "simulator_cleanup",
        oldValue: `${tplCount} simulated template(s), ${attCount} simulated attendance row(s)`,
        newValue: "Deleted",
        summary: `Cleaned up ${tplCount} simulated fingerprint template(s) and ${attCount} simulated attendance record(s).`
      });
    }

    await client.query("COMMIT");
    return { deletedTemplates: tplCount, deletedAttendance: attCount };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const confirm = process.argv.includes("--confirm") || process.argv.includes("--yes");
  const config = getConfig();
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is not set.");
  }

  const pool = createPool(config.databaseUrl);
  try {
    const preview = await findSimulatorData(pool);
    console.log(`Simulator fingerprint templates to delete: ${preview.templates.length}`);
    for (const row of preview.templates) {
      console.log(`  - [template #${row.id}] ${row.employee_code} (${row.name}) · finger: ${row.finger_position} · enrolled_at: ${new Date(row.enrolled_at).toISOString()}`);
    }

    console.log(`Simulator attendance records to delete: ${preview.attendance.length}`);
    for (const row of preview.attendance) {
      console.log(`  - [attendance #${row.id}] ${row.employee_code} (${row.name}) · date: ${String(row.attendance_date).slice(0, 10)}`);
    }

    if (!confirm) {
      console.log("\nDry run complete. Nothing was deleted.");
      console.log("To delete the rows listed above, run: npm run cleanup:simulator -- --confirm");
      return;
    }

    const result = await deleteSimulatorData(pool);
    console.log(`\nDeleted ${result.deletedTemplates} simulated template(s) and ${result.deletedAttendance} simulated attendance record(s).`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Cleanup failed:", err.message);
    process.exit(1);
  });
}

module.exports = {
  findSimulatorData,
  deleteSimulatorData
};
