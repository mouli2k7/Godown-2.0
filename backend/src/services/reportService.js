const { getIstDateString, formatDateOnly } = require("../utils/dateIst");
const { CATEGORIES, computeBalances } = require("./stockService");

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
