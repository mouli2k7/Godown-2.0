const { insertAuditLog } = require("./auditService");
const { getIstDateString, getIstDayUtcBounds } = require("../utils/dateIst");
const { parsePagination } = require("../utils/pagination");

const TRIP_COLUMNS = `
  id, trip_code, delivery_agent_id, dispatch_at, full_dispatched,
  dispatch_recorded_by, dispatch_confirmation_status, dispatch_verification_method,
  dispatch_manual_reason, dispatch_confirmed_by, dispatch_confirmed_at, dispatch_ledger_entry_id,
  return_at, empty_returned, full_returned_undelivered, delivered_count, trip_duration_minutes,
  return_recorded_by, return_confirmation_status, return_verification_method, return_manual_reason,
  return_confirmed_by, return_confirmed_at, return_exception_note, undelivered_reason,
  return_full_ledger_entry_id, return_empty_ledger_entry_id,
  is_corrected, correction_count, last_corrected_at, status, created_at
`;
const {
  parsePositiveInt,
  parseNonNegativeInt,
  acquireAdvisoryLock,
  loadUserMap,
  formatLedgerRow,
  computeBalances,
  insertConfirmedLedgerEntryInTx
} = require("./stockService");

function formatTripRow(row, userMap) {
  const agent = row.delivery_agent_id ? userMap.get(Number(row.delivery_agent_id)) : null;
  const dispatchRecorder = row.dispatch_recorded_by ? userMap.get(Number(row.dispatch_recorded_by)) : null;
  const dispatchConfirmer = row.dispatch_confirmed_by ? userMap.get(Number(row.dispatch_confirmed_by)) : null;
  const returnRecorder = row.return_recorded_by ? userMap.get(Number(row.return_recorded_by)) : null;
  const returnConfirmer = row.return_confirmed_by ? userMap.get(Number(row.return_confirmed_by)) : null;

  const numericId = Number(row.id);
  const tripCode = row.trip_code || `T-${String(numericId).padStart(4, "0")}`;
  const fullDispatched = Number(row.full_dispatched);
  const fullReturnedUndelivered =
    row.full_returned_undelivered !== null && row.full_returned_undelivered !== undefined
      ? Number(row.full_returned_undelivered)
      : null;
  const emptyReturned =
    row.empty_returned !== null && row.empty_returned !== undefined
      ? Number(row.empty_returned)
      : null;
  const deliveredCount =
    row.delivered_count !== null && row.delivered_count !== undefined
      ? Number(row.delivered_count)
      : fullReturnedUndelivered !== null
        ? fullDispatched - fullReturnedUndelivered
        : null;

  return {
    id: numericId,
    tripCode,
    deliveryAgentId: Number(row.delivery_agent_id),
    deliveryAgentCode: agent ? agent.employee_code : `EMP-${row.delivery_agent_id}`,
    deliveryAgentName: agent ? agent.name : "Delivery Agent",
    dispatchAt: row.dispatch_at || null,
    dispatchDateIst: getIstDateString(row.dispatch_at || row.created_at),
    fullDispatched,
    dispatchRecordedById: Number(row.dispatch_recorded_by),
    dispatchRecordedByName: dispatchRecorder ? dispatchRecorder.name : "Staff",
    dispatchConfirmationStatus: row.dispatch_confirmation_status,
    dispatchVerificationMethod: row.dispatch_verification_method || null,
    dispatchManualReason: row.dispatch_manual_reason || "",
    dispatchConfirmedByName: dispatchConfirmer ? dispatchConfirmer.name : null,
    dispatchConfirmedAt: row.dispatch_confirmed_at || null,
    dispatchLedgerEntryId: row.dispatch_ledger_entry_id ? Number(row.dispatch_ledger_entry_id) : null,
    returnAt: row.return_at || null,
    emptyReturned,
    fullReturnedUndelivered,
    deliveredCount,
    tripDurationMinutes:
      row.trip_duration_minutes !== null && row.trip_duration_minutes !== undefined
        ? Number(row.trip_duration_minutes)
        : null,
    returnRecordedById: row.return_recorded_by ? Number(row.return_recorded_by) : null,
    returnRecordedByName: returnRecorder ? returnRecorder.name : null,
    returnConfirmationStatus: row.return_confirmation_status || null,
    returnVerificationMethod: row.return_verification_method || null,
    returnManualReason: row.return_manual_reason || "",
    returnConfirmedByName: returnConfirmer ? returnConfirmer.name : null,
    returnConfirmedAt: row.return_confirmed_at || null,
    returnExceptionNote: row.return_exception_note || "",
    undeliveredReason: row.undelivered_reason || "",
    returnFullLedgerEntryId: row.return_full_ledger_entry_id ? Number(row.return_full_ledger_entry_id) : null,
    returnEmptyLedgerEntryId: row.return_empty_ledger_entry_id ? Number(row.return_empty_ledger_entry_id) : null,
    isCorrected: Boolean(row.is_corrected),
    correctionCount: Number(row.correction_count || 0),
    lastCorrectedAt: row.last_corrected_at || null,
    status: row.status,
    createdAt: row.created_at
  };
}

async function resolveTripByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT * FROM trips WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query("SELECT * FROM trips WHERE LOWER(trip_code) = LOWER($1) LIMIT 1", [raw]);
  return res.rows[0] || null;
}

async function resolveDeliveryAgent(client, identifier) {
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

async function verifyTripFingerprintOrAdminManual(client, scannerAdapter, trip, payload, actor) {
  if (payload.manualConfirm === true) {
    if (actor.role !== "admin") {
      return {
        errorStatus: 403,
        error: "Only the administrator can manually confirm a dispatch or return without a fingerprint scan."
      };
    }
    const reason = String(payload.manualReason || "").trim();
    if (reason.length < 3) {
      return {
        errorStatus: 400,
        error: "Enter a written reason (at least 3 characters) for manual admin confirmation."
      };
    }
    return {
      ok: true,
      method: "admin_manual",
      isSimulated: false,
      manualReason: reason,
      confirmedBy: Number(actor.id)
    };
  }

  const scannerStatus = scannerAdapter.getStatus();
  if (!scannerStatus.available) {
    return {
      errorStatus: scannerStatus.mode === "device" ? 501 : 503,
      error:
        scannerStatus.mode === "device"
          ? "Not confirmed. Real fingerprint scanner device mode is not implemented yet. Nothing was saved."
          : "Not confirmed. Fingerprint scanner not available. Nothing was saved."
    };
  }

  const scannedEmployeeId = String(payload.scannedEmployeeId || payload.employeeId || "").trim();
  const fingerPosition = payload.fingerPosition ? String(payload.fingerPosition).trim().toLowerCase() : "";
  const outcome = payload.outcome ? String(payload.outcome).trim().toLowerCase() : "success";

  if (!scannedEmployeeId && outcome === "success") {
    return {
      errorStatus: 400,
      error: "Not confirmed. Scan the delivery agent's fingerprint to confirm. Nothing was saved."
    };
  }

  const activeRes = await client.query(
    `SELECT id, employee_code, name, role, active
     FROM users
     WHERE active = TRUE`
  );

  const idRes = scannerAdapter.identify(activeRes.rows, {
    employeeId: scannedEmployeeId,
    fingerPosition,
    outcome
  });

  if (!idRes.ok) {
    const baseMsg = idRes.error || "Fingerprint scan failed.";
    const formatted = baseMsg.startsWith("Not confirmed.")
      ? baseMsg
      : `Not confirmed. ${baseMsg} Nothing was saved.`;
    return {
      errorStatus: idRes.httpStatus || 400,
      error: formatted
    };
  }

  const matchedEmp = idRes.employee;
  const fingerRes = await client.query(
    "SELECT finger_position FROM fingerprint_templates WHERE user_id = $1",
    [Number(matchedEmp.id)]
  );
  const enrolled = fingerRes.rows.map((r) => r.finger_position);
  if (enrolled.length === 0) {
    return {
      errorStatus: 400,
      error: `Not confirmed. ${matchedEmp.name} has no enrolled fingerprints. Nothing was saved.`
    };
  }
  if (fingerPosition && !enrolled.includes(fingerPosition)) {
    return {
      errorStatus: 400,
      error: `Not confirmed. Selected finger (${fingerPosition}) is not enrolled for ${matchedEmp.name}. Nothing was saved.`
    };
  }

  if (Number(matchedEmp.id) !== Number(trip.delivery_agent_id)) {
    return {
      errorStatus: 400,
      error: "Not confirmed. Fingerprint does not match this agent. Nothing was saved."
    };
  }

  return {
    ok: true,
    method: idRes.isSimulated ? "simulated_fingerprint" : "fingerprint",
    isSimulated: Boolean(idRes.isSimulated),
    fingerPosition: idRes.fingerPosition || enrolled[0],
    manualReason: "",
    confirmedBy: Number(matchedEmp.id)
  };
}

async function listDeliveryAgentsForDispatch(pool) {
  const [usersRes, fingersRes, activeTripsRes] = await Promise.all([
    pool.query(
      `SELECT id, employee_code, name, role, active
       FROM users
       WHERE role = 'delivery' AND active = TRUE
       ORDER BY name ASC, id ASC`
    ),
    pool.query("SELECT user_id, finger_position FROM fingerprint_templates"),
    pool.query("SELECT id, trip_code, delivery_agent_id, status, full_dispatched FROM trips WHERE status IN ('pending', 'open')")
  ]);

  const fingerMap = new Map();
  for (const row of fingersRes.rows) {
    const uid = Number(row.user_id);
    if (!fingerMap.has(uid)) fingerMap.set(uid, []);
    fingerMap.get(uid).push(row.finger_position);
  }

  const activeTripMap = new Map();
  for (const t of activeTripsRes.rows) {
    activeTripMap.set(Number(t.delivery_agent_id), {
      id: Number(t.id),
      tripCode: t.trip_code || `T-${String(Number(t.id)).padStart(4, "0")}`,
      status: t.status,
      fullDispatched: Number(t.full_dispatched)
    });
  }

  return usersRes.rows.map((u) => {
    const fingers = fingerMap.get(Number(u.id)) || [];
    return {
      id: Number(u.id),
      employeeCode: u.employee_code,
      name: u.name,
      enrolledFingers: fingers,
      hasEnrolledFingers: fingers.length > 0,
      activeTrip: activeTripMap.get(Number(u.id)) || null
    };
  });
}

async function listTrips(pool, actor, filters = {}) {
  if (actor.role === "delivery" && filters.agentId && filters.agentId !== "all") {
    const requested = String(filters.agentId).trim().toLowerCase();
    if (
      requested !== String(actor.id) &&
      requested !== String(actor.employeeCode || "").toLowerCase()
    ) {
      return { status: 403, error: "Delivery staff can view their own trips only." };
    }
  }

  const { limit, offset } = parsePagination(filters, { defaultLimit: 200, maxLimit: 500 });
  const { startIso: todayStartIso, endIso: todayEndIso } = getIstDayUtcBounds();
  const userMap = await loadUserMap(pool);

  const agents = Array.from(userMap.values())
    .filter((u) => u.role === "delivery")
    .map((u) => ({
      id: Number(u.id),
      employeeCode: u.employee_code,
      name: u.name,
      active: Boolean(u.active)
    }));

  try {
    const sumWhere = actor.role === "delivery" ? "WHERE delivery_agent_id = $3" : "";
    const sumParams =
      actor.role === "delivery"
        ? [todayStartIso, todayEndIso, Number(actor.id)]
        : [todayStartIso, todayEndIso];

    const where = [];
    const params = [];
    if (actor.role === "delivery") {
      params.push(Number(actor.id));
      where.push(`delivery_agent_id = $${params.length}`);
    } else if (filters.agentId && filters.agentId !== "all") {
      const target = String(filters.agentId).trim().toLowerCase();
      let matchedAgentId = null;
      for (const u of userMap.values()) {
        if (String(u.id) === target || String(u.employee_code || "").toLowerCase() === target) {
          matchedAgentId = Number(u.id);
          break;
        }
      }
      if (matchedAgentId === null) {
        where.push("1 = 0");
      } else {
        params.push(matchedAgentId);
        where.push(`delivery_agent_id = $${params.length}`);
      }
    }
    if (filters.status && filters.status !== "all") {
      params.push(String(filters.status).trim());
      where.push(`status = $${params.length}`);
    }
    if (filters.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.dateFrom).trim())) {
      params.push(getIstDayUtcBounds(String(filters.dateFrom).trim()).startIso);
      where.push(`COALESCE(dispatch_at, created_at) >= $${params.length}::timestamptz`);
    }
    if (filters.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.dateTo).trim())) {
      params.push(getIstDayUtcBounds(String(filters.dateTo).trim()).endIso);
      where.push(`COALESCE(dispatch_at, created_at) < $${params.length}::timestamptz`);
    }
    if (filters.search) {
      const q = String(filters.search).trim().toLowerCase();
      const matchedAgentIds = [];
      for (const u of userMap.values()) {
        if (
          (u.name && u.name.toLowerCase().includes(q)) ||
          (u.employee_code && u.employee_code.toLowerCase().includes(q))
        ) {
          matchedAgentIds.push(Number(u.id));
        }
      }
      const pIdx = params.length + 1;
      params.push(`%${q}%`);
      const orParts = [
        `LOWER(COALESCE(trip_code, '')) LIKE $${pIdx}`,
        `LOWER(COALESCE(return_exception_note, '')) LIKE $${pIdx}`,
        `LOWER(COALESCE(status, '')) LIKE $${pIdx}`
      ];
      if (matchedAgentIds.length > 0) {
        params.push(matchedAgentIds);
        orParts.push(`delivery_agent_id = ANY($${params.length}::int[])`);
      }
      where.push(`(${orParts.join(" OR ")})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    params.push(limit + 1);
    const limitParam = `$${params.length}`;
    params.push(offset);
    const offsetParam = `$${params.length}`;

    const [sumRes, tripsRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'open')::int AS open_count,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
           COUNT(*) FILTER (WHERE status IN ('returned', 'returned_with_exception') AND COALESCE(return_at, created_at) >= $1::timestamptz AND COALESCE(return_at, created_at) < $2::timestamptz)::int AS returned_today_count,
           COALESCE(SUM(COALESCE(delivered_count, CASE WHEN full_returned_undelivered IS NOT NULL THEN full_dispatched - full_returned_undelivered ELSE 0 END)) FILTER (WHERE status IN ('returned', 'returned_with_exception') AND COALESCE(return_at, created_at) >= $1::timestamptz AND COALESCE(return_at, created_at) < $2::timestamptz), 0)::int AS delivered_today_count,
           COUNT(*) FILTER (WHERE status = 'returned_with_exception')::int AS exceptions_count
         FROM trips
         ${sumWhere}`,
        sumParams
      ),
      pool.query(
        `SELECT ${TRIP_COLUMNS}
         FROM trips
         ${whereSql}
         ORDER BY COALESCE(dispatch_at, created_at) DESC, id DESC
         LIMIT ${limitParam} OFFSET ${offsetParam}`,
        params
      )
    ]);

    const s = sumRes.rows[0];
    if (s && Object.prototype.hasOwnProperty.call(s, "open_count")) {
      const hasMore = tripsRes.rows.length > limit;
      const rows = hasMore ? tripsRes.rows.slice(0, limit) : tripsRes.rows;
      return {
        status: 200,
        trips: rows.map((row) => formatTripRow(row, userMap)),
        summary: {
          openCount: Number(s.open_count || 0),
          pendingCount: Number(s.pending_count || 0),
          returnedTodayCount: Number(s.returned_today_count || 0),
          deliveredTodayCount: Number(s.delivered_today_count || 0),
          exceptionsCount: Number(s.exceptions_count || 0)
        },
        agents,
        limit,
        offset,
        hasMore
      };
    }
  } catch (err) {
    if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
      throw err;
    }
  }

  const tripsRes = await pool.query(
    "SELECT * FROM trips ORDER BY COALESCE(dispatch_at, created_at) DESC, id DESC"
  );

  let trips = tripsRes.rows.map((row) => formatTripRow(row, userMap));

  if (actor.role === "delivery") {
    trips = trips.filter((t) => Number(t.deliveryAgentId) === Number(actor.id));
  }

  const todayIst = getIstDateString();
  const summary = {
    openCount: trips.filter((t) => t.status === "open").length,
    pendingCount: trips.filter((t) => t.status === "pending").length,
    returnedTodayCount: trips.filter(
      (t) =>
        (t.status === "returned" || t.status === "returned_with_exception") &&
        getIstDateString(t.returnAt || t.createdAt) === todayIst
    ).length,
    deliveredTodayCount: trips.reduce((acc, t) => {
      if (
        (t.status === "returned" || t.status === "returned_with_exception") &&
        getIstDateString(t.returnAt || t.createdAt) === todayIst &&
        typeof t.deliveredCount === "number"
      ) {
        return acc + t.deliveredCount;
      }
      return acc;
    }, 0),
    exceptionsCount: trips.filter((t) => t.status === "returned_with_exception").length
  };

  if (filters.status && filters.status !== "all") {
    trips = trips.filter((t) => t.status === filters.status);
  }
  if (actor.role !== "delivery" && filters.agentId && filters.agentId !== "all") {
    const target = String(filters.agentId).trim().toLowerCase();
    trips = trips.filter(
      (t) =>
        String(t.deliveryAgentId) === target ||
        String(t.deliveryAgentCode || "").toLowerCase() === target
    );
  }
  if (filters.dateFrom) {
    trips = trips.filter((t) => t.dispatchDateIst >= filters.dateFrom);
  }
  if (filters.dateTo) {
    trips = trips.filter((t) => t.dispatchDateIst <= filters.dateTo);
  }
  if (filters.search) {
    const q = String(filters.search).trim().toLowerCase();
    trips = trips.filter((t) => {
      const hay = [
        t.tripCode,
        t.deliveryAgentName,
        t.deliveryAgentCode,
        t.returnExceptionNote,
        t.status
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  const hasMore = offset + limit < trips.length;
  return {
    status: 200,
    trips: trips.slice(offset, offset + limit),
    summary,
    agents,
    limit,
    offset,
    hasMore
  };
}

async function getTripDetail(pool, actor, idParam) {
  const [tripRow, userMap] = await Promise.all([
    resolveTripByParam(pool, idParam),
    loadUserMap(pool)
  ]);

  if (!tripRow) {
    return { status: 404, error: "Trip was not found." };
  }

  if (actor.role === "delivery" && Number(tripRow.delivery_agent_id) !== Number(actor.id)) {
    return { status: 403, error: "Delivery staff can view their own trips only." };
  }

  const trip = formatTripRow(tripRow, userMap);
  const ledgerIds = [
    tripRow.dispatch_ledger_entry_id,
    tripRow.return_full_ledger_entry_id,
    tripRow.return_empty_ledger_entry_id
  ]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v > 0);

  const fetchScopedLedger = async () => {
    try {
      const sql = ledgerIds.length
        ? `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                  quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                  recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                  notes, created_at
           FROM stock_ledger_entries
           WHERE related_trip_id = $1 OR id = ANY($2::int[])
           ORDER BY occurred_at ASC, id ASC`
        : `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                  quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                  recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                  notes, created_at
           FROM stock_ledger_entries
           WHERE related_trip_id = $1
           ORDER BY occurred_at ASC, id ASC`;
      const params = ledgerIds.length ? [trip.tripCode, ledgerIds] : [trip.tripCode];
      return await pool.query(sql, params);
    } catch (err) {
      if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
        throw err;
      }
      return pool.query(
        `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                notes, created_at
         FROM stock_ledger_entries
         ORDER BY occurred_at ASC, id ASC`
      );
    }
  };

  const [ledgerRes, revRes, pendingRes] = await Promise.all([
    fetchScopedLedger(),
    tripRow.is_corrected
      ? pool.query(
          `SELECT id, correction_request_id, field_name, old_value, new_value,
                  old_delivered_count, new_delivered_count, old_status, new_status,
                  reversing_transaction_id, replacement_transaction_id,
                  requested_by, approved_by, reason, review_comment, applied_at
           FROM trip_revisions
           WHERE trip_id = $1
           ORDER BY applied_at DESC, id DESC`,
          [Number(tripRow.id)]
        )
      : Promise.resolve({ rows: [] }),
    pool.query(
      `SELECT id, request_code, field_name, original_value, proposed_value, reason, requested_by, requested_at, status
       FROM correction_requests
       WHERE target_type = 'trip' AND target_id = $1 AND status = 'pending'
       LIMIT 1`,
      [Number(tripRow.id)]
    )
  ]);

  const linkedLedgerEntries = ledgerRes.rows
    .filter(
      (r) =>
        (r.related_trip_id && r.related_trip_id === trip.tripCode) ||
        ledgerIds.includes(Number(r.id))
    )
    .map((r) => formatLedgerRow(r, userMap));

  const revisions = revRes.rows.map((rev) => {
    const reqUser = rev.requested_by ? userMap.get(Number(rev.requested_by)) : null;
    const appUser = rev.approved_by ? userMap.get(Number(rev.approved_by)) : null;
    return {
      id: Number(rev.id),
      correctionRequestId: Number(rev.correction_request_id),
      fieldName: rev.field_name,
      oldValue: Number(rev.old_value),
      newValue: Number(rev.new_value),
      oldDeliveredCount: rev.old_delivered_count !== null && rev.old_delivered_count !== undefined ? Number(rev.old_delivered_count) : null,
      newDeliveredCount: rev.new_delivered_count !== null && rev.new_delivered_count !== undefined ? Number(rev.new_delivered_count) : null,
      oldStatus: rev.old_status,
      newStatus: rev.new_status,
      reversingTransactionId: rev.reversing_transaction_id || "",
      replacementTransactionId: rev.replacement_transaction_id || "",
      requestedByName: reqUser ? reqUser.name : "Staff",
      approvedByName: appUser ? appUser.name : "Admin",
      reason: rev.reason,
      reviewComment: rev.review_comment || "",
      appliedAt: rev.applied_at
    };
  });

  const pendingRow = pendingRes.rows[0] || null;
  const pendingCorrection = pendingRow
    ? {
        id: Number(pendingRow.id),
        requestCode: pendingRow.request_code || `COR-${String(Number(pendingRow.id)).padStart(4, "0")}`,
        fieldName: pendingRow.field_name,
        originalValue: Number(pendingRow.original_value),
        proposedValue: Number(pendingRow.proposed_value),
        reason: pendingRow.reason,
        requestedByName: pendingRow.requested_by && userMap.get(Number(pendingRow.requested_by))
          ? userMap.get(Number(pendingRow.requested_by)).name
          : "Staff",
        requestedAt: pendingRow.requested_at
      }
    : null;

  return { status: 200, trip, ledgerEntries: linkedLedgerEntries, revisions, pendingCorrection };
}

async function createPendingDispatch(pool, payload, actor) {
  if (!["admin", "godown_manager", "godown"].includes(actor.role)) {
    return { status: 403, error: "You do not have permission to create dispatches." };
  }

  const fullDispatched = parsePositiveInt(payload.fullDispatched);
  if (fullDispatched === null) {
    return { status: 400, error: "Full cylinders out must be a whole number greater than 0." };
  }

  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;
  if (idempotencyKey && idempotencyKey.length > 128) {
    return { status: 400, error: "Idempotency key is too long." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30401);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const existingRes = await client.query(
        "SELECT * FROM trips WHERE dispatch_idempotency_key = $1 LIMIT 1",
        [idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          trip: formatTripRow(existingRes.rows[0], userMap)
        };
      }
    }

    const agent = await resolveDeliveryAgent(client, payload.deliveryAgentId);
    if (!agent) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Select a valid delivery agent." };
    }
    if (!agent.active) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Selected delivery agent account is inactive." };
    }
    if (agent.role !== "delivery") {
      await client.query("ROLLBACK");
      return { status: 400, error: "Selected employee must have the Delivery staff role." };
    }

    const activeCheck = await client.query(
      "SELECT id, trip_code, status FROM trips WHERE delivery_agent_id = $1 AND status IN ('pending', 'open') LIMIT 1",
      [Number(agent.id)]
    );
    if (activeCheck.rows.length > 0) {
      const existingActive = activeCheck.rows[0];
      const existingCode = existingActive.trip_code || `T-${String(existingActive.id).padStart(4, "0")}`;
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `${agent.name} already has a ${existingActive.status} trip (${existingCode}). Complete or cancel it before starting another dispatch.`
      };
    }

    const balances = await computeBalances(client);
    if (balances.full < fullDispatched) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Only ${balances.full} full cylinder(s) are available in the godown; cannot dispatch ${fullDispatched}.`
      };
    }

    const insertRes = await client.query(
      `INSERT INTO trips (
         trip_code, delivery_agent_id, full_dispatched, dispatch_recorded_by,
         dispatch_confirmation_status, dispatch_idempotency_key, status
       )
       VALUES ('', $1, $2, $3, 'pending', $4, 'pending')
       RETURNING *`,
      [Number(agent.id), fullDispatched, Number(actor.id), idempotencyKey]
    );

    const trip = formatTripRow(insertRes.rows[0], userMap);
    await client.query("COMMIT");

    return {
      status: 201,
      duplicate: false,
      trip
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function confirmDispatch(pool, scannerAdapter, idParam, payload, actor) {
  if (!["admin", "godown_manager", "godown"].includes(actor.role)) {
    return { status: 403, error: "You do not have permission to confirm dispatches." };
  }

  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30301);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const dupRes = await client.query(
        "SELECT * FROM trips WHERE dispatch_idempotency_key = $1 AND status IN ('open', 'returned', 'returned_with_exception') LIMIT 1",
        [idempotencyKey]
      );
      if (dupRes.rows.length > 0) {
        const balances = await computeBalances(client);
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          trip: formatTripRow(dupRes.rows[0], userMap),
          balances
        };
      }
    }

    const tripRow = await resolveTripByParam(client, idParam);
    if (!tripRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Dispatch record was not found." };
    }

    if (idempotencyKey && tripRow.dispatch_idempotency_key === idempotencyKey && tripRow.status !== "pending") {
      const balances = await computeBalances(client);
      await client.query("COMMIT");
      return {
        status: 200,
        duplicate: true,
        trip: formatTripRow(tripRow, userMap),
        balances
      };
    }

    if (tripRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: `This dispatch is already ${tripRow.status} and cannot be confirmed again.` };
    }

    const ver = await verifyTripFingerprintOrAdminManual(client, scannerAdapter, tripRow, payload, actor);
    if (!ver.ok) {
      await client.query("ROLLBACK");
      return { status: ver.errorStatus || 400, error: ver.error };
    }

    const balances = await computeBalances(client);
    if (balances.full < Number(tripRow.full_dispatched)) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Not confirmed. Only ${balances.full} full cylinder(s) are available in the godown; cannot dispatch ${tripRow.full_dispatched}. Nothing was saved.`
      };
    }

    const now = new Date();
    const agent = userMap.get(Number(tripRow.delivery_agent_id));
    const tripCode = tripRow.trip_code || `T-${String(tripRow.id).padStart(4, "0")}`;
    const verSummary =
      ver.method === "admin_manual"
        ? `Confirmed manually by admin (${ver.manualReason})`
        : ver.method === "simulated_fingerprint"
          ? `Simulated fingerprint (${ver.fingerPosition})`
          : `Fingerprint (${ver.fingerPosition})`;

    const auditRow = await insertAuditLog(client, {
      actor,
      action: ver.method === "admin_manual" ? "trip_dispatch_manual_confirmed" : "trip_dispatch_confirmed",
      entity: tripCode,
      oldValue: "Pending dispatch (no stock changed)",
      newValue: `Open trip: ${tripRow.full_dispatched} full dispatched to ${agent ? agent.name : "agent"} (${verSummary})`,
      summary: `${actor.name} confirmed dispatch ${tripCode} (${tripRow.full_dispatched} full) for ${agent ? agent.name : "agent"} via ${verSummary}.`
    });
    const auditRef = auditRow.entry_code || `AUD-${String(Number(auditRow.id)).padStart(4, "0")}`;

    const ledgerEntryRow = await insertConfirmedLedgerEntryInTx(client, {
      movementType: "dispatch_out",
      fromCategory: "full",
      toCategory: "with_agents",
      quantity: Number(tripRow.full_dispatched),
      occurredAt: now,
      relatedEmployeeId: Number(tripRow.delivery_agent_id),
      relatedTripId: tripCode,
      recordedBy: Number(actor.id),
      auditRef,
      notes: `Trip ${tripCode} dispatch (${verSummary})`,
      idempotencyKey: idempotencyKey ? `${idempotencyKey}:dispatch` : null
    });

    const updatedRes = await client.query(
      `UPDATE trips
       SET status = 'open',
           dispatch_confirmation_status = 'confirmed',
           dispatch_at = $1,
           dispatch_verification_method = $2,
           dispatch_manual_reason = $3,
           dispatch_confirmed_by = $4,
           dispatch_confirmed_at = $1,
           dispatch_ledger_entry_id = $5,
           dispatch_idempotency_key = COALESCE($6, dispatch_idempotency_key)
       WHERE id = $7
       RETURNING *`,
      [
        now.toISOString(),
        ver.method,
        ver.manualReason || "",
        ver.confirmedBy,
        Number(ledgerEntryRow.id),
        idempotencyKey,
        Number(tripRow.id)
      ]
    );

    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 200,
      duplicate: false,
      trip: formatTripRow(updatedRes.rows[0], userMap),
      ledgerEntry: formatLedgerRow(ledgerEntryRow, userMap),
      balances: updatedBalances
    };
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.httpStatus === 400) {
      return { status: 400, error: err.message };
    }
    throw err;
  } finally {
    client.release();
  }
}

async function cancelPendingDispatch(pool, idParam, actor) {
  if (!["admin", "godown_manager", "godown"].includes(actor.role)) {
    return { status: 403, error: "You do not have permission to cancel pending dispatches." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const tripRow = await resolveTripByParam(client, idParam);
    if (!tripRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Dispatch record was not found." };
    }

    if (tripRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: "Only a pending (unconfirmed) dispatch can be cancelled." };
    }

    if (actor.role !== "admin" && Number(tripRow.dispatch_recorded_by) !== Number(actor.id)) {
      await client.query("ROLLBACK");
      return { status: 403, error: "Only the person who created this pending dispatch or the admin can cancel it." };
    }

    const updatedRes = await client.query(
      `UPDATE trips
       SET status = 'cancelled',
           dispatch_confirmation_status = 'cancelled'
       WHERE id = $1
       RETURNING *`,
      [Number(tripRow.id)]
    );

    const tripCode = tripRow.trip_code || `T-${String(tripRow.id).padStart(4, "0")}`;
    await insertAuditLog(client, {
      actor,
      action: "trip_dispatch_cancelled",
      entity: tripCode,
      oldValue: `Pending dispatch (${tripRow.full_dispatched} full)`,
      newValue: "Cancelled (no stock changed)",
      summary: `${actor.name} cancelled pending dispatch ${tripCode}.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      trip: formatTripRow(updatedRes.rows[0], userMap)
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function confirmReturn(pool, scannerAdapter, idParam, payload, actor) {
  if (!["admin", "godown_manager", "godown"].includes(actor.role)) {
    return { status: 403, error: "You do not have permission to confirm trip returns." };
  }

  const emptyReturned = parseNonNegativeInt(payload.emptyReturned);
  const fullReturnedUndelivered = parseNonNegativeInt(payload.fullReturnedUndelivered);
  if (emptyReturned === null || fullReturnedUndelivered === null) {
    return { status: 400, error: "Empty returned and full returned undelivered must be 0 or greater." };
  }

  const exceptionNote = String(payload.returnExceptionNote || payload.notes || "").trim();
  const rawUndeliveredReason = String(payload.undeliveredReason || "").trim().slice(0, 200);
  const undeliveredReason = fullReturnedUndelivered > 0 ? rawUndeliveredReason : "";
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30301);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const dupRes = await client.query(
        "SELECT * FROM trips WHERE return_idempotency_key = $1 LIMIT 1",
        [idempotencyKey]
      );
      if (dupRes.rows.length > 0) {
        const balances = await computeBalances(client);
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          trip: formatTripRow(dupRes.rows[0], userMap),
          balances
        };
      }
    }

    const tripRow = await resolveTripByParam(client, idParam);
    if (!tripRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Trip was not found." };
    }

    if (tripRow.status !== "open") {
      await client.query("ROLLBACK");
      return { status: 409, error: `Return cannot be recorded because trip is currently ${tripRow.status}.` };
    }

    const fullDispatched = Number(tripRow.full_dispatched);
    if (fullReturnedUndelivered > fullDispatched) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Full returned undelivered (${fullReturnedUndelivered}) cannot be greater than full dispatched (${fullDispatched}).`
      };
    }

    const deliveredCount = fullDispatched - fullReturnedUndelivered;
    const isException = emptyReturned !== deliveredCount;
    if (isException && exceptionNote.length < 3) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Empties returned (${emptyReturned}) differ from delivered (${deliveredCount}). Enter a short note (at least 3 characters) to record this exception.`
      };
    }

    const ver = await verifyTripFingerprintOrAdminManual(client, scannerAdapter, tripRow, payload, actor);
    if (!ver.ok) {
      await client.query("ROLLBACK");
      return { status: ver.errorStatus || 400, error: ver.error };
    }

    const returnAt = new Date();
    const dispatchTimeMs = new Date(tripRow.dispatch_at).getTime();
    const tripDurationMinutes = Math.max(0, Math.round((returnAt.getTime() - dispatchTimeMs) / 60000));
    const finalStatus = isException ? "returned_with_exception" : "returned";

    const agent = userMap.get(Number(tripRow.delivery_agent_id));
    const tripCode = tripRow.trip_code || `T-${String(tripRow.id).padStart(4, "0")}`;
    const verSummary =
      ver.method === "admin_manual"
        ? `Confirmed manually by admin (${ver.manualReason})`
        : ver.method === "simulated_fingerprint"
          ? `Simulated fingerprint (${ver.fingerPosition})`
          : `Fingerprint (${ver.fingerPosition})`;

    const auditRow = await insertAuditLog(client, {
      actor,
      action: isException ? "trip_return_exception" : "trip_return_confirmed",
      entity: tripCode,
      oldValue: `Open trip (${fullDispatched} full out)`,
      newValue: `${isException ? "Returned with exception" : "Returned"}: ${deliveredCount} delivered, ${fullReturnedUndelivered} full back, ${emptyReturned} empties back (${verSummary})${undeliveredReason ? ` · Undelivered reason: ${undeliveredReason}` : ""}${exceptionNote ? ` · Note: ${exceptionNote}` : ""}`,
      summary: `${actor.name} confirmed return for ${tripCode} (${agent ? agent.name : "agent"}): ${deliveredCount} delivered, ${emptyReturned} empties returned.`
    });
    const auditRef = auditRow.entry_code || `AUD-${String(Number(auditRow.id)).padStart(4, "0")}`;

    let returnFullLedgerId = null;
    if (fullReturnedUndelivered > 0) {
      const fullEntry = await insertConfirmedLedgerEntryInTx(client, {
        movementType: "return_full_undelivered",
        fromCategory: "with_agents",
        toCategory: "full",
        quantity: fullReturnedUndelivered,
        occurredAt: returnAt,
        relatedEmployeeId: Number(tripRow.delivery_agent_id),
        relatedTripId: tripCode,
        recordedBy: Number(actor.id),
        auditRef,
        notes: `Trip ${tripCode} undelivered full returned (${verSummary})${undeliveredReason ? ` · ${undeliveredReason}` : ""}`,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:full` : null
      });
      returnFullLedgerId = Number(fullEntry.id);
    }

    let returnEmptyLedgerId = null;
    if (emptyReturned > 0) {
      const balancesNow = await computeBalances(client);
      const fromAgentsQty = Math.min(emptyReturned, Math.max(0, balancesNow.with_agents));
      const excessQty = emptyReturned - fromAgentsQty;

      if (fromAgentsQty > 0) {
        const emptyEntry = await insertConfirmedLedgerEntryInTx(client, {
          movementType: "return_empty",
          fromCategory: "with_agents",
          toCategory: "empty",
          quantity: fromAgentsQty,
          occurredAt: returnAt,
          relatedEmployeeId: Number(tripRow.delivery_agent_id),
          relatedTripId: tripCode,
          recordedBy: Number(actor.id),
          auditRef,
          notes: `Trip ${tripCode} empties returned (${verSummary})`,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:empty` : null
        });
        returnEmptyLedgerId = Number(emptyEntry.id);
      }

      if (excessQty > 0) {
        const extraEntry = await insertConfirmedLedgerEntryInTx(client, {
          movementType: "return_empty",
          fromCategory: null,
          toCategory: "empty",
          quantity: excessQty,
          occurredAt: returnAt,
          relatedEmployeeId: Number(tripRow.delivery_agent_id),
          relatedTripId: tripCode,
          recordedBy: Number(actor.id),
          auditRef,
          notes: `Trip ${tripCode} extra empty recovered (${exceptionNote})`,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:empty-extra` : null
        });
        if (!returnEmptyLedgerId) returnEmptyLedgerId = Number(extraEntry.id);
      }
    }

    const updatedRes = await client.query(
      `UPDATE trips
       SET status = $1,
           return_at = $2,
           empty_returned = $3,
           full_returned_undelivered = $4,
           delivered_count = $5,
           trip_duration_minutes = $6,
           return_recorded_by = $7,
           return_confirmation_status = 'confirmed',
           return_verification_method = $8,
           return_manual_reason = $9,
           return_confirmed_by = $10,
           return_confirmed_at = $2,
           return_exception_note = $11,
           undelivered_reason = $12,
           return_full_ledger_entry_id = $13,
           return_empty_ledger_entry_id = $14,
           return_idempotency_key = $15
       WHERE id = $16
       RETURNING *`,
      [
        finalStatus,
        returnAt.toISOString(),
        emptyReturned,
        fullReturnedUndelivered,
        deliveredCount,
        tripDurationMinutes,
        Number(actor.id),
        ver.method,
        ver.manualReason || "",
        ver.confirmedBy,
        exceptionNote,
        undeliveredReason,
        returnFullLedgerId,
        returnEmptyLedgerId,
        idempotencyKey,
        Number(tripRow.id)
      ]
    );

    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 200,
      duplicate: false,
      trip: formatTripRow(updatedRes.rows[0], userMap),
      balances: updatedBalances
    };
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.httpStatus === 400) {
      return { status: 400, error: err.message };
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  formatTripRow,
  listDeliveryAgentsForDispatch,
  listTrips,
  getTripDetail,
  createPendingDispatch,
  confirmDispatch,
  cancelPendingDispatch,
  confirmReturn
};
