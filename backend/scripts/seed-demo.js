const bcrypt = require("bcryptjs");
const { getConfig } = require("../src/config");
const { createPool } = require("../src/db");
const { seedAdmin } = require("./seed");
const { upsertUserProfileDetails } = require("../src/services/profileService");
const { recordLedgerMovement, recordPhysicalCount } = require("../src/services/stockService");
const { createPendingOrder, createIncomingStock } = require("../src/services/planningService");
const { getIstDateString } = require("../src/utils/dateIst");

const DEMO_USERS = [
  { employeeCode: "EMP-002", name: "Sample Office Staff", username: "office1", role: "office", phone: "0000000002" },
  { employeeCode: "EMP-003", name: "Sample Godown Staff", username: "godown1", role: "godown", phone: "0000000003" },
  { employeeCode: "EMP-004", name: "Sample Agent 1", username: "delivery1", role: "delivery", phone: "0000000004" },
  { employeeCode: "EMP-005", name: "Sample Agent 2", username: "delivery2", role: "delivery", phone: "0000000005" },
  { employeeCode: "EMP-007", name: "Sample Driver 1", username: "driver1", role: "driver", phone: "0000000007" },
  { employeeCode: "EMP-008", name: "Sample Godown Manager", username: "godownmgr", role: "godown_manager", phone: "0000000008" }
];

async function ensureDemoUsers(pool) {
  const demoPassword = process.env.DEMO_STAFF_PASSWORD || "DemoStaff123";
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  const byUsername = {};
  for (const u of DEMO_USERS) {
    const existing = await pool.query(
      "SELECT id, employee_code, name, username, role, active FROM users WHERE LOWER(username) = LOWER($1) OR LOWER(employee_code) = LOWER($2) LIMIT 1",
      [u.username, u.employeeCode]
    );
    if (existing.rows.length > 0) {
      byUsername[u.username] = existing.rows[0];
      continue;
    }

    const inserted = await pool.query(
      `INSERT INTO users (employee_code, name, username, password_hash, role, phone, active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       RETURNING id, employee_code, name, username, role, active`,
      [u.employeeCode, u.name, u.username, passwordHash, u.role, u.phone]
    );
    byUsername[u.username] = inserted.rows[0];
    const cfg = getConfig();
    if (cfg.biometricKey || cfg.sessionSecret) {
      await upsertUserProfileDetails(
        pool,
        inserted.rows[0].id,
        { plainPassword: demoPassword },
        cfg
      );
    }
  }

  return byUsername;
}

async function seedDemo(pool) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run demo seed when NODE_ENV=production.");
  }
  const adminRes = await seedAdmin(pool);
  const adminRow =
    adminRes.admin ||
    (await pool.query("SELECT id, employee_code, name, username, role FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1")).rows[0];

  const demoUsers = await ensureDemoUsers(pool);
  const manager = demoUsers.godownmgr;
  const agent = demoUsers.delivery1;
  const driver = demoUsers.driver1;

  const existingLedger = await pool.query("SELECT COUNT(*)::int AS cnt FROM stock_ledger_entries");
  if (Number(existingLedger.rows[0].cnt || 0) > 0) {
    return {
      seededStock: false,
      message: "Stock ledger already has entries; skipped demo stock entries to preserve existing data."
    };
  }

  const today = getIstDateString();
  const movements = [
    {
      actor: adminRow,
      payload: {
        movementType: "opening_stock",
        toCategory: "full",
        quantity: 120,
        notes: "Demo go-live opening full stock",
        idempotencyKey: "demo-seed-opening-full"
      }
    },
    {
      actor: adminRow,
      payload: {
        movementType: "opening_stock",
        toCategory: "empty",
        quantity: 80,
        notes: "Demo go-live opening empty stock",
        idempotencyKey: "demo-seed-opening-empty"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "plant_empty_out",
        fromCategory: "empty",
        toCategory: "at_filling_plant",
        quantity: 50,
        relatedEmployeeId: driver.id,
        notes: "Demo plant truck empties out",
        idempotencyKey: "demo-seed-plant-empty-out"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "plant_refill_return",
        fromCategory: "at_filling_plant",
        toCategory: "full",
        quantity: 50,
        relatedEmployeeId: driver.id,
        notes: "Demo refilled cylinders returned from plant",
        idempotencyKey: "demo-seed-plant-refill-return"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "dispatch_out",
        quantity: 6,
        relatedEmployeeId: agent.id,
        notes: "Demo morning dispatch",
        idempotencyKey: "demo-seed-dispatch-1"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "return_full_undelivered",
        quantity: 2,
        relatedEmployeeId: agent.id,
        notes: "Demo undelivered full return",
        idempotencyKey: "demo-seed-return-full-1"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "return_empty",
        quantity: 4,
        relatedEmployeeId: agent.id,
        notes: "Demo empties returned",
        idempotencyKey: "demo-seed-return-empty-1"
      }
    },
    {
      actor: manager,
      payload: {
        movementType: "damaged_marked",
        fromCategory: "full",
        quantity: 1,
        notes: "Demo leaking valve marked damaged",
        idempotencyKey: "demo-seed-damaged-1"
      }
    }
  ];

  for (const step of movements) {
    const res = await recordLedgerMovement(pool, step.payload, step.actor);
    if (res.error) {
      throw new Error(`Demo movement failed (${step.payload.movementType}): ${res.error}`);
    }
  }

  const countRes = await recordPhysicalCount(
    pool,
    {
      countType: "closing",
      countDate: today,
      physicalFull: 165,
      physicalEmpty: 34,
      physicalDamaged: 1,
      notes: "Demo verified closing physical count",
      idempotencyKey: "demo-seed-count-1"
    },
    manager
  );

  if (countRes.error) {
    throw new Error(`Demo count failed: ${countRes.error}`);
  }

  const tomorrow = getIstDateString(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const existingOrd = await pool.query("SELECT COUNT(*)::int AS cnt FROM pending_orders");
  if (Number(existingOrd.rows[0]?.cnt || 0) === 0) {
    await createPendingOrder(
      pool,
      { targetDate: tomorrow, fullQuantity: 180, notes: "Demo next-day booking demand", idempotencyKey: "demo-ord-1" },
      adminRow
    );
    await createIncomingStock(
      pool,
      { expectedDate: tomorrow, fullQuantity: 25, status: "confirmed", notes: "Demo confirmed plant dispatch", idempotencyKey: "demo-inc-1" },
      adminRow
    );
    await createIncomingStock(
      pool,
      { expectedDate: tomorrow, fullQuantity: 20, status: "expected", notes: "Demo expected afternoon load (not counted)", idempotencyKey: "demo-inc-2" },
      adminRow
    );
  }

  return {
    seededStock: true,
    message: "Demo staff, sample stock ledger entries (165 full, 34 empty, 1 damaged), and planning entries created."
  };
}

async function main() {
  const config = getConfig();
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure PostgreSQL.");
  }

  const pool = createPool(config.databaseUrl);
  try {
    const result = await seedDemo(pool);
    console.log(result.message);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Demo seed failed:", err.message);
    process.exit(1);
  });
}

module.exports = {
  seedDemo
};
