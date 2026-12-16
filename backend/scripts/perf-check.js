const path = require("path");
const http = require("http");
const { performance } = require("perf_hooks");
const bcrypt = require("bcryptjs");
const { createPool } = require("../src/db");
const { createApp } = require("../src/app");
const { runMigrations } = require("./migrate");

function assertSafeTestDbUrl(dbUrl) {
  if (!dbUrl) {
    throw new Error("TEST_DATABASE_URL is required (must point to an isolated test database, never hp_gas_ops).");
  }
  const parsed = new URL(dbUrl);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName || dbName === "hp_gas_ops" || !/(test|perf|sandbox|staging)/i.test(dbName)) {
    throw new Error(`Refusing to load synthetic 1-year data into "${dbName}". Database name must include "test" or "perf".`);
  }
  return dbName;
}

async function seedOneYearSyntheticData(pool) {
  const pwdHash = await bcrypt.hash("PerfPass123", 4);
  const roles = [
    ["EMP-001", "Sample Admin", "admin", "admin"],
    ["EMP-002", "Office One", "office1", "office"],
    ["EMP-003", "Office Two", "office2", "office"],
    ["EMP-004", "Sample GM", "godownmgr", "godown_manager"],
    ["EMP-005", "Sample Godown 1", "godown1", "godown"],
    ["EMP-006", "Sample Godown 2", "godown2", "godown"],
    ["EMP-007", "Driver One", "driver1", "driver"],
    ["EMP-008", "Driver Two", "driver2", "driver"]
  ];
  for (let i = 1; i <= 12; i++) {
    roles.push([
      `EMP-${String(10 + i).padStart(3, "0")}`,
      `Agent ${i}`,
      `delivery${i}`,
      "delivery"
    ]);
  }

  for (const [code, name, uname, role] of roles) {
    await pool.query(
      `INSERT INTO users (employee_code, name, username, password_hash, role, phone, active)
       VALUES ($1, $2, $3, $4, $5, '0000000000', TRUE)
       ON CONFLICT DO NOTHING`,
      [code, name, uname, pwdHash, role]
    );
  }

  const usersRes = await pool.query("SELECT id, employee_code, name, role FROM users ORDER BY id ASC");
  const admin = usersRes.rows.find((u) => u.role === "admin");
  const gm = usersRes.rows.find((u) => u.role === "godown_manager");
  const agents = usersRes.rows.filter((u) => u.role === "delivery");

  const startMs = Date.UTC(2025, 0, 1, 3, 30, 0); // 09:00 IST on 2025-01-01
  const oneDayMs = 24 * 60 * 60 * 1000;

  // Opening go-live stock (10,000 full + 2,000 empty so 1-year net simulation stays >= 0)
  await pool.query(
    `INSERT INTO stock_ledger_entries
      (transaction_id, movement_type, cylinder_status, to_category, quantity, recorded_by, occurred_at, confirmation_status, notes, idempotency_key)
     VALUES
      ('TX-OPEN-F', 'opening_stock', 'full', 'full', 10000, $1, $2, 'confirmed', 'Perf opening full', 'perf-open-f'),
      ('TX-OPEN-E', 'opening_stock', 'empty', 'empty', 2000, $1, $2, 'confirmed', 'Perf opening empty', 'perf-open-e')
     ON CONFLICT DO NOTHING`,
    [admin.id, new Date(startMs).toISOString()]
  );

  // Generate 365 days via fast PostgreSQL generate_series in chunks
  const agentIds = agents.map((a) => a.id);

  // 1) Attendance (~365 * 20 = 7,300 rows)
  await pool.query(
    `INSERT INTO attendance_records
      (user_id, attendance_date, check_in_at, check_out_at, duration_minutes, method, approval_status, status)
     SELECT
       u.id,
       (DATE '2025-01-01' + d.day_idx),
       (TIMESTAMP '2025-01-01 09:00:00+05:30' + (d.day_idx || ' days')::interval),
       (TIMESTAMP '2025-01-01 18:00:00+05:30' + (d.day_idx || ' days')::interval),
       540,
       'scanner',
       'approved',
       'present'
     FROM users u
     CROSS JOIN generate_series(0, 364) AS d(day_idx)
     ON CONFLICT (user_id, attendance_date) DO NOTHING`
  );

  // 2) Trips (~365 * 10 = 3,650 rows)
  await pool.query(
    `INSERT INTO trips
      (trip_code, delivery_agent_id, dispatch_at, full_dispatched, full_returned_undelivered, delivered_count,
       empty_returned, return_at, trip_duration_minutes, dispatch_recorded_by, return_recorded_by, status,
       dispatch_verification_method, dispatch_confirmation_status, dispatch_confirmed_by, dispatch_confirmed_at,
       return_verification_method, return_confirmation_status, return_confirmed_by, return_confirmed_at,
       dispatch_idempotency_key, return_idempotency_key)
     SELECT
       'T-P' || LPAD((d.day_idx * 10 + s.seq)::text, 5, '0'),
       ($1::int[])[1 + ((d.day_idx + s.seq) % array_length($1::int[], 1))],
       (TIMESTAMP '2025-01-01 09:30:00+05:30' + (d.day_idx || ' days')::interval + (s.seq || ' minutes')::interval),
       6,
       1,
       5,
       5,
       (TIMESTAMP '2025-01-01 13:30:00+05:30' + (d.day_idx || ' days')::interval + (s.seq || ' minutes')::interval),
       240,
       $2,
       $2,
       'returned',
       'fingerprint',
       'confirmed',
       $2,
       (TIMESTAMP '2025-01-01 09:30:00+05:30' + (d.day_idx || ' days')::interval + (s.seq || ' minutes')::interval),
       'fingerprint',
       'confirmed',
       $2,
       (TIMESTAMP '2025-01-01 13:30:00+05:30' + (d.day_idx || ' days')::interval + (s.seq || ' minutes')::interval),
       'perf-trip-d-' || d.day_idx || '-' || s.seq,
       'perf-trip-r-' || d.day_idx || '-' || s.seq
     FROM generate_series(0, 364) AS d(day_idx)
     CROSS JOIN generate_series(1, 10) AS s(seq)
     ON CONFLICT DO NOTHING`,
    [agentIds, gm.id]
  );

  // 3) Stock ledger entries (~365 * 30 = 10,950 rows: plant receipts + trip movements)
  await pool.query(
    `INSERT INTO stock_ledger_entries
      (transaction_id, movement_type, cylinder_status, from_category, to_category, quantity, related_employee_id,
       recorded_by, occurred_at, confirmation_status, notes, idempotency_key)
     SELECT
       'TX-PR-' || d.day_idx,
       'plant_full_receipt',
       'full',
       NULL,
       'full',
       55,
       NULL,
       $1,
       (TIMESTAMP '2025-01-01 08:15:00+05:30' + (d.day_idx || ' days')::interval),
       'confirmed',
       'Daily plant load',
       'perf-pr-' || d.day_idx
     FROM generate_series(0, 364) AS d(day_idx)
     ON CONFLICT DO NOTHING`,
    [gm.id]
  );

  await pool.query(
    `INSERT INTO stock_ledger_entries
      (transaction_id, movement_type, cylinder_status, from_category, to_category, quantity, related_employee_id,
       recorded_by, occurred_at, confirmation_status, idempotency_key)
     SELECT
       'TX-DO-' || t.id,
       'dispatch_out',
       'full',
       'full',
       'with_agents',
       t.full_dispatched,
       t.delivery_agent_id,
       $1,
       t.dispatch_at,
       'confirmed',
       'perf-do-' || t.id
     FROM trips t
     WHERE t.dispatch_idempotency_key LIKE 'perf-trip-%'
     ON CONFLICT DO NOTHING`,
    [gm.id]
  );

  await pool.query(
    `INSERT INTO stock_ledger_entries
      (transaction_id, movement_type, cylinder_status, from_category, to_category, quantity, related_employee_id,
       recorded_by, occurred_at, confirmation_status, idempotency_key)
     SELECT
       'TX-RF-' || t.id,
       'return_full_undelivered',
       'full',
       'with_agents',
       'full',
       t.full_returned_undelivered,
       t.delivery_agent_id,
       $1,
       t.return_at,
       'confirmed',
       'perf-rf-' || t.id
     FROM trips t
     WHERE t.dispatch_idempotency_key LIKE 'perf-trip-%'
     ON CONFLICT DO NOTHING`,
    [gm.id]
  );

  await pool.query(
    `INSERT INTO stock_ledger_entries
      (transaction_id, movement_type, cylinder_status, from_category, to_category, quantity, related_employee_id,
       recorded_by, occurred_at, confirmation_status, idempotency_key)
     SELECT
       'TX-RE-' || t.id,
       'return_empty',
       'empty',
       'with_agents',
       'empty',
       t.empty_returned,
       t.delivery_agent_id,
       $1,
       t.return_at,
       'confirmed',
       'perf-re-' || t.id
     FROM trips t
     WHERE t.dispatch_idempotency_key LIKE 'perf-trip-%'
     ON CONFLICT DO NOTHING`,
    [gm.id]
  );

  // 4) Physical counts (opening & closing for 365 days = 730 rows)
  await pool.query(
    `INSERT INTO physical_stock_counts
      (count_code, count_date, count_type, system_full, system_empty, system_damaged,
       physical_full, physical_empty, physical_damaged, discrepancy_full, discrepancy_empty,
       discrepancy_damaged, status, counted_by)
     SELECT
       'CNT-P-' || d.day_idx,
       (DATE '2025-01-01' + d.day_idx),
       'closing',
       10000, 2000, 0,
       10000, 2000, 0,
       0, 0, 0,
       'matched',
       $1
     FROM generate_series(0, 364) AS d(day_idx)
     ON CONFLICT DO NOTHING`,
    [gm.id]
  );

  // 5) Audit log (~10,000 rows)
  await pool.query(
    `INSERT INTO audit_log
      (actor_id, actor, actor_role, action, entity, old_value, new_value, summary, time)
     SELECT
       $1,
       'Sample Admin',
       'admin',
       CASE WHEN gs % 2 = 0 THEN 'dispatch_confirmed' ELSE 'return_confirmed' END,
       'T-P' || LPAD(gs::text, 5, '0'),
       'Pending',
       'Confirmed',
       'Synthetic audit activity #' || gs,
       (TIMESTAMP '2025-01-01 09:30:00+05:30' + ((gs % 365) || ' days')::interval)
     FROM generate_series(1, 10000) AS gs`,
    [admin.id]
  );

  // 6) Planning orders & incoming (~365 rows)
  await pool.query(
    `INSERT INTO pending_orders (order_code, target_date, full_quantity, status, notes, created_by)
     SELECT
       'ORD-P' || LPAD(gs::text, 4, '0'),
       (DATE '2025-01-01' + gs),
       80,
       'fulfilled',
       'Synthetic planning order',
       $1
     FROM generate_series(1, 365) AS gs
     ON CONFLICT DO NOTHING`,
    [admin.id]
  );

  // Analyze tables so PostgreSQL query planner has fresh statistics
  await pool.query("ANALYZE");

  const counts = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM attendance_records) AS attendance,
      (SELECT COUNT(*)::int FROM trips) AS trips,
      (SELECT COUNT(*)::int FROM stock_ledger_entries) AS ledger,
      (SELECT COUNT(*)::int FROM physical_stock_counts) AS counts,
      (SELECT COUNT(*)::int FROM audit_log) AS audit
  `);
  return counts.rows[0];
}

function httpRequest(baseUrl, reqPath, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(reqPath, baseUrl);
    const req = http.request(
      target,
      { method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8")
          });
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function runPerfCheck(databaseUrl) {
  assertSafeTestDbUrl(databaseUrl);
  const pool = createPool(databaseUrl);

  try {
    const migrationsDir = path.resolve(__dirname, "../../database/migrations");
    await runMigrations(pool, migrationsDir);
    const rowCounts = await seedOneYearSyntheticData(pool);

    const app = createApp({
      pool,
      config: {
        port: 0,
        databaseUrl,
        sessionSecret: "perf-check-session-secret-0123456789abcdef",
        biometricKey: "perf-check-biometric-secret-0123456789ab",
        scannerMode: "none",
        trustProxy: false,
        cookieName: "hpg_sid",
        csrfCookieName: "hpg_csrf",
        sessionTtlMs: 3600 * 1000,
        isProduction: false
      }
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const loginPayload = JSON.stringify({ username: "admin", password: "PerfPass123" });
      const loginRes = await httpRequest(baseUrl, "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(loginPayload) },
        body: loginPayload
      });
      if (loginRes.status !== 200) {
        throw new Error(`Admin login failed with HTTP ${loginRes.status}`);
      }
      const cookieHeader = (loginRes.headers["set-cookie"] || [])
        .map((c) => c.split(";")[0])
        .join("; ");

      const endpoints = [
        { kind: "API", path: "/health", targetMs: 500 },
        { kind: "API", path: "/api/dashboard", targetMs: 500 },
        { kind: "API", path: "/api/stock/balances", targetMs: 500 },
        { kind: "API", path: "/api/stock/ledger", targetMs: 500 },
        { kind: "API", path: "/api/stock/counts", targetMs: 500 },
        { kind: "API", path: "/api/trips", targetMs: 500 },
        { kind: "API", path: "/api/attendance", targetMs: 500 },
        { kind: "API", path: "/api/reports/daily?date=2025-12-15", targetMs: 500 },
        { kind: "API", path: "/api/reports/agent-performance?date=2025-12-15", targetMs: 500 },
        { kind: "API", path: "/api/planning?date=2025-12-15", targetMs: 500 },
        { kind: "API", path: "/api/audit-log", targetMs: 500 },
        { kind: "API", path: "/api/corrections", targetMs: 500 },
        { kind: "PAGE", path: "/pages/dashboard.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/daily-report.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/agent-performance.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/stock-ledger.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/trips.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/dispatch.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/return.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/planning.html", targetMs: 2000 },
        { kind: "PAGE", path: "/pages/audit-log.html", targetMs: 2000 }
      ];

      // Warm-up request once, then measure 3 samples per endpoint and report max & avg
      const results = [];
      for (const ep of endpoints) {
        await httpRequest(baseUrl, ep.path, { headers: { Cookie: cookieHeader } });
        const samples = [];
        let lastStatus = 0;
        for (let i = 0; i < 3; i++) {
          const t0 = performance.now();
          const res = await httpRequest(baseUrl, ep.path, { headers: { Cookie: cookieHeader } });
          const elapsed = performance.now() - t0;
          lastStatus = res.status;
          samples.push(elapsed);
        }
        const avgMs = Number((samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(2));
        const maxMs = Number(Math.max(...samples).toFixed(2));
        results.push({
          ...ep,
          status: lastStatus,
          avgMs,
          maxMs,
          passed: lastStatus === 200 && maxMs < ep.targetMs
        });
      }

      results.sort((a, b) => b.maxMs - a.maxMs);
      return { rowCounts, results };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const dbUrl = process.env.TEST_DATABASE_URL || "";
  const report = await runPerfCheck(dbUrl);
  console.log("Synthetic 1-year dataset counts:", report.rowCounts);
  console.log("\nSlowest endpoints (sorted by maxMs):");
  for (const r of report.results) {
    console.log(
      `[${r.passed ? "PASS" : "FAIL"}] ${r.kind.padEnd(4)} ${r.path.padEnd(48)} status=${r.status} avg=${r.avgMs}ms max=${r.maxMs}ms (limit ${r.targetMs}ms)`
    );
  }
  const failed = report.results.filter((r) => !r.passed);
  if (failed.length > 0) {
    throw new Error(`${failed.length} endpoint(s) exceeded performance target or returned non-200.`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Performance check failed:", err.message);
    process.exit(1);
  });
}

module.exports = {
  assertSafeTestDbUrl,
  seedOneYearSyntheticData,
  runPerfCheck
};
