const { getIstDateString, formatDateOnly, getIstDayUtcBounds } = require("../utils/dateIst");
const { CATEGORIES, computeBalances, computeAgentBreakdown } = require("./stockService");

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

function finalizeBalances(b) {
  b.totalTracked =
    b.full + b.empty + b.damaged + b.missing_disputed + b.at_filling_plant + b.with_agents;
  return b;
}

function applyEntryDelta(b, row) {
  const q = Number(row.quantity || 0);
  if (row.from_category && Object.prototype.hasOwnProperty.call(b, row.from_category)) {
    b[row.from_category] -= q;
  }
  if (row.to_category && Object.prototype.hasOwnProperty.call(b, row.to_category)) {
    b[row.to_category] += q;
  }
}

function buildEffectiveDateResolver(ledgerRows) {
  const entryDateById = new Map();
  for (const r of ledgerRows) {
    entryDateById.set(Number(r.id), getIstDateString(r.occurred_at));
  }
  return function getEffectiveIstDate(row) {
    if (row.reverses_entry_id && entryDateById.has(Number(row.reverses_entry_id))) {
      return entryDateById.get(Number(row.reverses_entry_id));
    }
    return getIstDateString(row.occurred_at);
  };
}

function formatPhysicalCountSummary(row, userMap, closingAsOfD) {
  if (!row) return null;
  const counter = row.counted_by ? userMap.get(Number(row.counted_by)) : null;
  const countCode = row.count_code || `CNT-${String(Number(row.id)).padStart(4, "0")}`;
  const correctedAfterClose = Boolean(row.corrected_after_close);

  const summary = {
    id: Number(row.id),
    countCode,
    countType: row.count_type,
    countDate: formatDateOnly(row.count_date),
    countedAt: row.counted_at,
    countedByName: counter ? counter.name : "Staff",
    systemFull: Number(row.system_full),
    systemEmpty: Number(row.system_empty),
    systemDamaged: Number(row.system_damaged),
    physicalFull: Number(row.physical_full),
    physicalEmpty: Number(row.physical_empty),
    physicalDamaged: Number(row.physical_damaged),
    discrepancyFull: Number(row.discrepancy_full),
    discrepancyEmpty: Number(row.discrepancy_empty),
    discrepancyDamaged: Number(row.discrepancy_damaged),
    status: row.status,
    correctedAfterClose,
    lastCorrectedAfterCloseAt: row.last_corrected_after_close_at || null,
    notes: row.notes || ""
  };

  if (correctedAfterClose && closingAsOfD) {
    summary.recomputedSystemFull = closingAsOfD.full;
    summary.recomputedSystemEmpty = closingAsOfD.empty;
    summary.recomputedSystemDamaged = closingAsOfD.damaged;
    summary.recomputedDiscrepancyFull = summary.physicalFull - closingAsOfD.full;
    summary.recomputedDiscrepancyEmpty = summary.physicalEmpty - closingAsOfD.empty;
    summary.recomputedDiscrepancyDamaged = summary.physicalDamaged - closingAsOfD.damaged;
  }

  return summary;
}

async function getDailyReport(pool, dateParam) {
  const todayIst = getIstDateString();
  const targetDate = dateParam ? String(dateParam).trim() : todayIst;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return { status: 400, error: "Report date must be formatted as YYYY-MM-DD." };
  }

  const { startIso, endIso } = getIstDayUtcBounds(targetDate);

  try {
    const [ledgerAggRes, tripsRes, countsRes, usersAttRes] = await Promise.all([
      pool.query(
        `WITH eff AS (
           SELECT e.movement_type, e.from_category, e.to_category, e.quantity, e.entry_kind,
                  COALESCE(orig.occurred_at, e.occurred_at) AS eff_ts
           FROM stock_ledger_entries e
           LEFT JOIN stock_ledger_entries orig
             ON orig.id = e.reverses_entry_id AND orig.confirmation_status = 'confirmed'
           WHERE e.confirmation_status = 'confirmed'
         )
         SELECT
           COALESCE(SUM(CASE WHEN to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='full' THEN quantity ELSE 0 END), 0)::int AS live_full,
           COALESCE(SUM(CASE WHEN to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='empty' THEN quantity ELSE 0 END), 0)::int AS live_empty,
           COALESCE(SUM(CASE WHEN to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS live_damaged,
           COALESCE(SUM(CASE WHEN to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS live_missing_disputed,
           COALESCE(SUM(CASE WHEN to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS live_at_filling_plant,
           COALESCE(SUM(CASE WHEN to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS live_with_agents,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS asof_full,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS asof_empty,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS asof_damaged,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS asof_missing_disputed,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS asof_at_filling_plant,
           COALESCE(SUM(CASE WHEN eff_ts < $2::timestamptz AND to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts < $2::timestamptz AND from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS asof_with_agents,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS open_full,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS open_empty,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS open_damaged,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS open_missing_disputed,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS open_at_filling_plant,
           COALESCE(SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN (eff_ts < $1::timestamptz OR (eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock')) AND from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS open_with_agents,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock' AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock' AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS open_added_full,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock' AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='opening_stock' AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS open_added_empty,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type <> 'opening_stock' AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type <> 'opening_stock' AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS day_full_delta,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type <> 'opening_stock' AND to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type <> 'opening_stock' AND from_category='empty' THEN quantity ELSE 0 END), 0)::int AS day_empty_delta,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return') AND to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type IN ('plant_full_receipt','plant_refill_return') AND from_category='full' THEN quantity ELSE 0 END), 0)::int AS full_received_plant,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='dispatch_out' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS full_dispatched,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='return_full_undelivered' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS full_ret_undeliv,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='return_empty' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS empties_returned,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='plant_empty_out' AND from_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='plant_empty_out' AND to_category='empty' THEN quantity ELSE 0 END), 0)::int AS empties_sent_refill,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='plant_empty_out' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS total_sent_plant,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='damaged_marked' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS damaged_marked,
           COALESCE(SUM(CASE WHEN eff_ts >= $1::timestamptz AND eff_ts < $2::timestamptz AND movement_type='missing_disputed' THEN (CASE WHEN entry_kind='reversal' THEN -quantity ELSE quantity END) ELSE 0 END), 0)::int AS missing_marked
         FROM eff`,
        [startIso, endIso]
      ),
      pool.query(
        `SELECT id, trip_code, delivery_agent_id, dispatch_at, return_at,
                full_dispatched, status, created_at
         FROM trips
         WHERE (status IN ('pending', 'open') AND COALESCE(dispatch_at, created_at) < $2::timestamptz)
            OR (status IN ('returned', 'returned_with_exception') AND return_at >= $1::timestamptz AND return_at < $2::timestamptz)
         ORDER BY id DESC`,
        [startIso, endIso]
      ),
      pool.query(
        `SELECT id, count_code, count_type, count_date, counted_at, counted_by,
                system_full, system_empty, system_damaged,
                physical_full, physical_empty, physical_damaged,
                discrepancy_full, discrepancy_empty, discrepancy_damaged,
                status, notes, corrected_after_close, last_corrected_after_close_at
         FROM physical_stock_counts
         WHERE count_date = $1::date OR status = 'discrepancy_flagged'
         ORDER BY count_date DESC, counted_at DESC, id DESC`,
        [targetDate]
      ),
      pool.query(
        `SELECT u.id, u.employee_code, u.name, u.role, u.active,
                (
                  u.role = 'delivery' AND EXISTS(
                    SELECT 1 FROM attendance_records ar
                    WHERE ar.user_id = u.id
                      AND ar.attendance_date = $1::date
                      AND ar.approval_status = 'approved'
                      AND ar.status IN ('present', 'incomplete')
                  )
                ) AS attended_delivery_day
         FROM users u
         ORDER BY u.id ASC`,
        [targetDate]
      )
    ]);

    const agg = ledgerAggRes.rows[0];
    if (
      agg &&
      Object.prototype.hasOwnProperty.call(agg, "live_full") &&
      (usersAttRes.rows.length === 0 || Object.prototype.hasOwnProperty.call(usersAttRes.rows[0], "attended_delivery_day"))
    ) {
      const userMap = new Map();
      let deliveryAgentsAttended = 0;
      for (const u of usersAttRes.rows) {
        userMap.set(Number(u.id), u);
        if (u.attended_delivery_day) deliveryAgentsAttended += 1;
      }

      const opening = finalizeBalances({
        full: Number(agg.open_full || 0),
        empty: Number(agg.open_empty || 0),
        damaged: Number(agg.open_damaged || 0),
        missing_disputed: Number(agg.open_missing_disputed || 0),
        at_filling_plant: Number(agg.open_at_filling_plant || 0),
        with_agents: Number(agg.open_with_agents || 0),
        totalTracked: 0
      });
      const ledgerClosingAsOfDate = finalizeBalances({
        full: Number(agg.asof_full || 0),
        empty: Number(agg.asof_empty || 0),
        damaged: Number(agg.asof_damaged || 0),
        missing_disputed: Number(agg.asof_missing_disputed || 0),
        at_filling_plant: Number(agg.asof_at_filling_plant || 0),
        with_agents: Number(agg.asof_with_agents || 0),
        totalTracked: 0
      });
      const currentLedgerBalances = finalizeBalances({
        full: Number(agg.live_full || 0),
        empty: Number(agg.live_empty || 0),
        damaged: Number(agg.live_damaged || 0),
        missing_disputed: Number(agg.live_missing_disputed || 0),
        at_filling_plant: Number(agg.live_at_filling_plant || 0),
        with_agents: Number(agg.live_with_agents || 0),
        totalTracked: 0
      });

      const openingStockAddedOnDayFull = Number(agg.open_added_full || 0);
      const openingStockAddedOnDayEmpty = Number(agg.open_added_empty || 0);
      const fullReceivedFromPlant = Number(agg.full_received_plant || 0);
      const fullDispatched = Number(agg.full_dispatched || 0);
      const fullReturnedUndelivered = Number(agg.full_ret_undeliv || 0);
      const emptiesReturned = Number(agg.empties_returned || 0);
      const emptiesSentForRefilling = Number(agg.empties_sent_refill || 0);
      const totalSentToPlant = Number(agg.total_sent_plant || 0);
      const damagedMarkedOnDay = Number(agg.damaged_marked || 0);
      const missingMarkedOnDay = Number(agg.missing_marked || 0);
      const dayFullDelta = Number(agg.day_full_delta || 0);
      const dayEmptyDelta = Number(agg.day_empty_delta || 0);

      const netTaken = fullDispatched - fullReturnedUndelivered;
      const delivered = fullDispatched - fullReturnedUndelivered;
      const otherFullNet =
        dayFullDelta - (fullReceivedFromPlant - fullDispatched + fullReturnedUndelivered);
      const otherEmptyNet = dayEmptyDelta - (emptiesReturned - emptiesSentForRefilling);

      const closingFromFormula = finalizeBalances({
        full:
          opening.full +
          fullReceivedFromPlant -
          fullDispatched +
          fullReturnedUndelivered +
          otherFullNet,
        empty: opening.empty + emptiesReturned - emptiesSentForRefilling + otherEmptyNet,
        damaged: ledgerClosingAsOfDate.damaged,
        missing_disputed: ledgerClosingAsOfDate.missing_disputed,
        at_filling_plant: ledgerClosingAsOfDate.at_filling_plant,
        with_agents: ledgerClosingAsOfDate.with_agents,
        totalTracked: 0
      });

      const isToday = targetDate === todayIst;
      const comparisonTarget = isToday ? currentLedgerBalances : ledgerClosingAsOfDate;
      const diffFull = closingFromFormula.full - comparisonTarget.full;
      const diffEmpty = closingFromFormula.empty - comparisonTarget.empty;
      const diffAsOfDateFull = closingFromFormula.full - ledgerClosingAsOfDate.full;
      const diffAsOfDateEmpty = closingFromFormula.empty - ledgerClosingAsOfDate.empty;
      const matchesLedger =
        diffAsOfDateFull === 0 &&
        diffAsOfDateEmpty === 0 &&
        (!isToday || (diffFull === 0 && diffEmpty === 0));

      let tripsCompleted = 0;
      let tripsCompletedWithException = 0;
      const pendingTrips = [];
      for (const t of tripsRes.rows) {
        if (t.status === "returned" || t.status === "returned_with_exception") {
          tripsCompleted += 1;
          if (t.status === "returned_with_exception") tripsCompletedWithException += 1;
        } else if (t.status === "pending" || t.status === "open") {
          const tripCode = t.trip_code || `T-${String(Number(t.id)).padStart(4, "0")}`;
          const agent = t.delivery_agent_id ? userMap.get(Number(t.delivery_agent_id)) : null;
          pendingTrips.push({
            id: Number(t.id),
            tripCode,
            deliveryAgentName: agent ? agent.name : "Agent",
            deliveryAgentCode: agent ? agent.employee_code : "",
            fullDispatched: Number(t.full_dispatched),
            status: t.status,
            dispatchAt: t.dispatch_at || null
          });
        }
      }

      const dayCounts = countsRes.rows.filter((c) => formatDateOnly(c.count_date) === targetDate);
      const openingCountRow = dayCounts.find((c) => c.count_type === "opening") || null;
      const closingCountRow = dayCounts.find((c) => c.count_type === "closing") || null;
      const openingCount = formatPhysicalCountSummary(openingCountRow, userMap, opening);
      const closingCount = formatPhysicalCountSummary(closingCountRow, userMap, ledgerClosingAsOfDate);
      const unresolvedDiscrepancies = countsRes.rows
        .filter((c) => c.status === "discrepancy_flagged")
        .map((c) => formatPhysicalCountSummary(c, userMap, ledgerClosingAsOfDate));
      const correctedAfterClose = Boolean(
        (closingCount && closingCount.correctedAfterClose) ||
          (openingCount && openingCount.correctedAfterClose)
      );

      return {
        status: 200,
        date: targetDate,
        timezone: "Asia/Kolkata",
        isToday,
        stock: {
          opening: {
            full: opening.full,
            empty: opening.empty,
            damaged: opening.damaged,
            missing_disputed: opening.missing_disputed,
            at_filling_plant: opening.at_filling_plant,
            with_agents: opening.with_agents,
            includesGoLiveOpeningOnDay:
              openingStockAddedOnDayFull > 0 || openingStockAddedOnDayEmpty > 0,
            goLiveOpeningFullOnDay: openingStockAddedOnDayFull,
            goLiveOpeningEmptyOnDay: openingStockAddedOnDayEmpty
          },
          closing: closingFromFormula,
          ledgerAsOfDate: ledgerClosingAsOfDate,
          liveLedgerBalances: currentLedgerBalances
        },
        physicalCounts: {
          opening: openingCount,
          closing: closingCount,
          correctedAfterClose
        },
        operations: {
          deliveryAgentsAttended,
          tripsCompleted,
          tripsCompletedWithException,
          pendingTripsCount: pendingTrips.length,
          pendingTrips,
          fullReceivedFromPlant,
          fullDispatched,
          fullReturnedUndelivered,
          netTaken,
          delivered,
          emptiesReturned,
          emptiesSentForRefilling,
          totalSentToPlant,
          damagedMarkedOnDay,
          missingMarkedOnDay,
          otherFullNet,
          otherEmptyNet,
          unresolvedDiscrepanciesCount: unresolvedDiscrepancies.length,
          unresolvedDiscrepancies
        },
        reconciliation: {
          matchesLedger,
          dashboardClosingFull: closingFromFormula.full,
          dashboardClosingEmpty: closingFromFormula.empty,
          ledgerFull: comparisonTarget.full,
          ledgerEmpty: comparisonTarget.empty,
          differenceFull: isToday ? diffFull : diffAsOfDateFull,
          differenceEmpty: isToday ? diffEmpty : diffAsOfDateEmpty,
          warning: matchesLedger
            ? null
            : "Warning: Dashboard closing totals differ from the stock ledger balance. Check recent ledger entries and corrections."
        }
      };
    }
  } catch (err) {
    if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
      throw err;
    }
  }

  const [ledgerRes, tripsRes, countsRes, attendanceRes, usersRes, currentLedgerBalances] =
    await Promise.all([
      pool.query(
        `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                entry_kind, reverses_entry_id
         FROM stock_ledger_entries
         WHERE confirmation_status = 'confirmed'
         ORDER BY occurred_at ASC, id ASC`
      ),
      pool.query(
        `SELECT id, trip_code, delivery_agent_id, dispatch_at, return_at,
                full_dispatched, full_returned_undelivered, empty_returned, delivered_count,
                trip_duration_minutes, status, is_corrected, created_at
         FROM trips
         ORDER BY id DESC`
      ),
      pool.query(
        `SELECT id, count_code, count_type, count_date, counted_at, counted_by,
                system_full, system_empty, system_damaged,
                physical_full, physical_empty, physical_damaged,
                discrepancy_full, discrepancy_empty, discrepancy_damaged,
                status, notes, corrected_after_close, last_corrected_after_close_at
         FROM physical_stock_counts
         ORDER BY count_date DESC, counted_at DESC, id DESC`
      ),
      pool.query(
        `SELECT ar.id, ar.user_id, ar.attendance_date, ar.check_in_at, ar.check_out_at,
                ar.duration_minutes, ar.approval_status, ar.status, u.role AS employee_role
         FROM attendance_records ar
         JOIN users u ON u.id = ar.user_id`
      ),
      pool.query("SELECT id, employee_code, name, role, active FROM users ORDER BY id ASC"),
      computeBalances(pool)
    ]);

  const userMap = new Map();
  for (const u of usersRes.rows) {
    userMap.set(Number(u.id), u);
  }

  const getEffectiveDate = buildEffectiveDateResolver(ledgerRes.rows);

  const opening = createEmptyBalances();
  const ledgerClosingAsOfDate = createEmptyBalances();

  let fullReceivedFromPlant = 0;
  let fullDispatched = 0;
  let fullReturnedUndelivered = 0;
  let emptiesReturned = 0;
  let emptiesSentForRefilling = 0;
  let totalSentToPlant = 0;
  let openingStockAddedOnDayFull = 0;
  let openingStockAddedOnDayEmpty = 0;
  let dayFullDelta = 0;
  let dayEmptyDelta = 0;
  let damagedMarkedOnDay = 0;
  let missingMarkedOnDay = 0;

  for (const row of ledgerRes.rows) {
    const effDate = getEffectiveDate(row);
    const q = Number(row.quantity || 0);
    const opSign = row.entry_kind === "reversal" ? -1 : 1;

    if (effDate <= targetDate) {
      applyEntryDelta(ledgerClosingAsOfDate, row);
    }

    if (effDate < targetDate || (effDate === targetDate && row.movement_type === "opening_stock")) {
      applyEntryDelta(opening, row);
      if (effDate === targetDate && row.movement_type === "opening_stock") {
        openingStockAddedOnDayFull +=
          (row.to_category === "full" ? q : 0) - (row.from_category === "full" ? q : 0);
        openingStockAddedOnDayEmpty +=
          (row.to_category === "empty" ? q : 0) - (row.from_category === "empty" ? q : 0);
      }
      continue;
    }

    if (effDate === targetDate) {
      const dFull = (row.to_category === "full" ? q : 0) - (row.from_category === "full" ? q : 0);
      const dEmpty = (row.to_category === "empty" ? q : 0) - (row.from_category === "empty" ? q : 0);
      dayFullDelta += dFull;
      dayEmptyDelta += dEmpty;

      if (row.movement_type === "plant_full_receipt" || row.movement_type === "plant_refill_return") {
        fullReceivedFromPlant += dFull;
      } else if (row.movement_type === "dispatch_out") {
        fullDispatched += opSign * q;
      } else if (row.movement_type === "return_full_undelivered") {
        fullReturnedUndelivered += opSign * q;
      } else if (row.movement_type === "return_empty") {
        emptiesReturned += opSign * q;
      } else if (row.movement_type === "plant_empty_out") {
        emptiesSentForRefilling +=
          (row.from_category === "empty" ? q : 0) - (row.to_category === "empty" ? q : 0);
        totalSentToPlant += opSign * q;
      } else if (row.movement_type === "damaged_marked") {
        damagedMarkedOnDay += opSign * q;
      } else if (row.movement_type === "missing_disputed") {
        missingMarkedOnDay += opSign * q;
      }
    }
  }

  finalizeBalances(opening);
  finalizeBalances(ledgerClosingAsOfDate);

  const netTaken = fullDispatched - fullReturnedUndelivered;
  const delivered = fullDispatched - fullReturnedUndelivered;
  const otherFullNet =
    dayFullDelta - (fullReceivedFromPlant - fullDispatched + fullReturnedUndelivered);
  const otherEmptyNet = dayEmptyDelta - (emptiesReturned - emptiesSentForRefilling);

  const closingFromFormula = {
    full:
      opening.full +
      fullReceivedFromPlant -
      fullDispatched +
      fullReturnedUndelivered +
      otherFullNet,
    empty: opening.empty + emptiesReturned - emptiesSentForRefilling + otherEmptyNet,
    damaged: ledgerClosingAsOfDate.damaged,
    missing_disputed: ledgerClosingAsOfDate.missing_disputed,
    at_filling_plant: ledgerClosingAsOfDate.at_filling_plant,
    with_agents: ledgerClosingAsOfDate.with_agents
  };
  finalizeBalances(closingFromFormula);

  const isToday = targetDate === todayIst;
  const comparisonTarget = isToday ? currentLedgerBalances : ledgerClosingAsOfDate;
  const diffFull = closingFromFormula.full - comparisonTarget.full;
  const diffEmpty = closingFromFormula.empty - comparisonTarget.empty;
  const diffAsOfDateFull = closingFromFormula.full - ledgerClosingAsOfDate.full;
  const diffAsOfDateEmpty = closingFromFormula.empty - ledgerClosingAsOfDate.empty;
  const matchesLedger =
    diffAsOfDateFull === 0 &&
    diffAsOfDateEmpty === 0 &&
    (!isToday || (diffFull === 0 && diffEmpty === 0));

  // Delivery agents who attended on targetDate (approved attendance only)
  const attendedDeliveryIds = new Set();
  for (const ar of attendanceRes.rows) {
    if (formatDateOnly(ar.attendance_date) !== targetDate) continue;
    const emp = userMap.get(Number(ar.user_id));
    const empRole = ar.employee_role || (emp && emp.role);
    if (empRole !== "delivery") continue;
    if (ar.approval_status === "approved" && (ar.status === "present" || ar.status === "incomplete")) {
      attendedDeliveryIds.add(Number(ar.user_id));
    }
  }

  // Completed & pending trips
  let tripsCompleted = 0;
  let tripsCompletedWithException = 0;
  const pendingTrips = [];
  for (const t of tripsRes.rows) {
    const tripCode = t.trip_code || `T-${String(Number(t.id)).padStart(4, "0")}`;
    const agent = t.delivery_agent_id ? userMap.get(Number(t.delivery_agent_id)) : null;

    if (t.status === "returned" || t.status === "returned_with_exception") {
      const retDate = t.return_at ? getIstDateString(t.return_at) : null;
      if (retDate === targetDate) {
        tripsCompleted += 1;
        if (t.status === "returned_with_exception") tripsCompletedWithException += 1;
      }
    } else if (t.status === "pending" || t.status === "open") {
      const refTs = t.dispatch_at || t.created_at;
      const refDate = refTs ? getIstDateString(refTs) : todayIst;
      if (refDate <= targetDate) {
        pendingTrips.push({
          id: Number(t.id),
          tripCode,
          deliveryAgentName: agent ? agent.name : "Agent",
          deliveryAgentCode: agent ? agent.employee_code : "",
          fullDispatched: Number(t.full_dispatched),
          status: t.status,
          dispatchAt: t.dispatch_at || null
        });
      }
    }
  }

  // Opening & closing physical counts on targetDate, plus unresolved discrepancies
  const dayCounts = countsRes.rows.filter((c) => formatDateOnly(c.count_date) === targetDate);
  const openingCountRow = dayCounts.find((c) => c.count_type === "opening") || null;
  const closingCountRow = dayCounts.find((c) => c.count_type === "closing") || null;

  const openingCount = formatPhysicalCountSummary(openingCountRow, userMap, opening);
  const closingCount = formatPhysicalCountSummary(closingCountRow, userMap, ledgerClosingAsOfDate);

  const unresolvedDiscrepancies = countsRes.rows
    .filter((c) => c.status === "discrepancy_flagged")
    .map((c) => formatPhysicalCountSummary(c, userMap, ledgerClosingAsOfDate));

  const correctedAfterClose = Boolean(
    (closingCount && closingCount.correctedAfterClose) ||
      (openingCount && openingCount.correctedAfterClose)
  );

  return {
    status: 200,
    date: targetDate,
    timezone: "Asia/Kolkata",
    isToday,
    stock: {
      opening: {
        full: opening.full,
        empty: opening.empty,
        damaged: opening.damaged,
        missing_disputed: opening.missing_disputed,
        at_filling_plant: opening.at_filling_plant,
        with_agents: opening.with_agents,
        includesGoLiveOpeningOnDay:
          openingStockAddedOnDayFull > 0 || openingStockAddedOnDayEmpty > 0,
        goLiveOpeningFullOnDay: openingStockAddedOnDayFull,
        goLiveOpeningEmptyOnDay: openingStockAddedOnDayEmpty
      },
      closing: closingFromFormula,
      ledgerAsOfDate: ledgerClosingAsOfDate,
      liveLedgerBalances: currentLedgerBalances
    },
    physicalCounts: {
      opening: openingCount,
      closing: closingCount,
      correctedAfterClose
    },
    operations: {
      deliveryAgentsAttended: attendedDeliveryIds.size,
      tripsCompleted,
      tripsCompletedWithException,
      pendingTripsCount: pendingTrips.length,
      pendingTrips,
      fullReceivedFromPlant,
      fullDispatched,
      fullReturnedUndelivered,
      netTaken,
      delivered,
      emptiesReturned,
      emptiesSentForRefilling,
      totalSentToPlant,
      damagedMarkedOnDay,
      missingMarkedOnDay,
      otherFullNet,
      otherEmptyNet,
      unresolvedDiscrepanciesCount: unresolvedDiscrepancies.length,
      unresolvedDiscrepancies
    },
    reconciliation: {
      matchesLedger,
      dashboardClosingFull: closingFromFormula.full,
      dashboardClosingEmpty: closingFromFormula.empty,
      ledgerFull: comparisonTarget.full,
      ledgerEmpty: comparisonTarget.empty,
      differenceFull: isToday ? diffFull : diffAsOfDateFull,
      differenceEmpty: isToday ? diffEmpty : diffAsOfDateEmpty,
      warning: matchesLedger
        ? null
        : "Warning: Dashboard closing totals differ from the stock ledger balance. Check recent ledger entries and corrections."
    }
  };
}

async function getAgentPerformance(pool, dateParam) {
  const targetDate = dateParam ? String(dateParam).trim() : getIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return { status: 400, error: "Date must be formatted as YYYY-MM-DD." };
  }

  const { startIso, endIso } = getIstDayUtcBounds(targetDate);

  try {
    const [agentTripAttRes, breakdown] = await Promise.all([
      pool.query(
        `SELECT u.id, u.employee_code, u.name, u.role, u.active,
                ar.approval_status, ar.status AS att_status, ar.check_in_at, ar.check_out_at, ar.duration_minutes,
                COALESCE(tr.trips_completed, 0)::int AS trips_completed,
                COALESCE(tr.open_trips_count, 0)::int AS open_trips_count,
                COALESCE(tr.total_trip_duration_minutes, 0)::int AS total_trip_duration_minutes
         FROM users u
         LEFT JOIN LATERAL (
           SELECT approval_status, status, check_in_at, check_out_at, duration_minutes
           FROM attendance_records
           WHERE user_id = u.id AND attendance_date = $1::date
           ORDER BY id DESC
           LIMIT 1
         ) ar ON TRUE
         LEFT JOIN (
           SELECT delivery_agent_id,
                  COUNT(*) FILTER (WHERE status IN ('returned','returned_with_exception') AND return_at >= $2::timestamptz AND return_at < $3::timestamptz)::int AS trips_completed,
                  COUNT(*) FILTER (WHERE status = 'open' AND dispatch_at >= $2::timestamptz AND dispatch_at < $3::timestamptz)::int AS open_trips_count,
                  COALESCE(SUM(COALESCE(trip_duration_minutes, 0)) FILTER (WHERE status IN ('returned','returned_with_exception') AND return_at >= $2::timestamptz AND return_at < $3::timestamptz), 0)::int AS total_trip_duration_minutes
           FROM trips
           WHERE (status IN ('returned','returned_with_exception') AND return_at >= $2::timestamptz AND return_at < $3::timestamptz)
              OR (status = 'open' AND dispatch_at >= $2::timestamptz AND dispatch_at < $3::timestamptz)
           GROUP BY delivery_agent_id
         ) tr ON tr.delivery_agent_id = u.id
         ORDER BY u.id ASC`,
        [targetDate, startIso, endIso]
      ),
      computeAgentBreakdown(pool, targetDate)
    ]);

    if (
      agentTripAttRes.rows.length === 0 ||
      Object.prototype.hasOwnProperty.call(agentTripAttRes.rows[0], "trips_completed")
    ) {
      const byAgentId = new Map();
      const userMap = new Map();
      for (const u of agentTripAttRes.rows) {
        const uid = Number(u.id);
        userMap.set(uid, u);
        const hasTrips = Number(u.trips_completed || 0) > 0 || Number(u.open_trips_count || 0) > 0;
        const isDeliveryActive = u.role === "delivery" && Boolean(u.active);
        const hasDeliveryAtt = u.role === "delivery" && u.approval_status && u.approval_status !== "rejected";
        if (isDeliveryActive || hasDeliveryAtt || hasTrips) {
          let attendanceStatus = "Absent";
          let checkInAt = null;
          let checkOutAt = null;
          let workingMinutes = null;
          if (u.role === "delivery") {
            if (u.approval_status === "pending") {
              attendanceStatus = "Manual pending";
            } else if (u.approval_status === "approved") {
              checkInAt = u.check_in_at || null;
              checkOutAt = u.check_out_at || null;
              workingMinutes =
                u.duration_minutes !== null && u.duration_minutes !== undefined
                  ? Number(u.duration_minutes)
                  : null;
              attendanceStatus = u.att_status === "present" ? "Present" : "Checked in";
            }
          }
          byAgentId.set(uid, {
            employeeId: uid,
            employeeCode: u.employee_code,
            employeeName: u.name,
            active: Boolean(u.active),
            attendanceStatus,
            checkInAt,
            checkOutAt,
            workingMinutes,
            tripsCompleted: Number(u.trips_completed || 0),
            openTripsCount: Number(u.open_trips_count || 0),
            dispatched: 0,
            returnedUndelivered: 0,
            netTaken: 0,
            delivered: 0,
            emptiesReturned: 0,
            totalTripDurationMinutes: Number(u.total_trip_duration_minutes || 0)
          });
        }
      }

      for (const a of (breakdown && breakdown.agents) || []) {
        const uid = Number(a.employeeId);
        let item = byAgentId.get(uid);
        if (!item) {
          const u = userMap.get(uid);
          if (!u) continue;
          item = {
            employeeId: uid,
            employeeCode: u.employee_code,
            employeeName: u.name,
            active: Boolean(u.active),
            attendanceStatus: "Absent",
            checkInAt: null,
            checkOutAt: null,
            workingMinutes: null,
            tripsCompleted: 0,
            openTripsCount: 0,
            dispatched: 0,
            returnedUndelivered: 0,
            netTaken: 0,
            delivered: 0,
            emptiesReturned: 0,
            totalTripDurationMinutes: 0
          };
          byAgentId.set(uid, item);
        }
        item.dispatched = Number(a.dispatched || 0);
        item.returnedUndelivered = Number(a.returnedUndelivered || 0);
        item.emptiesReturned = Number(a.emptiesReturned || 0);
      }

      const agents = Array.from(byAgentId.values())
        .map((item) => {
          item.netTaken = item.dispatched - item.returnedUndelivered;
          item.delivered = item.dispatched - item.returnedUndelivered;
          return item;
        })
        .sort((a, b) => a.employeeName.localeCompare(b.employeeName));

      const totals = agents.reduce(
        (acc, a) => {
          if (a.attendanceStatus === "Present" || a.attendanceStatus === "Checked in") {
            acc.attendedCount += 1;
          }
          acc.tripsCompleted += a.tripsCompleted;
          acc.openTripsCount += a.openTripsCount;
          acc.dispatched += a.dispatched;
          acc.returnedUndelivered += a.returnedUndelivered;
          acc.netTaken += a.netTaken;
          acc.delivered += a.delivered;
          acc.emptiesReturned += a.emptiesReturned;
          acc.totalTripDurationMinutes += a.totalTripDurationMinutes;
          return acc;
        },
        {
          attendedCount: 0,
          tripsCompleted: 0,
          openTripsCount: 0,
          dispatched: 0,
          returnedUndelivered: 0,
          netTaken: 0,
          delivered: 0,
          emptiesReturned: 0,
          totalTripDurationMinutes: 0
        }
      );

      return {
        status: 200,
        date: targetDate,
        timezone: "Asia/Kolkata",
        agents,
        totals
      };
    }
  } catch (err) {
    if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
      throw err;
    }
  }

  const [usersRes, attendanceRes, tripsRes, ledgerRes] = await Promise.all([
    pool.query("SELECT id, employee_code, name, role, active FROM users ORDER BY id ASC"),
    pool.query(
      `SELECT ar.id, ar.user_id, ar.attendance_date, ar.check_in_at, ar.check_out_at,
              ar.duration_minutes, ar.approval_status, ar.status
       FROM attendance_records ar`
    ),
    pool.query(
      `SELECT id, trip_code, delivery_agent_id, dispatch_at, return_at,
              full_dispatched, full_returned_undelivered, empty_returned, delivered_count,
              trip_duration_minutes, status, is_corrected
       FROM trips`
    ),
    pool.query(
      `SELECT id, movement_type, quantity, occurred_at, related_employee_id, entry_kind, reverses_entry_id
       FROM stock_ledger_entries
       WHERE confirmation_status = 'confirmed'`
    )
  ]);

  const getEffectiveDate = buildEffectiveDateResolver(ledgerRes.rows);

  const byAgentId = new Map();
  function ensureAgentRow(u) {
    const uid = Number(u.id);
    if (!byAgentId.has(uid)) {
      byAgentId.set(uid, {
        employeeId: uid,
        employeeCode: u.employee_code,
        employeeName: u.name,
        active: Boolean(u.active),
        attendanceStatus: "Absent",
        checkInAt: null,
        checkOutAt: null,
        workingMinutes: null,
        tripsCompleted: 0,
        openTripsCount: 0,
        dispatched: 0,
        returnedUndelivered: 0,
        netTaken: 0,
        delivered: 0,
        emptiesReturned: 0,
        totalTripDurationMinutes: 0
      });
    }
    return byAgentId.get(uid);
  }

  const userMap = new Map();
  for (const u of usersRes.rows) {
    userMap.set(Number(u.id), u);
    if (u.role === "delivery" && u.active) {
      ensureAgentRow(u);
    }
  }

  // Attendance on targetDate
  for (const ar of attendanceRes.rows) {
    if (formatDateOnly(ar.attendance_date) !== targetDate) continue;
    const u = userMap.get(Number(ar.user_id));
    if (!u || u.role !== "delivery") continue;
    const item = ensureAgentRow(u);

    if (ar.approval_status === "pending") {
      item.attendanceStatus = "Manual pending";
    } else if (ar.approval_status === "approved") {
      item.checkInAt = ar.check_in_at || null;
      item.checkOutAt = ar.check_out_at || null;
      item.workingMinutes =
        ar.duration_minutes !== null && ar.duration_minutes !== undefined
          ? Number(ar.duration_minutes)
          : null;
      item.attendanceStatus = ar.status === "present" ? "Present" : "Checked in";
    }
  }

  // Trips completed and duration on targetDate
  for (const t of tripsRes.rows) {
    const u = t.delivery_agent_id ? userMap.get(Number(t.delivery_agent_id)) : null;
    if (!u) continue;
    if (t.status === "returned" || t.status === "returned_with_exception") {
      const retDate = t.return_at ? getIstDateString(t.return_at) : null;
      if (retDate === targetDate) {
        const item = ensureAgentRow(u);
        item.tripsCompleted += 1;
        item.totalTripDurationMinutes += Number(t.trip_duration_minutes || 0);
      }
    } else if (t.status === "open") {
      const dispDate = t.dispatch_at ? getIstDateString(t.dispatch_at) : null;
      if (dispDate === targetDate) {
        const item = ensureAgentRow(u);
        item.openTripsCount += 1;
      }
    }
  }

  // Cylinder counts from recorded ledger entries (net of reversals)
  for (const e of ledgerRes.rows) {
    if (!e.related_employee_id) continue;
    if (!["dispatch_out", "return_full_undelivered", "return_empty"].includes(e.movement_type)) {
      continue;
    }
    const effDate = getEffectiveDate(e);
    if (effDate !== targetDate) continue;

    const u = userMap.get(Number(e.related_employee_id));
    if (!u) continue;
    const item = ensureAgentRow(u);
    const q = Number(e.quantity || 0);
    const sign = e.entry_kind === "reversal" ? -1 : 1;

    if (e.movement_type === "dispatch_out") item.dispatched += sign * q;
    else if (e.movement_type === "return_full_undelivered") item.returnedUndelivered += sign * q;
    else if (e.movement_type === "return_empty") item.emptiesReturned += sign * q;
  }

  const agents = Array.from(byAgentId.values())
    .map((item) => {
      item.netTaken = item.dispatched - item.returnedUndelivered;
      item.delivered = item.dispatched - item.returnedUndelivered;
      return item;
    })
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName));

  const totals = agents.reduce(
    (acc, a) => {
      if (a.attendanceStatus === "Present" || a.attendanceStatus === "Checked in") {
        acc.attendedCount += 1;
      }
      acc.tripsCompleted += a.tripsCompleted;
      acc.openTripsCount += a.openTripsCount;
      acc.dispatched += a.dispatched;
      acc.returnedUndelivered += a.returnedUndelivered;
      acc.netTaken += a.netTaken;
      acc.delivered += a.delivered;
      acc.emptiesReturned += a.emptiesReturned;
      acc.totalTripDurationMinutes += a.totalTripDurationMinutes;
      return acc;
    },
    {
      attendedCount: 0,
      tripsCompleted: 0,
      openTripsCount: 0,
      dispatched: 0,
      returnedUndelivered: 0,
      netTaken: 0,
      delivered: 0,
      emptiesReturned: 0,
      totalTripDurationMinutes: 0
    }
  );

  return {
    status: 200,
    date: targetDate,
    timezone: "Asia/Kolkata",
    agents,
    totals
  };
}

module.exports = {
  getDailyReport,
  getAgentPerformance
};
