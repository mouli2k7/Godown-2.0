const { insertAuditLog } = require("./auditService");
const { getIstDateString, formatDateOnly, getIstDayUtcBounds } = require("../utils/dateIst");
const { parsePagination } = require("../utils/pagination");

function isUnsupportedMockSqlError(err) {
  return /(unsupported query|unhandled.*sql)/i.test(String(err && err.message));
}

function finalizeBalances(row) {
  const balances = createEmptyBalances();
  for (const cat of CATEGORIES) {
    balances[cat] = Number(row[cat] || 0);
  }
  balances.totalTracked =
    balances.full +
    balances.empty +
    balances.damaged +
    balances.missing_disputed +
    balances.at_filling_plant +
    balances.with_agents;
  return balances;
}

const CATEGORIES = [
  "full",
  "empty",
  "damaged",
  "missing_disputed",
  "at_filling_plant",
  "with_agents"
];

const CATEGORY_LABELS = {
  full: "Full cylinders",
  empty: "Empty cylinders",
  damaged: "Damaged cylinders",
  missing_disputed: "Missing or disputed",
  at_filling_plant: "At filling plant",
  with_agents: "Out with delivery agents"
};

const MOVEMENT_RULES = {
  opening_stock: {
    label: "Opening stock (Go-live)",
    allowedRoles: ["admin"],
    defaultFrom: null,
    allowedFrom: [null],
    defaultTo: "full",
    allowedTo: CATEGORIES,
    requiresEmployee: false,
    requiresReason: true
  },
  plant_full_receipt: {
    label: "New full receipt from plant",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: null,
    allowedFrom: [null],
    defaultTo: "full",
    allowedTo: ["full"],
    requiresEmployee: false,
    requiresReason: false
  },
  plant_empty_out: {
    label: "Sent to filling plant",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "empty",
    allowedFrom: ["empty", "damaged"],
    defaultTo: "at_filling_plant",
    allowedTo: ["at_filling_plant"],
    requiresEmployee: false,
    requiresReason: false
  },
  plant_refill_return: {
    label: "Returned from refilling",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "at_filling_plant",
    allowedFrom: ["at_filling_plant"],
    defaultTo: "full",
    allowedTo: ["full", "damaged", "empty"],
    requiresEmployee: false,
    requiresReason: false
  },
  dispatch_out: {
    label: "Dispatched to delivery agent",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "full",
    allowedFrom: ["full"],
    defaultTo: "with_agents",
    allowedTo: ["with_agents"],
    requiresEmployee: true,
    requiresReason: false
  },
  return_full_undelivered: {
    label: "Full returned undelivered",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "with_agents",
    allowedFrom: ["with_agents"],
    defaultTo: "full",
    allowedTo: ["full"],
    requiresEmployee: true,
    requiresReason: false
  },
  return_empty: {
    label: "Empty returned by agent",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "with_agents",
    allowedFrom: ["with_agents"],
    defaultTo: "empty",
    allowedTo: ["empty"],
    requiresEmployee: true,
    requiresReason: false
  },
  damaged_marked: {
    label: "Classified as damaged",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "full",
    allowedFrom: ["full", "empty", "with_agents", "at_filling_plant"],
    defaultTo: "damaged",
    allowedTo: ["damaged"],
    requiresEmployee: false,
    requiresReason: true
  },
  missing_disputed: {
    label: "Classified as missing or disputed",
    allowedRoles: ["admin", "godown_manager"],
    defaultFrom: "full",
    allowedFrom: ["full", "empty", "with_agents", "at_filling_plant", "damaged"],
    defaultTo: "missing_disputed",
    allowedTo: ["missing_disputed"],
    requiresEmployee: false,
    requiresReason: true
  },
  approved_adjustment: {
    label: "Approved inventory adjustment",
    allowedRoles: ["admin"],
    defaultFrom: null,
    allowedFrom: [null, ...CATEGORIES],
    defaultTo: null,
    allowedTo: [null, ...CATEGORIES],
    requiresEmployee: false,
    requiresReason: true
  }
};

function createEmptyBalances() {
  return {
    full: 0,
    empty: 0,
    damaged: 0,
    missing_disputed: 0,
    at_filling_plant: 0,
    with_agents: 0,
    totalTracked: 0
  };
}

function normalizeCategoryInput(value) {
  if (value === undefined || value === null || value === "" || value === "none") {
    return null;
  }
  return String(value).trim();
}

function parseNonNegativeInt(value) {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function parsePositiveInt(value) {
  const num = parseNonNegativeInt(value);
  if (num === null || num <= 0) return null;
  return num;
}

function deriveCylinderStatus(fromCategory, toCategory) {
  if (toCategory && toCategory !== "at_filling_plant" && toCategory !== "with_agents") {
    return toCategory;
  }
  if (fromCategory && fromCategory !== "at_filling_plant" && fromCategory !== "with_agents") {
    return fromCategory;
  }
  return toCategory || fromCategory || "full";
}

async function computeBalances(client) {
  try {
    const res = await client.query(
      `SELECT
         COALESCE(SUM(CASE WHEN to_category = 'full' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'full' THEN quantity ELSE 0 END), 0)::int AS full,
         COALESCE(SUM(CASE WHEN to_category = 'empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'empty' THEN quantity ELSE 0 END), 0)::int AS empty,
         COALESCE(SUM(CASE WHEN to_category = 'damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'damaged' THEN quantity ELSE 0 END), 0)::int AS damaged,
         COALESCE(SUM(CASE WHEN to_category = 'missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'missing_disputed' THEN quantity ELSE 0 END), 0)::int AS missing_disputed,
         COALESCE(SUM(CASE WHEN to_category = 'at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS at_filling_plant,
         COALESCE(SUM(CASE WHEN to_category = 'with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category = 'with_agents' THEN quantity ELSE 0 END), 0)::int AS with_agents
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'`
    );
    if (res.rows.length === 1 && Object.prototype.hasOwnProperty.call(res.rows[0], "full")) {
      return finalizeBalances(res.rows[0]);
    }
  } catch (err) {
    if (!isUnsupportedMockSqlError(err)) throw err;
  }

  const res = await client.query(
    `SELECT from_category, to_category, quantity
     FROM stock_ledger_entries
     WHERE confirmation_status = 'confirmed'`
  );

  const balances = createEmptyBalances();
  for (const row of res.rows) {
    const qty = Number(row.quantity || 0);
    if (row.from_category && Object.prototype.hasOwnProperty.call(balances, row.from_category)) {
      balances[row.from_category] -= qty;
    }
    if (row.to_category && Object.prototype.hasOwnProperty.call(balances, row.to_category)) {
      balances[row.to_category] += qty;
    }
  }

  return finalizeBalances(balances);
}

async function computeTodaySummary(client, dateStr) {
  const { dateStr: targetDate, startIso, endIso } = getIstDayUtcBounds(dateStr);
  const summary = {
    date: targetDate,
    movementsCount: 0,
    plantFullReceived: 0,
    sentToPlant: 0,
    dispatched: 0,
    returnedUndelivered: 0,
    emptiesReturned: 0,
    damagedMarked: 0,
    missingMarked: 0
  };

  try {
    const res = await client.query(
      `SELECT movement_type, COUNT(*)::int AS cnt, COALESCE(SUM(quantity), 0)::int AS qty
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'
         AND occurred_at >= $1
         AND occurred_at < $2
       GROUP BY movement_type`,
      [startIso, endIso]
    );
    if (res.rows.length === 0 || Object.prototype.hasOwnProperty.call(res.rows[0], "cnt")) {
      for (const row of res.rows) {
        const cnt = Number(row.cnt || 0);
        const qty = Number(row.qty || 0);
        summary.movementsCount += cnt;
        if (row.movement_type === "plant_full_receipt" || row.movement_type === "plant_refill_return") {
          summary.plantFullReceived += qty;
        } else if (row.movement_type === "plant_empty_out") {
          summary.sentToPlant += qty;
        } else if (row.movement_type === "dispatch_out") {
          summary.dispatched += qty;
        } else if (row.movement_type === "return_full_undelivered") {
          summary.returnedUndelivered += qty;
        } else if (row.movement_type === "return_empty") {
          summary.emptiesReturned += qty;
        } else if (row.movement_type === "damaged_marked") {
          summary.damagedMarked += qty;
        } else if (row.movement_type === "missing_disputed") {
          summary.missingMarked += qty;
        }
      }
      return summary;
    }
  } catch (err) {
    if (!isUnsupportedMockSqlError(err)) throw err;
  }

  const res = await client.query(
    `SELECT movement_type, quantity, occurred_at
     FROM stock_ledger_entries
     WHERE confirmation_status = 'confirmed'`
  );

  for (const row of res.rows) {
    if (getIstDateString(row.occurred_at) !== targetDate) continue;
    const qty = Number(row.quantity || 0);
    summary.movementsCount += 1;
    if (row.movement_type === "plant_full_receipt" || row.movement_type === "plant_refill_return") {
      summary.plantFullReceived += qty;
    } else if (row.movement_type === "plant_empty_out") {
      summary.sentToPlant += qty;
    } else if (row.movement_type === "dispatch_out") {
      summary.dispatched += qty;
    } else if (row.movement_type === "return_full_undelivered") {
      summary.returnedUndelivered += qty;
    } else if (row.movement_type === "return_empty") {
      summary.emptiesReturned += qty;
    } else if (row.movement_type === "damaged_marked") {
      summary.damagedMarked += qty;
    } else if (row.movement_type === "missing_disputed") {
      summary.missingMarked += qty;
    }
  }

  return summary;
}

async function computeStockOverview(client, dateStr) {
  const { dateStr: targetDate, startIso, endIso } = getIstDayUtcBounds(dateStr);
  const prevMs = Date.parse(`${targetDate}T12:00:00Z`) - 24 * 60 * 60 * 1000;
  const previousDate = new Date(prevMs).toISOString().slice(0, 10);

  try {
    const res = await client.query(
      `WITH eff AS (
         SELECT e.movement_type, e.from_category, e.to_category, e.quantity,
                e.occurred_at AS raw_ts,
                COALESCE(orig.occurred_at, e.occurred_at) AS eff_ts
         FROM stock_ledger_entries e
         LEFT JOIN stock_ledger_entries orig
           ON orig.id = e.reverses_entry_id AND orig.confirmation_status = 'confirmed'
         WHERE e.confirmation_status = 'confirmed'
       ),
       prior AS (
         SELECT EXISTS(SELECT 1 FROM eff WHERE eff_ts < $1::timestamptz) AS has_prior
       )
       SELECT
         COALESCE(SUM(CASE WHEN to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='full' THEN quantity ELSE 0 END), 0)::int AS cur_full,
         COALESCE(SUM(CASE WHEN to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='empty' THEN quantity ELSE 0 END), 0)::int AS cur_empty,
         COALESCE(SUM(CASE WHEN to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS cur_damaged,
         COALESCE(SUM(CASE WHEN to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS cur_missing_disputed,
         COALESCE(SUM(CASE WHEN to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS cur_at_filling_plant,
         COALESCE(SUM(CASE WHEN to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS cur_with_agents,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS closing_full,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS closing_empty,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS closing_damaged,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS closing_missing_disputed,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS closing_at_filling_plant,
         COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS closing_with_agents,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS opening_full,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS opening_empty,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS opening_damaged,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS opening_missing_disputed,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS opening_at_filling_plant,
         COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (NOT prior.has_prior AND eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS opening_with_agents,
         COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS rec_full,
         COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS rec_empty,
         COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return','opening_stock') AND NOT (NOT prior.has_prior AND movement_type='opening_stock') AND from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS rec_damaged,
         COUNT(*) FILTER (WHERE raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz)::int AS today_movements_count,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return') THEN quantity ELSE 0 END), 0)::int AS today_plant_full,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'plant_empty_out' THEN quantity ELSE 0 END), 0)::int AS today_sent_plant,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'dispatch_out' THEN quantity ELSE 0 END), 0)::int AS today_dispatched,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'return_full_undelivered' THEN quantity ELSE 0 END), 0)::int AS today_ret_undeliv,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'return_empty' THEN quantity ELSE 0 END), 0)::int AS today_ret_empty,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'damaged_marked' THEN quantity ELSE 0 END), 0)::int AS today_damaged,
         COALESCE(SUM(CASE WHEN raw_ts >= $1::timestamptz AND raw_ts < $2::timestamptz AND movement_type = 'missing_disputed' THEN quantity ELSE 0 END), 0)::int AS today_missing
       FROM eff CROSS JOIN prior`,
      [startIso, endIso]
    );
    const r = res.rows[0];
    if (r && Object.prototype.hasOwnProperty.call(r, "cur_full") && Object.prototype.hasOwnProperty.call(r, "closing_full")) {
      return {
        balances: finalizeBalances({
          full: r.cur_full,
          empty: r.cur_empty,
          damaged: r.cur_damaged,
          missing_disputed: r.cur_missing_disputed,
          at_filling_plant: r.cur_at_filling_plant,
          with_agents: r.cur_with_agents
        }),
        todaySummary: {
          date: targetDate,
          movementsCount: Number(r.today_movements_count || 0),
          plantFullReceived: Number(r.today_plant_full || 0),
          sentToPlant: Number(r.today_sent_plant || 0),
          dispatched: Number(r.today_dispatched || 0),
          returnedUndelivered: Number(r.today_ret_undeliv || 0),
          emptiesReturned: Number(r.today_ret_empty || 0),
          damagedMarked: Number(r.today_damaged || 0),
          missingMarked: Number(r.today_missing || 0)
        },
        rollover: {
          currentDateIst: targetDate,
          previousDateIst: previousDate,
          rolloverTimeIst: "00:00 IST",
          opening: finalizeBalances({
            full: r.opening_full,
            empty: r.opening_empty,
            damaged: r.opening_damaged,
            missing_disputed: r.opening_missing_disputed,
            at_filling_plant: r.opening_at_filling_plant,
            with_agents: r.opening_with_agents
          }),
          receivedAfterMidnight: {
            full: Number(r.rec_full || 0),
            empty: Number(r.rec_empty || 0),
            damaged: Number(r.rec_damaged || 0)
          },
          closing: finalizeBalances({
            full: r.closing_full,
            empty: r.closing_empty,
            damaged: r.closing_damaged,
            missing_disputed: r.closing_missing_disputed,
            at_filling_plant: r.closing_at_filling_plant,
            with_agents: r.closing_with_agents
          })
        }
      };
    }
  } catch (err) {
    if (/(does not exist)/i.test(String(err && err.message))) {
      return null;
    }
    if (!isUnsupportedMockSqlError(err)) throw err;
  }

  return null;
}

async function computeStockRollover(client, dateStr) {
  const overview = await computeStockOverview(client, dateStr);
  if (overview && overview.rollover) return overview.rollover;

  const targetDate = dateStr || getIstDateString();
  const prevMs = Date.parse(`${targetDate}T12:00:00Z`) - 24 * 60 * 60 * 1000;
  const previousDate = new Date(prevMs).toISOString().slice(0, 10);

  let rows;
  try {
    const res = await client.query(
      `SELECT id, movement_type, from_category, to_category, quantity, occurred_at, entry_kind, reverses_entry_id
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'
       ORDER BY occurred_at ASC, id ASC`
    );
    rows = res.rows;
  } catch (err) {
    if (/(unsupported query|unhandled.*sql|does not exist)/i.test(String(err && err.message))) {
      return null;
    }
    throw err;
  }

  const entryDateById = new Map();
  for (const r of rows) {
    entryDateById.set(Number(r.id), getIstDateString(r.occurred_at));
  }

  const opening = createEmptyBalances();
  const closing = createEmptyBalances();
  const receivedAfterMidnight = { full: 0, empty: 0, damaged: 0 };

  let hasPriorDayActivity = false;
  for (const r of rows) {
    const d =
      r.reverses_entry_id && entryDateById.has(Number(r.reverses_entry_id))
        ? entryDateById.get(Number(r.reverses_entry_id))
        : getIstDateString(r.occurred_at);
    if (d < targetDate) {
      hasPriorDayActivity = true;
      break;
    }
  }

  for (const r of rows) {
    const effDate =
      r.reverses_entry_id && entryDateById.has(Number(r.reverses_entry_id))
        ? entryDateById.get(Number(r.reverses_entry_id))
        : getIstDateString(r.occurred_at);
    const qty = Number(r.quantity || 0);
    const applyTo = (b) => {
      if (r.from_category && Object.prototype.hasOwnProperty.call(b, r.from_category)) b[r.from_category] -= qty;
      if (r.to_category && Object.prototype.hasOwnProperty.call(b, r.to_category)) b[r.to_category] += qty;
    };

    if (effDate <= targetDate) {
      applyTo(closing);
    }

    const isInitialGoLiveToday = !hasPriorDayActivity && effDate === targetDate && r.movement_type === "opening_stock";
    if (effDate < targetDate || isInitialGoLiveToday) {
      applyTo(opening);
    } else if (effDate === targetDate) {
      if (
        r.movement_type === "plant_full_receipt" ||
        r.movement_type === "plant_refill_return" ||
        r.movement_type === "opening_stock"
      ) {
        receivedAfterMidnight.full +=
          (r.to_category === "full" ? qty : 0) - (r.from_category === "full" ? qty : 0);
        receivedAfterMidnight.empty +=
          (r.to_category === "empty" ? qty : 0) - (r.from_category === "empty" ? qty : 0);
        receivedAfterMidnight.damaged +=
          (r.to_category === "damaged" ? qty : 0) - (r.from_category === "damaged" ? qty : 0);
      }
    }
  }

  return {
    currentDateIst: targetDate,
    previousDateIst: previousDate,
    rolloverTimeIst: "00:00 IST",
    opening: finalizeBalances(opening),
    receivedAfterMidnight,
    closing: finalizeBalances(closing)
  };
}

async function computeAgentBreakdown(client, dateStr) {
  const { dateStr: targetDate, startIso, endIso } = getIstDayUtcBounds(dateStr);

  try {
    const aggRes = await client.query(
      `SELECT
         e.related_employee_id AS employee_id,
         u.employee_code,
         u.name AS employee_name,
         COALESCE(SUM(CASE WHEN e.movement_type = 'dispatch_out' THEN (CASE WHEN e.entry_kind = 'reversal' THEN -e.quantity ELSE e.quantity END) ELSE 0 END), 0)::int AS dispatched,
         COALESCE(SUM(CASE WHEN e.movement_type = 'return_full_undelivered' THEN (CASE WHEN e.entry_kind = 'reversal' THEN -e.quantity ELSE e.quantity END) ELSE 0 END), 0)::int AS returned_undelivered,
         COALESCE(SUM(CASE WHEN e.movement_type = 'return_empty' THEN (CASE WHEN e.entry_kind = 'reversal' THEN -e.quantity ELSE e.quantity END) ELSE 0 END), 0)::int AS empties_returned
       FROM stock_ledger_entries e
       LEFT JOIN stock_ledger_entries orig
         ON orig.id = e.reverses_entry_id AND orig.confirmation_status = 'confirmed'
       LEFT JOIN users u ON u.id = e.related_employee_id
       WHERE e.confirmation_status = 'confirmed'
         AND e.related_employee_id IS NOT NULL
         AND e.movement_type IN ('dispatch_out', 'return_full_undelivered', 'return_empty')
         AND COALESCE(orig.occurred_at, e.occurred_at) >= $1
         AND COALESCE(orig.occurred_at, e.occurred_at) < $2
       GROUP BY e.related_employee_id, u.employee_code, u.name`,
      [startIso, endIso]
    );
    if (aggRes.rows.length === 0 || Object.prototype.hasOwnProperty.call(aggRes.rows[0], "dispatched")) {
      const agents = [];
      const totals = {
        dispatched: 0,
        returnedUndelivered: 0,
        delivered: 0,
        emptiesReturned: 0,
        openDifference: 0
      };
      for (const r of aggRes.rows) {
        const empId = Number(r.employee_id);
        const dispatched = Number(r.dispatched || 0);
        const returnedUndelivered = Number(r.returned_undelivered || 0);
        const emptiesReturned = Number(r.empties_returned || 0);
        const delivered = dispatched - returnedUndelivered;
        const openDifference = delivered - emptiesReturned;
        agents.push({
          employeeId: empId,
          employeeCode: r.employee_code || `EMP-${empId}`,
          employeeName: r.employee_name || `Employee #${empId}`,
          dispatched,
          returnedUndelivered,
          delivered,
          emptiesReturned,
          openDifference
        });
        totals.dispatched += dispatched;
        totals.returnedUndelivered += returnedUndelivered;
        totals.delivered += delivered;
        totals.emptiesReturned += emptiesReturned;
        totals.openDifference += openDifference;
      }
      agents.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
      return { date: targetDate, agents, totals };
    }
  } catch (err) {
    if (!isUnsupportedMockSqlError(err)) throw err;
  }
  const [ledgerRes, usersRes] = await Promise.all([
    client.query(
      `SELECT id, movement_type, quantity, occurred_at, related_employee_id, entry_kind, reverses_entry_id
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'`
    ),
    client.query(
      `SELECT id, employee_code, name, role
       FROM users`
    )
  ]);

  const entryDateById = new Map();
  for (const r of ledgerRes.rows) {
    entryDateById.set(Number(r.id), getIstDateString(r.occurred_at));
  }

  const userMap = new Map();
  for (const u of usersRes.rows) {
    userMap.set(Number(u.id), u);
  }

  const byAgent = new Map();
  for (const row of ledgerRes.rows) {
    if (!row.related_employee_id) continue;
    if (!["dispatch_out", "return_full_undelivered", "return_empty"].includes(row.movement_type)) continue;
    const effectiveDate =
      row.reverses_entry_id && entryDateById.has(Number(row.reverses_entry_id))
        ? entryDateById.get(Number(row.reverses_entry_id))
        : getIstDateString(row.occurred_at);
    if (effectiveDate !== targetDate) continue;

    const empId = Number(row.related_employee_id);
    if (!byAgent.has(empId)) {
      const emp = userMap.get(empId);
      byAgent.set(empId, {
        employeeId: empId,
        employeeCode: emp ? emp.employee_code : `EMP-${empId}`,
        employeeName: emp ? emp.name : `Employee #${empId}`,
        dispatched: 0,
        returnedUndelivered: 0,
        delivered: 0,
        emptiesReturned: 0,
        openDifference: 0
      });
    }
    const bucket = byAgent.get(empId);
    const sign = row.entry_kind === "reversal" ? -1 : 1;
    const qty = sign * Number(row.quantity || 0);
    if (row.movement_type === "dispatch_out") {
      bucket.dispatched += qty;
    } else if (row.movement_type === "return_full_undelivered") {
      bucket.returnedUndelivered += qty;
    } else if (row.movement_type === "return_empty") {
      bucket.emptiesReturned += qty;
    }
  }

  const agents = [];
  const totals = {
    dispatched: 0,
    returnedUndelivered: 0,
    delivered: 0,
    emptiesReturned: 0,
    openDifference: 0
  };

  for (const item of byAgent.values()) {
    item.delivered = item.dispatched - item.returnedUndelivered;
    item.openDifference = item.delivered - item.emptiesReturned;
    agents.push(item);

    totals.dispatched += item.dispatched;
    totals.returnedUndelivered += item.returnedUndelivered;
    totals.delivered += item.delivered;
    totals.emptiesReturned += item.emptiesReturned;
    totals.openDifference += item.openDifference;
  }

  agents.sort((a, b) => a.employeeName.localeCompare(b.employeeName));

  return {
    date: targetDate,
    agents,
    totals
  };
}

function formatLedgerRow(row, userMap) {
  const relatedEmp = row.related_employee_id ? userMap.get(Number(row.related_employee_id)) : null;
  const recorder = row.recorded_by ? userMap.get(Number(row.recorded_by)) : null;
  const numericId = Number(row.id);
  const transactionId = row.transaction_id || `L-${String(numericId).padStart(4, "0")}`;
  const rule = MOVEMENT_RULES[row.movement_type];

  return {
    id: numericId,
    transactionId,
    movementType: row.movement_type,
    movementLabel: rule ? rule.label : row.movement_type,
    cylinderStatus: row.cylinder_status,
    fromCategory: row.from_category || null,
    toCategory: row.to_category || null,
    quantity: Number(row.quantity),
    occurredAt: row.occurred_at,
    occurredDateIst: getIstDateString(row.occurred_at),
    relatedEmployeeId: row.related_employee_id ? Number(row.related_employee_id) : null,
    relatedEmployeeCode: relatedEmp ? relatedEmp.employee_code : null,
    relatedEmployeeName: relatedEmp ? relatedEmp.name : null,
    relatedTripId: row.related_trip_id || null,
    confirmationStatus: row.confirmation_status,
    recordedById: Number(row.recorded_by),
    recordedByCode: recorder ? recorder.employee_code : null,
    recordedByName: recorder ? recorder.name : "System",
    auditRef: row.audit_ref || "",
    countId: row.count_id ? Number(row.count_id) : null,
    entryKind: row.entry_kind || "normal",
    reversesEntryId: row.reverses_entry_id ? Number(row.reverses_entry_id) : null,
    correctionRequestId: row.correction_request_id ? Number(row.correction_request_id) : null,
    notes: row.notes || "",
    createdAt: row.created_at
  };
}

function formatCountRow(row, userMap) {
  const counter = row.counted_by ? userMap.get(Number(row.counted_by)) : null;
  const resolver = row.resolved_by ? userMap.get(Number(row.resolved_by)) : null;
  const numericId = Number(row.id);
  return {
    id: numericId,
    countCode: row.count_code || `CNT-${String(numericId).padStart(4, "0")}`,
    countType: row.count_type,
    countDate: formatDateOnly(row.count_date),
    countedAt: row.counted_at,
    countedById: Number(row.counted_by),
    countedByName: counter ? counter.name : "Staff",
    systemFull: Number(row.system_full),
    systemEmpty: Number(row.system_empty),
    systemDamaged: Number(row.system_damaged),
    systemMissingDisputed: Number(row.system_missing_disputed || 0),
    systemAtFillingPlant: Number(row.system_at_filling_plant || 0),
    systemWithAgents: Number(row.system_with_agents || 0),
    physicalFull: Number(row.physical_full),
    physicalEmpty: Number(row.physical_empty),
    physicalDamaged: Number(row.physical_damaged),
    discrepancyFull: Number(row.discrepancy_full),
    discrepancyEmpty: Number(row.discrepancy_empty),
    discrepancyDamaged: Number(row.discrepancy_damaged),
    status: row.status,
    notes: row.notes || "",
    correctedAfterClose: Boolean(row.corrected_after_close),
    lastCorrectedAfterCloseAt: row.last_corrected_after_close_at || null,
    resolvedByName: resolver ? resolver.name : null,
    resolvedAt: row.resolved_at || null,
    resolutionNote: row.resolution_note || ""
  };
}

async function loadUserMap(client) {
  const res = await client.query(
    `SELECT id, employee_code, name, role, active
     FROM users
     ORDER BY id ASC`
  );
  const userMap = new Map();
  for (const row of res.rows) {
    userMap.set(Number(row.id), row);
  }
  return userMap;
}

async function resolveEmployeeByIdentifier(client, identifier) {
  if (identifier === undefined || identifier === null || identifier === "") return null;
  const raw = String(identifier).trim();
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT id, employee_code, name, role, active FROM users WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query(
        "SELECT id, employee_code, name, role, active FROM users WHERE LOWER(employee_code) = LOWER($1) LIMIT 1",
        [raw]
      );
  return res.rows[0] || null;
}

async function acquireAdvisoryLock(client, lockKey) {
  try {
    await client.query("SELECT pg_advisory_xact_lock($1)", [lockKey]);
  } catch (err) {
    // In-memory test pool may not implement pg_advisory_xact_lock
    if (!/not implemented|unsupported/i.test(err.message)) {
      throw err;
    }
  }
}

async function listLedgerEntries(pool, filters = {}) {
  const { limit, offset } = parsePagination(filters, { defaultLimit: 200, maxLimit: 500 });
  const [userMap, balances] = await Promise.all([
    loadUserMap(pool),
    computeBalances(pool)
  ]);

  let rows = null;
  let hasMore = false;

  try {
    const where = [];
    const params = [];

    if (filters.movementType && filters.movementType !== "all") {
      params.push(String(filters.movementType).trim());
      where.push(`movement_type = $${params.length}`);
    }
    if (filters.cylinderStatus && filters.cylinderStatus !== "all") {
      params.push(String(filters.cylinderStatus).trim());
      where.push(`(cylinder_status = $${params.length} OR from_category = $${params.length} OR to_category = $${params.length})`);
    }
    if (filters.employeeId && filters.employeeId !== "all") {
      const target = String(filters.employeeId).trim().toLowerCase();
      let matchedUserId = null;
      for (const u of userMap.values()) {
        if (String(u.id) === target || (u.employee_code && u.employee_code.toLowerCase() === target)) {
          matchedUserId = Number(u.id);
          break;
        }
      }
      if (matchedUserId === null) {
        rows = [];
      } else {
        params.push(matchedUserId);
        where.push(`related_employee_id = $${params.length}`);
      }
    }
    if (filters.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.dateFrom).trim())) {
      params.push(getIstDayUtcBounds(String(filters.dateFrom).trim()).startIso);
      where.push(`occurred_at >= $${params.length}::timestamptz`);
    }
    if (filters.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.dateTo).trim())) {
      params.push(getIstDayUtcBounds(String(filters.dateTo).trim()).endIso);
      where.push(`occurred_at < $${params.length}::timestamptz`);
    }
    if (filters.search) {
      const q = String(filters.search).trim().toLowerCase();
      const matchedEmpIds = [];
      for (const u of userMap.values()) {
        if (
          (u.name && u.name.toLowerCase().includes(q)) ||
          (u.employee_code && u.employee_code.toLowerCase().includes(q))
        ) {
          matchedEmpIds.push(Number(u.id));
        }
      }
      const matchedMovementTypes = Object.entries(MOVEMENT_RULES)
        .filter(([, rule]) => rule.label.toLowerCase().includes(q))
        .map(([k]) => k);
      const orParts = [
        `LOWER(COALESCE(transaction_id, '')) LIKE $${params.length + 1}`,
        `LOWER(COALESCE(cylinder_status, '')) LIKE $${params.length + 1}`,
        `LOWER(COALESCE(audit_ref, '')) LIKE $${params.length + 1}`,
        `LOWER(COALESCE(notes, '')) LIKE $${params.length + 1}`
      ];
      params.push(`%${q}%`);
      if (matchedEmpIds.length > 0) {
        params.push(matchedEmpIds);
        orParts.push(`related_employee_id = ANY($${params.length}::int[])`);
        orParts.push(`recorded_by = ANY($${params.length}::int[])`);
      }
      if (matchedMovementTypes.length > 0) {
        params.push(matchedMovementTypes);
        orParts.push(`movement_type = ANY($${params.length}::text[])`);
      }
      where.push(`(${orParts.join(" OR ")})`);
    }

    if (rows === null) {
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      params.push(limit + 1);
      const limitParam = `$${params.length}`;
      params.push(offset);
      const offsetParam = `$${params.length}`;
      const ledgerRes = await pool.query(
        `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                notes, created_at
         FROM stock_ledger_entries
         ${whereSql}
         ORDER BY occurred_at DESC, id DESC
         LIMIT ${limitParam} OFFSET ${offsetParam}`,
        params
      );
      hasMore = ledgerRes.rows.length > limit;
      rows = hasMore ? ledgerRes.rows.slice(0, limit) : ledgerRes.rows;
    }
  } catch (err) {
    if (!isUnsupportedMockSqlError(err)) throw err;
    rows = null;
  }

  let entries;
  if (rows !== null) {
    entries = rows.map((row) => formatLedgerRow(row, userMap));
  } else {
    const ledgerRes = await pool.query(
      `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
              quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
              recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
              notes, created_at
       FROM stock_ledger_entries
       ORDER BY occurred_at DESC, id DESC`
    );
    entries = ledgerRes.rows.map((row) => formatLedgerRow(row, userMap));

    if (filters.movementType && filters.movementType !== "all") {
      entries = entries.filter((e) => e.movementType === filters.movementType);
    }
    if (filters.cylinderStatus && filters.cylinderStatus !== "all") {
      entries = entries.filter(
        (e) =>
          e.cylinderStatus === filters.cylinderStatus ||
          e.fromCategory === filters.cylinderStatus ||
          e.toCategory === filters.cylinderStatus
      );
    }
    if (filters.employeeId && filters.employeeId !== "all") {
      const target = String(filters.employeeId).trim().toLowerCase();
      entries = entries.filter(
        (e) =>
          (e.relatedEmployeeId !== null && String(e.relatedEmployeeId) === target) ||
          (e.relatedEmployeeCode && e.relatedEmployeeCode.toLowerCase() === target)
      );
    }
    if (filters.dateFrom) {
      entries = entries.filter((e) => e.occurredDateIst >= filters.dateFrom);
    }
    if (filters.dateTo) {
      entries = entries.filter((e) => e.occurredDateIst <= filters.dateTo);
    }
    if (filters.search) {
      const q = String(filters.search).trim().toLowerCase();
      entries = entries.filter((e) => {
        const hay = [
          e.transactionId,
          e.movementLabel,
          e.cylinderStatus,
          e.relatedEmployeeName || "",
          e.relatedEmployeeCode || "",
          e.recordedByName || "",
          e.auditRef || "",
          e.notes || ""
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
    }
    hasMore = offset + limit < entries.length;
    entries = entries.slice(offset, offset + limit);
  }

  const employees = Array.from(userMap.values())
    .filter((u) => u.active)
    .map((u) => ({
      id: Number(u.id),
      employeeCode: u.employee_code,
      name: u.name,
      role: u.role
    }));

  return { entries, balances, employees, limit, offset, hasMore };
}

async function recordLedgerMovement(pool, payload, actor) {
  const movementType = String(payload.movementType || "").trim();
  const rule = MOVEMENT_RULES[movementType];
  if (!rule) {
    return { status: 400, error: "Select a valid cylinder movement type." };
  }

  if (!rule.allowedRoles.includes(actor.role)) {
    return {
      status: 403,
      error: `Only ${rule.allowedRoles.join(" or ")} can record ${rule.label.toLowerCase()}.`
    };
  }

  const quantity = parsePositiveInt(payload.quantity);
  if (quantity === null) {
    return { status: 400, error: "Quantity must be a whole number greater than 0." };
  }

  const fromCategory =
    payload.fromCategory !== undefined ? normalizeCategoryInput(payload.fromCategory) : rule.defaultFrom;
  const toCategory =
    payload.toCategory !== undefined ? normalizeCategoryInput(payload.toCategory) : rule.defaultTo;

  if (!rule.allowedFrom.includes(fromCategory)) {
    return { status: 400, error: `Invalid source category for ${rule.label}.` };
  }
  if (!rule.allowedTo.includes(toCategory)) {
    return { status: 400, error: `Invalid destination category for ${rule.label}.` };
  }
  if (!fromCategory && !toCategory) {
    return { status: 400, error: "Choose at least one stock category to decrease or increase." };
  }
  if (fromCategory && toCategory && fromCategory === toCategory) {
    return { status: 400, error: "Source and destination categories must be different." };
  }

  const notes = String(payload.notes || payload.reason || "").trim();
  if (rule.requiresReason && notes.length < 3) {
    return { status: 400, error: `Enter a short reason or note (at least 3 characters) for ${rule.label}.` };
  }

  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;
  if (idempotencyKey && idempotencyKey.length > 128) {
    return { status: 400, error: "Idempotency key is too long." };
  }

  const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    return { status: 400, error: "Invalid movement timestamp." };
  }

  const countId = payload.countId !== undefined && payload.countId !== null && payload.countId !== ""
    ? parsePositiveInt(payload.countId)
    : null;
  if (payload.countId !== undefined && payload.countId !== null && payload.countId !== "" && countId === null) {
    return { status: 400, error: "Invalid physical count reference." };
  }
  if (countId !== null && movementType !== "approved_adjustment") {
    return { status: 400, error: "Only an approved adjustment can resolve a physical stock count discrepancy." };
  }

  const relatedTripId = payload.relatedTripId ? String(payload.relatedTripId).trim() : null;
  const incomingStockRaw =
    payload.incomingStockId !== undefined && payload.incomingStockId !== null && String(payload.incomingStockId).trim() !== ""
      ? String(payload.incomingStockId).trim()
      : null;
  if (incomingStockRaw && !["plant_full_receipt", "plant_refill_return"].includes(movementType)) {
    return {
      status: 400,
      error: "Only plant full receipt or refill return movements can be linked to an incoming plant entry."
    };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30301);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const existingRes = await client.query(
        `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                recorded_by, audit_ref, count_id, notes, created_at
         FROM stock_ledger_entries
         WHERE idempotency_key = $1
         LIMIT 1`,
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const balances = await computeBalances(client);
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          entry: formatLedgerRow(existingRes.rows[0], userMap),
          balances
        };
      }
    }

    let relatedEmployee = null;
    if (payload.relatedEmployeeId !== undefined && payload.relatedEmployeeId !== null && payload.relatedEmployeeId !== "") {
      relatedEmployee = await resolveEmployeeByIdentifier(client, payload.relatedEmployeeId);
      if (!relatedEmployee) {
        await client.query("ROLLBACK");
        return { status: 400, error: "Selected employee was not found." };
      }
    }

    if (rule.requiresEmployee) {
      if (!relatedEmployee) {
        await client.query("ROLLBACK");
        return { status: 400, error: `Select a delivery agent for ${rule.label}.` };
      }
      if (!relatedEmployee.active) {
        await client.query("ROLLBACK");
        return { status: 400, error: "Cannot record a dispatch or return for an inactive employee." };
      }
      if (relatedEmployee.role !== "delivery") {
        await client.query("ROLLBACK");
        return { status: 400, error: "Selected employee must have the Delivery staff role." };
      }
    }

    const balances = await computeBalances(client);
    if (fromCategory && balances[fromCategory] - quantity < 0) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Rejected: ${CATEGORY_LABELS[fromCategory] || fromCategory} has only ${balances[fromCategory]} cylinder(s), so removing ${quantity} would make the balance negative.`
      };
    }

    let countRecord = null;
    if (countId !== null) {
      const countRes = await client.query(
        `SELECT id, count_code, status
         FROM physical_stock_counts
         WHERE id = $1
         LIMIT 1`,
        [countId]
      );
      if (countRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return { status: 404, error: "Physical count record was not found." };
      }
      countRecord = countRes.rows[0];
      if (countRecord.status !== "discrepancy_flagged") {
        await client.query("ROLLBACK");
        return { status: 400, error: "Selected physical count is not awaiting discrepancy resolution." };
      }
    }

    let incomingRecord = null;
    if (incomingStockRaw !== null) {
      const isNum = /^\d+$/.test(incomingStockRaw);
      const incRes = isNum
        ? await client.query("SELECT * FROM incoming_stock WHERE id = $1 LIMIT 1", [Number(incomingStockRaw)])
        : await client.query("SELECT * FROM incoming_stock WHERE LOWER(incoming_code) = LOWER($1) LIMIT 1", [incomingStockRaw]);
      if (incRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return { status: 404, error: "Selected incoming stock entry was not found." };
      }
      incomingRecord = incRes.rows[0];
      if (incomingRecord.status === "received" || incomingRecord.status === "cancelled") {
        await client.query("ROLLBACK");
        return {
          status: 409,
          error: `Incoming entry ${incomingRecord.incoming_code || incomingRecord.id} is already ${incomingRecord.status} and cannot be linked again.`
        };
      }
      const expectedMt = incomingRecord.movement_type || "plant_full_receipt";
      if (expectedMt !== movementType) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Incoming entry ${incomingRecord.incoming_code || incomingRecord.id} is for ${expectedMt}, not ${movementType}.`
        };
      }
    }

    const cylinderStatus = deriveCylinderStatus(fromCategory, toCategory);
    const auditAction =
      movementType === "opening_stock"
        ? "stock_opening_recorded"
        : movementType === "approved_adjustment"
          ? "stock_adjustment_approved"
          : "stock_movement_recorded";

    const flowParts = [];
    if (fromCategory) flowParts.push(`-${quantity} ${fromCategory}`);
    if (toCategory) flowParts.push(`+${quantity} ${toCategory}`);
    const flowText = flowParts.join(" -> ");

    const auditRow = await insertAuditLog(client, {
      actor,
      action: auditAction,
      entity: countRecord ? countRecord.count_code : incomingRecord ? (incomingRecord.incoming_code || `INC-${incomingRecord.id}`) : "STOCK_LEDGER",
      oldValue: fromCategory ? `${CATEGORY_LABELS[fromCategory]}: ${balances[fromCategory]}` : "None",
      newValue: `${rule.label}: ${flowText}${incomingRecord ? ` (Linked ${incomingRecord.incoming_code || incomingRecord.id}; expected ${incomingRecord.full_quantity}, received ${quantity})` : ""}${notes ? ` (${notes})` : ""}`,
      summary: `${actor.name} recorded ${rule.label.toLowerCase()} (${flowText})${
        relatedEmployee ? ` for ${relatedEmployee.name} (${relatedEmployee.employee_code})` : ""
      }${incomingRecord ? ` and linked ${incomingRecord.incoming_code || incomingRecord.id}` : ""}.`
    });
    const auditRef = auditRow.entry_code || `AUD-${String(Number(auditRow.id)).padStart(4, "0")}`;

    const insertRes = await client.query(
      `INSERT INTO stock_ledger_entries (
         transaction_id, movement_type, cylinder_status, from_category, to_category,
         quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
         recorded_by, audit_ref, count_id, notes, idempotency_key
       )
       VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12, $13)
       RETURNING id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                 quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                 recorded_by, audit_ref, count_id, notes, created_at`,
      [
        movementType,
        cylinderStatus,
        fromCategory,
        toCategory,
        quantity,
        occurredAt.toISOString(),
        relatedEmployee ? Number(relatedEmployee.id) : null,
        relatedTripId,
        Number(actor.id),
        auditRef,
        countId,
        notes,
        idempotencyKey
      ]
    );

    if (countRecord) {
      await client.query(
        `UPDATE physical_stock_counts
         SET status = 'resolved',
             resolved_by = $1,
             resolved_at = NOW(),
             resolution_note = $2
         WHERE id = $3`,
        [Number(actor.id), notes, countRecord.id]
      );
    }

    let linkedIncoming = null;
    if (incomingRecord) {
      const incUpd = await client.query(
        `UPDATE incoming_stock
         SET status = 'received',
             received_ledger_entry_id = $1,
             received_quantity = $2,
             received_by = $3,
             received_at = NOW()
         WHERE id = $4 AND status IN ('expected', 'confirmed')
         RETURNING id, incoming_code, full_quantity, received_quantity, status`,
        [Number(insertRes.rows[0].id), quantity, Number(actor.id), Number(incomingRecord.id)]
      );
      if (!incUpd.rows || incUpd.rows.length === 0) {
        const conflictErr = new Error(
          `Incoming entry ${incomingRecord.incoming_code || incomingRecord.id} could not be linked because it was already updated.`
        );
        conflictErr.httpStatus = 409;
        throw conflictErr;
      }
      const linkedRow = incUpd.rows[0];
      const expectedQty = Number(linkedRow.full_quantity);
      const actualQty = Number(linkedRow.received_quantity);
      linkedIncoming = {
        id: Number(linkedRow.id),
        incomingCode: linkedRow.incoming_code || `INC-${String(Number(linkedRow.id)).padStart(4, "0")}`,
        expectedQuantity: expectedQty,
        receivedQuantity: actualQty,
        variance: actualQty - expectedQty,
        status: linkedRow.status
      };
    }

    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 201,
      duplicate: false,
      entry: formatLedgerRow(insertRes.rows[0], userMap),
      balances: updatedBalances,
      linkedIncoming
    };
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.httpStatus) {
      return { status: err.httpStatus, error: err.message };
    }
    throw err;
  } finally {
    client.release();
  }
}

async function listPhysicalCounts(pool, dateParam) {
  let countsRes;
  let userMap;
  let balances;
  try {
    [countsRes, userMap, balances] = await Promise.all([
      pool.query(
        `SELECT id, count_code, count_type, count_date, counted_at, counted_by,
                system_full, system_empty, system_damaged,
                system_missing_disputed, system_at_filling_plant, system_with_agents,
                physical_full, physical_empty, physical_damaged,
                discrepancy_full, discrepancy_empty, discrepancy_damaged,
                status, notes, corrected_after_close, last_corrected_after_close_at,
                resolved_by, resolved_at, resolution_note
         FROM physical_stock_counts
         ORDER BY count_date DESC, counted_at DESC, id DESC
         LIMIT 200`
      ),
      loadUserMap(pool),
      computeBalances(pool)
    ]);
  } catch (err) {
    if (!isUnsupportedMockSqlError(err)) throw err;
    [countsRes, userMap, balances] = await Promise.all([
      pool.query(
        `SELECT id, count_code, count_type, count_date, counted_at, counted_by,
                system_full, system_empty, system_damaged,
                system_missing_disputed, system_at_filling_plant, system_with_agents,
                physical_full, physical_empty, physical_damaged,
                discrepancy_full, discrepancy_empty, discrepancy_damaged,
                status, notes, corrected_after_close, last_corrected_after_close_at,
                resolved_by, resolved_at, resolution_note
         FROM physical_stock_counts
         ORDER BY count_date DESC, counted_at DESC, id DESC`
      ),
      loadUserMap(pool),
      computeBalances(pool)
    ]);
  }

  const hasCorrectedAfterClose = countsRes.rows.some((r) => Boolean(r.corrected_after_close));
  let ledgerRows = null;
  let entryDateById = null;

  if (hasCorrectedAfterClose) {
    const ledgerRes = await pool.query(
      `SELECT id, from_category, to_category, quantity, occurred_at, reverses_entry_id
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'`
    );
    ledgerRows = ledgerRes.rows;
    entryDateById = new Map();
    for (const r of ledgerRows) {
      entryDateById.set(Number(r.id), getIstDateString(r.occurred_at));
    }
  }

  const counts = countsRes.rows.map((row) => {
    const formatted = formatCountRow(row, userMap);
    if (formatted.correctedAfterClose && ledgerRows) {
      const recomputed = createEmptyBalances();
      for (const e of ledgerRows) {
        const effDate =
          e.reverses_entry_id && entryDateById.has(Number(e.reverses_entry_id))
            ? entryDateById.get(Number(e.reverses_entry_id))
            : getIstDateString(e.occurred_at);
        if (effDate > formatted.countDate) continue;
        const q = Number(e.quantity || 0);
        if (e.from_category && Object.prototype.hasOwnProperty.call(recomputed, e.from_category)) {
          recomputed[e.from_category] -= q;
        }
        if (e.to_category && Object.prototype.hasOwnProperty.call(recomputed, e.to_category)) {
          recomputed[e.to_category] += q;
        }
      }
      formatted.recomputedSystemFull = recomputed.full;
      formatted.recomputedSystemEmpty = recomputed.empty;
      formatted.recomputedSystemDamaged = recomputed.damaged;
      formatted.recomputedDiscrepancyFull = formatted.physicalFull - recomputed.full;
      formatted.recomputedDiscrepancyEmpty = formatted.physicalEmpty - recomputed.empty;
      formatted.recomputedDiscrepancyDamaged = formatted.physicalDamaged - recomputed.damaged;
    }
    return formatted;
  });
  const breakdownDate =
    dateParam ||
    (counts.find((c) => c.status === "discrepancy_flagged") || {}).countDate ||
    getIstDateString();
  const agentBreakdown = await computeAgentBreakdown(pool, breakdownDate);

  return {
    counts,
    balances,
    agentBreakdown
  };
}

async function recordPhysicalCount(pool, payload, actor) {
  if (!["admin", "godown_manager"].includes(actor.role)) {
    return { status: 403, error: "Only the godown manager or admin can record physical stock counts." };
  }

  const countType = String(payload.countType || "").trim();
  if (!["opening", "closing"].includes(countType)) {
    return { status: 400, error: "Count type must be opening (start of day) or closing (end of day)." };
  }

  const countDate = payload.countDate ? String(payload.countDate).trim() : getIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(countDate)) {
    return { status: 400, error: "Count date must be formatted as YYYY-MM-DD." };
  }

  const physicalFull = parseNonNegativeInt(payload.physicalFull);
  const physicalEmpty = parseNonNegativeInt(payload.physicalEmpty);
  const physicalDamaged = parseNonNegativeInt(payload.physicalDamaged);
  if (physicalFull === null || physicalEmpty === null || physicalDamaged === null) {
    return { status: 400, error: "Physical counts for full, empty, and damaged must be 0 or greater." };
  }

  const notes = String(payload.notes || "").trim();
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30302);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const existingRes = await client.query(
        `SELECT id, count_code, count_type, count_date, counted_at, counted_by,
                system_full, system_empty, system_damaged,
                system_missing_disputed, system_at_filling_plant, system_with_agents,
                physical_full, physical_empty, physical_damaged,
                discrepancy_full, discrepancy_empty, discrepancy_damaged,
                status, notes, resolved_by, resolved_at, resolution_note
         FROM physical_stock_counts
         WHERE idempotency_key = $1
         LIMIT 1`,
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const count = formatCountRow(existingRes.rows[0], userMap);
        const agentBreakdown = await computeAgentBreakdown(client, count.countDate);
        await client.query("COMMIT");
        return { status: 200, duplicate: true, count, agentBreakdown };
      }
    }

    const system = await computeBalances(client);
    const discrepancyFull = physicalFull - system.full;
    const discrepancyEmpty = physicalEmpty - system.empty;
    const discrepancyDamaged = physicalDamaged - system.damaged;
    const isMatched = discrepancyFull === 0 && discrepancyEmpty === 0 && discrepancyDamaged === 0;
    const status = isMatched ? "matched" : "discrepancy_flagged";

    const insertRes = await client.query(
      `INSERT INTO physical_stock_counts (
         count_code, count_type, count_date, counted_by,
         system_full, system_empty, system_damaged,
         system_missing_disputed, system_at_filling_plant, system_with_agents,
         physical_full, physical_empty, physical_damaged,
         discrepancy_full, discrepancy_empty, discrepancy_damaged,
         status, notes, idempotency_key
       )
       VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING id, count_code, count_type, count_date, counted_at, counted_by,
                 system_full, system_empty, system_damaged,
                 system_missing_disputed, system_at_filling_plant, system_with_agents,
                 physical_full, physical_empty, physical_damaged,
                 discrepancy_full, discrepancy_empty, discrepancy_damaged,
                 status, notes, resolved_by, resolved_at, resolution_note`,
      [
        countType,
        countDate,
        Number(actor.id),
        system.full,
        system.empty,
        system.damaged,
        system.missing_disputed,
        system.at_filling_plant,
        system.with_agents,
        physicalFull,
        physicalEmpty,
        physicalDamaged,
        discrepancyFull,
        discrepancyEmpty,
        discrepancyDamaged,
        status,
        notes,
        idempotencyKey
      ]
    );

    const count = formatCountRow(insertRes.rows[0], userMap);
    const diffText = `Full ${discrepancyFull >= 0 ? "+" : ""}${discrepancyFull}, Empty ${discrepancyEmpty >= 0 ? "+" : ""}${discrepancyEmpty}, Damaged ${discrepancyDamaged >= 0 ? "+" : ""}${discrepancyDamaged}`;

    await insertAuditLog(client, {
      actor,
      action: isMatched ? "stock_count_recorded" : "stock_discrepancy_flagged",
      entity: count.countCode,
      oldValue: `System: ${system.full} full, ${system.empty} empty, ${system.damaged} damaged`,
      newValue: `Physical (${countType} ${countDate}): ${physicalFull} full, ${physicalEmpty} empty, ${physicalDamaged} damaged (${isMatched ? "Matched" : `Discrepancy: ${diffText}`})`,
      summary: `${actor.name} recorded ${countType} physical count ${count.countCode} for ${countDate}: ${isMatched ? "matched system balance" : `flagged discrepancy (${diffText})`}.`
    });

    const agentBreakdown = await computeAgentBreakdown(client, countDate);
    await client.query("COMMIT");

    return {
      status: 201,
      duplicate: false,
      count,
      agentBreakdown
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function insertConfirmedLedgerEntryInTx(
  client,
  {
    movementType,
    fromCategory = null,
    toCategory = null,
    quantity,
    occurredAt = new Date(),
    relatedEmployeeId = null,
    relatedTripId = null,
    recordedBy,
    auditRef = "",
    countId = null,
    entryKind = "normal",
    reversesEntryId = null,
    correctionRequestId = null,
    notes = "",
    idempotencyKey = null
  }
) {
  const qty = parsePositiveInt(quantity);
  if (qty === null) {
    throw new Error("Quantity must be a whole number greater than 0.");
  }

  const balances = await computeBalances(client);
  if (fromCategory && balances[fromCategory] - qty < 0) {
    const err = new Error(
      `Rejected: ${CATEGORY_LABELS[fromCategory] || fromCategory} has only ${balances[fromCategory]} cylinder(s), so removing ${qty} would make the balance negative.`
    );
    err.httpStatus = 400;
    throw err;
  }

  const cylinderStatus = deriveCylinderStatus(fromCategory, toCategory);
  const occurredIso = occurredAt instanceof Date ? occurredAt.toISOString() : new Date(occurredAt).toISOString();

  const insertRes = await client.query(
    `INSERT INTO stock_ledger_entries (
       transaction_id, movement_type, cylinder_status, from_category, to_category,
       quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
       recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
       notes, idempotency_key
     )
     VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING id, transaction_id, movement_type, cylinder_status, from_category, to_category,
               quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
               recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
               notes, created_at`,
    [
      movementType,
      cylinderStatus,
      fromCategory,
      toCategory,
      qty,
      occurredIso,
      relatedEmployeeId ? Number(relatedEmployeeId) : null,
      relatedTripId || null,
      Number(recordedBy),
      auditRef || "",
      countId || null,
      entryKind || "normal",
      reversesEntryId ? Number(reversesEntryId) : null,
      correctionRequestId ? Number(correctionRequestId) : null,
      notes || "",
      idempotencyKey || null
    ]
  );

  return insertRes.rows[0];
}

module.exports = {
  CATEGORIES,
  CATEGORY_LABELS,
  MOVEMENT_RULES,
  parsePositiveInt,
  parseNonNegativeInt,
  acquireAdvisoryLock,
  loadUserMap,
  formatLedgerRow,
  computeBalances,
  computeTodaySummary,
  computeStockRollover,
  computeStockOverview,
  computeAgentBreakdown,
  insertConfirmedLedgerEntryInTx,
  listLedgerEntries,
  recordLedgerMovement,
  listPhysicalCounts,
  recordPhysicalCount
};
