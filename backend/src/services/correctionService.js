const { insertAuditLog } = require("./auditService");
const { getIstDateString, formatDateOnly } = require("../utils/dateIst");
const { parsePagination } = require("../utils/pagination");
const { formatTripRow } = require("./tripService");
const {
  CATEGORIES,
  CATEGORY_LABELS,
  acquireAdvisoryLock,
  loadUserMap,
  computeBalances,
  insertConfirmedLedgerEntryInTx,
  formatLedgerRow,
  parseNonNegativeInt
} = require("./stockService");

const SUBMIT_ROLES = ["admin", "godown_manager", "godown", "office", "delivery"];

const FIELD_LABELS = {
  full_dispatched: "Full cylinders dispatched",
  full_returned_undelivered: "Full cylinders returned undelivered",
  empty_returned: "Empty cylinders returned",
  quantity: "Ledger movement quantity"
};

function formatCorrectionRow(row, userMap, ledgerMap) {
  const requester = row.requested_by ? userMap.get(Number(row.requested_by)) : null;
  const reviewer = row.reviewed_by ? userMap.get(Number(row.reviewed_by)) : null;
  const revLedger = row.reversing_ledger_entry_id ? ledgerMap.get(Number(row.reversing_ledger_entry_id)) : null;
  const repLedger = row.replacement_ledger_entry_id ? ledgerMap.get(Number(row.replacement_ledger_entry_id)) : null;
  const numericId = Number(row.id);

  return {
    id: numericId,
    requestCode: row.request_code || `COR-${String(numericId).padStart(4, "0")}`,
    targetType: row.target_type,
    targetId: Number(row.target_id),
    targetCode: row.target_code,
    fieldName: row.field_name,
    fieldLabel: FIELD_LABELS[row.field_name] || row.field_name,
    originalValue: Number(row.original_value),
    proposedValue: Number(row.proposed_value),
    reason: row.reason,
    requestedById: Number(row.requested_by),
    requestedByName: requester ? requester.name : "Staff",
    requestedByRole: requester ? requester.role : "",
    requestedAt: row.requested_at,
    status: row.status,
    reviewedById: row.reviewed_by ? Number(row.reviewed_by) : null,
    reviewedByName: reviewer ? reviewer.name : null,
    reviewedAt: row.reviewed_at || null,
    reviewComment: row.review_comment || "",
    reversingLedgerEntryId: row.reversing_ledger_entry_id ? Number(row.reversing_ledger_entry_id) : null,
    reversingTransactionId: revLedger ? revLedger.transaction_id : null,
    replacementLedgerEntryId: row.replacement_ledger_entry_id ? Number(row.replacement_ledger_entry_id) : null,
    replacementTransactionId: repLedger ? repLedger.transaction_id : null
  };
}

async function resolveCorrectionByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT * FROM correction_requests WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query("SELECT * FROM correction_requests WHERE LOWER(request_code) = LOWER($1) LIMIT 1", [raw]);
  return res.rows[0] || null;
}

async function resolveTargetRecord(client, targetType, targetIdentifier) {
  const raw = String(targetIdentifier || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  if (targetType === "trip") {
    const res = isNumeric
      ? await client.query("SELECT * FROM trips WHERE id = $1 LIMIT 1", [Number(raw)])
      : await client.query("SELECT * FROM trips WHERE LOWER(trip_code) = LOWER($1) LIMIT 1", [raw]);
    return res.rows[0] || null;
  }
  if (targetType === "stock_ledger") {
    const res = isNumeric
      ? await client.query("SELECT * FROM stock_ledger_entries WHERE id = $1 LIMIT 1", [Number(raw)])
      : await client.query("SELECT * FROM stock_ledger_entries WHERE LOWER(transaction_id) = LOWER($1) LIMIT 1", [raw]);
    return res.rows[0] || null;
  }
  return null;
}

async function listCorrectionTargets(pool, actor, options = {}) {
  if (!SUBMIT_ROLES.includes(actor.role)) {
    return { status: 403, error: "You do not have permission to access correction targets." };
  }

  const { limit } = parsePagination(options, { defaultLimit: 100, maxLimit: 200 });
  const isDelivery = actor.role === "delivery";
  const tripCols = `
    id, trip_code, delivery_agent_id, status, dispatch_at, full_dispatched,
    full_returned_undelivered, empty_returned, delivered_count, created_at
  `;

  let tripsRes;
  let ledgerRes;
  let pendingRes;
  let userMap;

  try {
    const tripWhere = isDelivery
      ? "WHERE status IN ('open', 'returned', 'returned_with_exception') AND delivery_agent_id = $1"
      : "WHERE status IN ('open', 'returned', 'returned_with_exception')";
    const tripParams = isDelivery ? [Number(actor.id), limit] : [limit];
    const tripLimitParam = isDelivery ? "$2" : "$1";

    [tripsRes, ledgerRes, pendingRes, userMap] = await Promise.all([
      pool.query(
        `SELECT ${tripCols}
         FROM trips
         ${tripWhere}
         ORDER BY COALESCE(dispatch_at, created_at) DESC, id DESC
         LIMIT ${tripLimitParam}`,
        tripParams
      ),
      isDelivery
        ? Promise.resolve({ rows: [] })
        : pool.query(
            `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                    quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                    recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                    notes, created_at
             FROM stock_ledger_entries
             WHERE confirmation_status = 'confirmed'
               AND COALESCE(entry_kind, 'normal') = 'normal'
               AND related_trip_id IS NULL
             ORDER BY occurred_at DESC, id DESC
             LIMIT $1`,
            [limit]
          ),
      pool.query("SELECT target_type, target_id, request_code FROM correction_requests WHERE status = 'pending'"),
      loadUserMap(pool)
    ]);
  } catch (err) {
    if (!/Unsupported query|Unhandled.*SQL/i.test(String(err && err.message))) {
      throw err;
    }
    [tripsRes, ledgerRes, pendingRes, userMap] = await Promise.all([
      pool.query("SELECT * FROM trips WHERE status IN ('open', 'returned', 'returned_with_exception') ORDER BY COALESCE(dispatch_at, created_at) DESC, id DESC"),
      isDelivery
        ? Promise.resolve({ rows: [] })
        : pool.query(
            `SELECT id, transaction_id, movement_type, cylinder_status, from_category, to_category,
                    quantity, occurred_at, related_employee_id, related_trip_id, confirmation_status,
                    recorded_by, audit_ref, count_id, entry_kind, reverses_entry_id, correction_request_id,
                    notes, created_at
             FROM stock_ledger_entries
             WHERE confirmation_status = 'confirmed'
             ORDER BY occurred_at DESC, id DESC`
          ),
      pool.query("SELECT target_type, target_id, request_code FROM correction_requests WHERE status = 'pending'"),
      loadUserMap(pool)
    ]);
  }

  const pendingMap = new Map();
  for (const p of pendingRes.rows) {
    pendingMap.set(`${p.target_type}:${p.target_id}`, p.request_code || `COR-${p.target_id}`);
  }

  const trips = tripsRes.rows
    .filter((t) => actor.role !== "delivery" || Number(t.delivery_agent_id) === Number(actor.id))
    .slice(0, limit)
    .map((t) => {
      const agent = userMap.get(Number(t.delivery_agent_id));
      const code = t.trip_code || `T-${String(t.id).padStart(4, "0")}`;
      return {
        id: Number(t.id),
        tripCode: code,
        deliveryAgentName: agent ? agent.name : "Agent",
        deliveryAgentCode: agent ? agent.employee_code : "",
        status: t.status,
        dispatchAt: t.dispatch_at,
        fullDispatched: Number(t.full_dispatched),
        fullReturnedUndelivered:
          t.full_returned_undelivered !== null && t.full_returned_undelivered !== undefined
            ? Number(t.full_returned_undelivered)
            : null,
        emptyReturned:
          t.empty_returned !== null && t.empty_returned !== undefined
            ? Number(t.empty_returned)
            : null,
        deliveredCount:
          t.delivered_count !== null && t.delivered_count !== undefined
            ? Number(t.delivered_count)
            : null,
        pendingRequestCode: pendingMap.get(`trip:${t.id}`) || null
      };
    });

  // Only standalone (non-trip, non-reversal) movements are targeted directly as stock_ledger;
  // trip-linked movements are corrected via the trip so trip & ledger remain consistent.
  const ledgerEntries =
    isDelivery
      ? []
      : ledgerRes.rows
          .filter((r) => (r.entry_kind || "normal") === "normal" && !r.related_trip_id)
          .slice(0, limit)
          .map((r) => {
            const formatted = formatLedgerRow(r, userMap);
            return {
              ...formatted,
              pendingRequestCode: pendingMap.get(`stock_ledger:${r.id}`) || null
            };
          });

  return { status: 200, trips, ledgerEntries, limit };
}

async function listCorrectionRequests(pool, actor, filters = {}) {
  if (!SUBMIT_ROLES.includes(actor.role)) {
    return { status: 403, error: "You do not have permission to view correction requests." };
  }

  const cols = `
    id, request_code, target_type, target_id, target_code, field_name,
    original_value, proposed_value, reason, requested_by, requested_at,
    status, reviewed_by, reviewed_at, review_comment,
    reversing_ledger_entry_id, replacement_ledger_entry_id
  `;
  const [reqRes, userMap] = await Promise.all([
    pool.query(`SELECT ${cols} FROM correction_requests ORDER BY requested_at DESC, id DESC`),
    loadUserMap(pool)
  ]);

  const neededLedgerIds = new Set();
  for (const r of reqRes.rows) {
    if (r.reversing_ledger_entry_id) neededLedgerIds.add(Number(r.reversing_ledger_entry_id));
    if (r.replacement_ledger_entry_id) neededLedgerIds.add(Number(r.replacement_ledger_entry_id));
  }

  const ledgerMap = new Map();
  if (neededLedgerIds.size > 0) {
    const idList = Array.from(neededLedgerIds);
    let ledgerRes;
    try {
      ledgerRes = await pool.query(
        "SELECT id, transaction_id FROM stock_ledger_entries WHERE id = ANY($1::int[])",
        [idList]
      );
    } catch (err) {
      if (!/Unsupported query|Unhandled.*SQL/i.test(String(err && err.message))) {
        throw err;
      }
      ledgerRes = await pool.query("SELECT id, transaction_id FROM stock_ledger_entries");
    }
    for (const l of ledgerRes.rows) {
      ledgerMap.set(Number(l.id), l);
    }
  }

  let requests = reqRes.rows.map((r) => formatCorrectionRow(r, userMap, ledgerMap));
  if (actor.role !== "admin") {
    requests = requests.filter((r) => Number(r.requestedById) === Number(actor.id));
  }

  const pendingCount = requests.filter((r) => r.status === "pending").length;

  if (filters.status && filters.status !== "all") {
    requests = requests.filter((r) => r.status === filters.status);
  }

  return { status: 200, requests, pendingCount };
}

async function createCorrectionRequest(pool, payload, actor) {
  if (!SUBMIT_ROLES.includes(actor.role)) {
    return { status: 403, error: "You do not have permission to submit correction requests." };
  }

  const targetType = String(payload.targetType || "").trim();
  if (!["trip", "stock_ledger"].includes(targetType)) {
    return { status: 400, error: "Select whether you are correcting a trip or a stock ledger entry." };
  }

  const fieldName = String(payload.fieldName || "").trim();
  const proposedValue = parseNonNegativeInt(payload.proposedValue);
  if (proposedValue === null) {
    return { status: 400, error: "Proposed value must be a whole number (0 or greater)." };
  }

  const reason = String(payload.reason || "").trim();
  if (reason.length < 3) {
    return { status: 400, error: "Enter a written reason (at least 3 characters) for this correction." };
  }

  if (actor.role === "delivery" && targetType !== "trip") {
    return { status: 403, error: "Delivery staff can only submit correction requests on their own trips." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30501);

    const userMap = await loadUserMap(client);
    const target = await resolveTargetRecord(client, targetType, payload.targetId);
    if (!target) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Selected record was not found." };
    }

    let originalValue;
    let targetCode;

    if (targetType === "trip") {
      if (!["open", "returned", "returned_with_exception"].includes(target.status)) {
        await client.query("ROLLBACK");
        return { status: 400, error: "Only confirmed trips (open or returned) can be corrected." };
      }
      if (actor.role === "delivery" && Number(target.delivery_agent_id) !== Number(actor.id)) {
        await client.query("ROLLBACK");
        return { status: 403, error: "Delivery staff can only request corrections on their own trips." };
      }

      targetCode = target.trip_code || `T-${String(target.id).padStart(4, "0")}`;

      if (fieldName === "full_dispatched") {
        if (proposedValue <= 0) {
          await client.query("ROLLBACK");
          return { status: 400, error: "Full dispatched must be greater than 0." };
        }
        if (
          target.status !== "open" &&
          target.full_returned_undelivered !== null &&
          proposedValue < Number(target.full_returned_undelivered)
        ) {
          await client.query("ROLLBACK");
          return {
            status: 400,
            error: `Full dispatched (${proposedValue}) cannot be less than full returned undelivered (${target.full_returned_undelivered}).`
          };
        }
        originalValue = Number(target.full_dispatched);
      } else if (fieldName === "full_returned_undelivered") {
        if (target.status === "open") {
          await client.query("ROLLBACK");
          return { status: 400, error: "This trip has not recorded a return yet." };
        }
        if (proposedValue > Number(target.full_dispatched)) {
          await client.query("ROLLBACK");
          return {
            status: 400,
            error: `Full returned undelivered (${proposedValue}) cannot exceed full dispatched (${target.full_dispatched}).`
          };
        }
        originalValue = Number(target.full_returned_undelivered || 0);
      } else if (fieldName === "empty_returned") {
        if (target.status === "open") {
          await client.query("ROLLBACK");
          return { status: 400, error: "This trip has not recorded a return yet." };
        }
        originalValue = Number(target.empty_returned || 0);
      } else {
        await client.query("ROLLBACK");
        return { status: 400, error: "Select a valid trip field to correct." };
      }
    } else {
      if (target.confirmation_status !== "confirmed") {
        await client.query("ROLLBACK");
        return { status: 400, error: "Only confirmed ledger entries can be corrected." };
      }
      if ((target.entry_kind || "normal") !== "normal") {
        await client.query("ROLLBACK");
        return { status: 400, error: "Reversal or replacement ledger entries cannot be corrected directly." };
      }
      if (target.related_trip_id) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Entry ${target.transaction_id} belongs to trip ${target.related_trip_id}. Submit the correction on that trip so trip and ledger totals stay aligned.`
        };
      }
      if (fieldName !== "quantity") {
        await client.query("ROLLBACK");
        return { status: 400, error: "Only quantity can be corrected on a stock ledger entry." };
      }
      if (proposedValue <= 0) {
        await client.query("ROLLBACK");
        return { status: 400, error: "Quantity must be greater than 0." };
      }
      targetCode = target.transaction_id || `L-${String(target.id).padStart(4, "0")}`;
      originalValue = Number(target.quantity);
    }

    if (proposedValue === originalValue) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Proposed value must be different from the original value." };
    }

    const existingPending = await client.query(
      `SELECT id, request_code
       FROM correction_requests
       WHERE target_type = $1 AND target_id = $2 AND status = 'pending'
       LIMIT 1`,
      [targetType, Number(target.id)]
    );
    if (existingPending.rows.length > 0) {
      const code = existingPending.rows[0].request_code || `COR-${existingPending.rows[0].id}`;
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `There is already a pending correction request (${code}) for ${targetCode}.`
      };
    }

    const insertRes = await client.query(
      `INSERT INTO correction_requests (
         request_code, target_type, target_id, target_code, field_name,
         original_value, proposed_value, reason, requested_by, status
       )
       VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'pending')
       RETURNING *`,
      [targetType, Number(target.id), targetCode, fieldName, originalValue, proposedValue, reason, Number(actor.id)]
    );

    const reqRow = insertRes.rows[0];
    const reqCode = reqRow.request_code || `COR-${String(reqRow.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "correction_requested",
      entity: targetCode,
      oldValue: `${FIELD_LABELS[fieldName] || fieldName}: ${originalValue}`,
      newValue: `${FIELD_LABELS[fieldName] || fieldName}: ${proposedValue} (Pending · ${reqCode} · Reason: ${reason})`,
      summary: `${actor.name} requested correction ${reqCode} on ${targetCode} (${fieldName}: ${originalValue} -> ${proposedValue}).`
    });

    await client.query("COMMIT");

    const formatted = formatCorrectionRow(reqRow, userMap, new Map());

    if (actor.role === "admin" && payload.approveImmediately === true) {
      return approveCorrectionRequest(
        pool,
        reqRow.id,
        { comment: payload.reviewComment || "Admin-initiated correction" },
        actor
      );
    }

    return { status: 201, request: formatted };
  } catch (err) {
    await client.query("ROLLBACK");
    if (/idx_corrections_one_pending_per_record/i.test(err.message)) {
      return { status: 409, error: "There is already a pending correction request for this record." };
    }
    throw err;
  } finally {
    client.release();
  }
}

async function loadLedgerEntriesByIds(client, ids) {
  if (!ids || ids.length === 0) return [];
  const allRes = await client.query("SELECT * FROM stock_ledger_entries");
  const idSet = new Set(ids.map((n) => Number(n)));
  return allRes.rows.filter((r) => idSet.has(Number(r.id)));
}

async function approveCorrectionRequest(pool, idParam, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can approve correction requests." };
  }

  const reviewComment = String((payload && (payload.comment || payload.reviewComment)) || "").trim();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30301);

    const userMap = await loadUserMap(client);
    const reqRow = await resolveCorrectionByParam(client, idParam);
    if (!reqRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Correction request was not found." };
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: `Correction request is already ${reqRow.status}.` };
    }

    const reqCode = reqRow.request_code || `COR-${String(reqRow.id).padStart(4, "0")}`;
    const newValue = Number(reqRow.proposed_value);
    const oldValue = Number(reqRow.original_value);

    let tripRow = null;
    let origLedgerEntries = [];
    let replacementSpec = null;
    let affectedDateIst = null;

    if (reqRow.target_type === "stock_ledger") {
      const entries = await loadLedgerEntriesByIds(client, [Number(reqRow.target_id)]);
      const orig = entries[0];
      if (!orig) {
        await client.query("ROLLBACK");
        return { status: 404, error: "Original stock ledger entry was not found." };
      }
      origLedgerEntries = [orig];
      affectedDateIst = getIstDateString(orig.occurred_at);
      replacementSpec = {
        movementType: orig.movement_type,
        fromCategory: orig.from_category || null,
        toCategory: orig.to_category || null,
        quantity: newValue,
        relatedEmployeeId: orig.related_employee_id ? Number(orig.related_employee_id) : null,
        relatedTripId: orig.related_trip_id || null,
        reversesEntryId: Number(orig.id)
      };
    } else {
      tripRow = await resolveTargetRecord(client, "trip", reqRow.target_id);
      if (!tripRow) {
        await client.query("ROLLBACK");
        return { status: 404, error: "Target trip was not found." };
      }

      if (reqRow.field_name === "full_dispatched") {
        if (
          tripRow.status !== "open" &&
          tripRow.full_returned_undelivered !== null &&
          newValue < Number(tripRow.full_returned_undelivered)
        ) {
          await client.query("ROLLBACK");
          return {
            status: 400,
            error: `Cannot approve: full dispatched (${newValue}) would be less than full returned undelivered (${tripRow.full_returned_undelivered}).`
          };
        }
        if (tripRow.dispatch_ledger_entry_id) {
          origLedgerEntries = await loadLedgerEntriesByIds(client, [Number(tripRow.dispatch_ledger_entry_id)]);
        }
        const orig = origLedgerEntries[0];
        affectedDateIst = getIstDateString(orig ? orig.occurred_at : tripRow.dispatch_at);
        replacementSpec = {
          movementType: "dispatch_out",
          fromCategory: "full",
          toCategory: "with_agents",
          quantity: newValue,
          relatedEmployeeId: Number(tripRow.delivery_agent_id),
          relatedTripId: reqRow.target_code,
          reversesEntryId: orig ? Number(orig.id) : null
        };
      } else if (reqRow.field_name === "full_returned_undelivered") {
        if (newValue > Number(tripRow.full_dispatched)) {
          await client.query("ROLLBACK");
          return {
            status: 400,
            error: `Cannot approve: full returned undelivered (${newValue}) cannot exceed full dispatched (${tripRow.full_dispatched}).`
          };
        }
        if (tripRow.return_full_ledger_entry_id) {
          origLedgerEntries = await loadLedgerEntriesByIds(client, [Number(tripRow.return_full_ledger_entry_id)]);
        }
        const orig = origLedgerEntries[0];
        affectedDateIst = getIstDateString(orig ? orig.occurred_at : tripRow.return_at);
        if (newValue > 0) {
          replacementSpec = {
            movementType: "return_full_undelivered",
            fromCategory: "with_agents",
            toCategory: "full",
            quantity: newValue,
            relatedEmployeeId: Number(tripRow.delivery_agent_id),
            relatedTripId: reqRow.target_code,
            reversesEntryId: orig ? Number(orig.id) : null
          };
        }
      } else if (reqRow.field_name === "empty_returned") {
        if (tripRow.return_empty_ledger_entry_id) {
          origLedgerEntries = await loadLedgerEntriesByIds(client, [Number(tripRow.return_empty_ledger_entry_id)]);
        }
        const orig = origLedgerEntries[0];
        affectedDateIst = getIstDateString(orig ? orig.occurred_at : tripRow.return_at);
        if (newValue > 0) {
          replacementSpec = {
            movementType: "return_empty",
            fromCategory: orig ? orig.from_category : "with_agents",
            toCategory: "empty",
            quantity: newValue,
            relatedEmployeeId: Number(tripRow.delivery_agent_id),
            relatedTripId: reqRow.target_code,
            reversesEntryId: orig ? Number(orig.id) : null
          };
        }
      }
    }

    // Simulate net effect of reversing original entry + applying replacement entry on all 6 categories.
    const simBalances = await computeBalances(client);
    for (const orig of origLedgerEntries) {
      const q = Number(orig.quantity || 0);
      if (orig.to_category) simBalances[orig.to_category] -= q;
      if (orig.from_category) simBalances[orig.from_category] += q;
    }
    if (replacementSpec) {
      if (replacementSpec.fromCategory) simBalances[replacementSpec.fromCategory] -= replacementSpec.quantity;
      if (replacementSpec.toCategory) simBalances[replacementSpec.toCategory] += replacementSpec.quantity;
    }

    for (const cat of CATEGORIES) {
      if (simBalances[cat] < 0) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Cannot approve correction: reversing and replacing this entry would leave ${CATEGORY_LABELS[cat]} at ${simBalances[cat]} (negative balances are not allowed).`
        };
      }
    }

    const requester = userMap.get(Number(reqRow.requested_by));
    const auditRow = await insertAuditLog(client, {
      actor,
      action: "correction_approved",
      entity: reqRow.target_code,
      oldValue: `${FIELD_LABELS[reqRow.field_name] || reqRow.field_name}: ${oldValue}`,
      newValue: `${FIELD_LABELS[reqRow.field_name] || reqRow.field_name}: ${newValue} (Approved ${reqCode} · Requested by ${requester ? requester.name : "Staff"} · Reason: ${reqRow.reason}${reviewComment ? ` · Comment: ${reviewComment}` : ""})`,
      summary: `${actor.name} approved correction ${reqCode} on ${reqRow.target_code} (${oldValue} -> ${newValue}).`
    });
    const auditRef = auditRow.entry_code || `AUD-${String(Number(auditRow.id)).padStart(4, "0")}`;

    let reversingEntry = null;
    for (const orig of origLedgerEntries) {
      reversingEntry = await insertConfirmedLedgerEntryInTx(client, {
        movementType: orig.movement_type,
        fromCategory: orig.to_category || null,
        toCategory: orig.from_category || null,
        quantity: Number(orig.quantity),
        occurredAt: new Date(),
        relatedEmployeeId: orig.related_employee_id ? Number(orig.related_employee_id) : null,
        relatedTripId: orig.related_trip_id || null,
        recordedBy: Number(actor.id),
        auditRef,
        entryKind: "reversal",
        reversesEntryId: Number(orig.id),
        correctionRequestId: Number(reqRow.id),
        notes: `Reversal of ${orig.transaction_id} for ${reqCode}: ${reqRow.reason}`,
        idempotencyKey: `${reqCode}:reversal:${orig.id}`
      });
    }

    let replacementEntry = null;
    if (replacementSpec && replacementSpec.quantity > 0) {
      replacementEntry = await insertConfirmedLedgerEntryInTx(client, {
        movementType: replacementSpec.movementType,
        fromCategory: replacementSpec.fromCategory,
        toCategory: replacementSpec.toCategory,
        quantity: replacementSpec.quantity,
        occurredAt: new Date(),
        relatedEmployeeId: replacementSpec.relatedEmployeeId,
        relatedTripId: replacementSpec.relatedTripId,
        recordedBy: Number(actor.id),
        auditRef,
        entryKind: "replacement",
        reversesEntryId: replacementSpec.reversesEntryId,
        correctionRequestId: Number(reqRow.id),
        notes: `Replacement for ${reqCode}: ${reqRow.reason}`,
        idempotencyKey: `${reqCode}:replacement`
      });
    }

    let updatedTrip = null;
    if (tripRow) {
      try {
        await client.query("SELECT set_config('app.allow_trip_correction', 'on', true)");
      } catch (err) {
        if (!/not implemented|unsupported|unrecognized/i.test(err.message)) {
          throw err;
        }
      }

      const nextDispatched =
        reqRow.field_name === "full_dispatched" ? newValue : Number(tripRow.full_dispatched);
      const nextUndelivered =
        tripRow.status === "open"
          ? null
          : reqRow.field_name === "full_returned_undelivered"
            ? newValue
            : Number(tripRow.full_returned_undelivered || 0);
      const nextEmpties =
        tripRow.status === "open"
          ? null
          : reqRow.field_name === "empty_returned"
            ? newValue
            : Number(tripRow.empty_returned || 0);

      const oldDelivered =
        tripRow.delivered_count !== null && tripRow.delivered_count !== undefined
          ? Number(tripRow.delivered_count)
          : null;
      const nextDelivered =
        tripRow.status === "open" ? null : nextDispatched - Number(nextUndelivered || 0);
      const nextStatus =
        tripRow.status === "open"
          ? "open"
          : Number(nextEmpties) === Number(nextDelivered)
            ? "returned"
            : "returned_with_exception";

      const nextDispatchLedgerId =
        reqRow.field_name === "full_dispatched" && replacementEntry
          ? Number(replacementEntry.id)
          : tripRow.dispatch_ledger_entry_id;
      const nextReturnFullLedgerId =
        reqRow.field_name === "full_returned_undelivered"
          ? replacementEntry
            ? Number(replacementEntry.id)
            : null
          : tripRow.return_full_ledger_entry_id;
      const nextReturnEmptyLedgerId =
        reqRow.field_name === "empty_returned"
          ? replacementEntry
            ? Number(replacementEntry.id)
            : null
          : tripRow.return_empty_ledger_entry_id;

      const tripUpdRes = await client.query(
        `UPDATE trips
         SET full_dispatched = $1,
             full_returned_undelivered = $2,
             empty_returned = $3,
             delivered_count = $4,
             status = $5,
             dispatch_ledger_entry_id = $6,
             return_full_ledger_entry_id = $7,
             return_empty_ledger_entry_id = $8,
             is_corrected = TRUE,
             correction_count = COALESCE(correction_count, 0) + 1,
             last_corrected_at = NOW()
         WHERE id = $9
         RETURNING *`,
        [
          nextDispatched,
          nextUndelivered,
          nextEmpties,
          nextDelivered,
          nextStatus,
          nextDispatchLedgerId,
          nextReturnFullLedgerId,
          nextReturnEmptyLedgerId,
          Number(tripRow.id)
        ]
      );
      updatedTrip = tripUpdRes.rows[0];

      await client.query(
        `INSERT INTO trip_revisions (
           trip_id, correction_request_id, field_name, old_value, new_value,
           old_delivered_count, new_delivered_count, old_status, new_status,
           reversing_transaction_id, replacement_transaction_id,
           requested_by, approved_by, reason, review_comment
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          Number(tripRow.id),
          Number(reqRow.id),
          reqRow.field_name,
          oldValue,
          newValue,
          oldDelivered,
          nextDelivered,
          tripRow.status,
          nextStatus,
          reversingEntry ? reversingEntry.transaction_id : "",
          replacementEntry ? replacementEntry.transaction_id : "",
          Number(reqRow.requested_by),
          Number(actor.id),
          reqRow.reason,
          reviewComment
        ]
      );
    }

    // Flag any closing physical counts on the affected IST date as corrected after close without altering stored numbers.
    let flaggedClosingCounts = [];
    if (affectedDateIst) {
      const countsRes = await client.query(
        `SELECT id, count_code, count_type, count_date, corrected_after_close
         FROM physical_stock_counts
         WHERE count_type = 'closing'`
      );
      const matchingClosing = countsRes.rows.filter(
        (c) => formatDateOnly(c.count_date) === affectedDateIst
      );
      for (const c of matchingClosing) {
        await client.query(
          `UPDATE physical_stock_counts
           SET corrected_after_close = TRUE,
               last_corrected_after_close_at = NOW()
           WHERE id = $1`,
          [Number(c.id)]
        );
        flaggedClosingCounts.push(c.count_code || `CNT-${c.id}`);
        await insertAuditLog(client, {
          actor,
          action: "closing_count_corrected_after_close",
          entity: c.count_code || `CNT-${c.id}`,
          oldValue: "Closing count recorded",
          newValue: `Marked corrected after close due to ${reqCode} (${reqRow.target_code})`,
          summary: `Closing count ${c.count_code || c.id} for ${affectedDateIst} marked corrected after close after ${reqCode}; original count kept intact.`
        });
      }
    }

    const reqUpdRes = await client.query(
      `UPDATE correction_requests
       SET status = 'approved',
           reviewed_by = $1,
           reviewed_at = NOW(),
           review_comment = $2,
           reversing_ledger_entry_id = $3,
           replacement_ledger_entry_id = $4
       WHERE id = $5
       RETURNING *`,
      [
        Number(actor.id),
        reviewComment,
        reversingEntry ? Number(reversingEntry.id) : null,
        replacementEntry ? Number(replacementEntry.id) : null,
        Number(reqRow.id)
      ]
    );

    const ledgerMap = new Map();
    if (reversingEntry) ledgerMap.set(Number(reversingEntry.id), reversingEntry);
    if (replacementEntry) ledgerMap.set(Number(replacementEntry.id), replacementEntry);

    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 200,
      request: formatCorrectionRow(reqUpdRes.rows[0], userMap, ledgerMap),
      reversingEntry: reversingEntry ? formatLedgerRow(reversingEntry, userMap) : null,
      replacementEntry: replacementEntry ? formatLedgerRow(replacementEntry, userMap) : null,
      trip: updatedTrip ? formatTripRow(updatedTrip, userMap) : null,
      flaggedClosingCounts,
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

async function rejectCorrectionRequest(pool, idParam, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can reject correction requests." };
  }

  const reviewComment = String((payload && (payload.comment || payload.reviewComment)) || "").trim();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const reqRow = await resolveCorrectionByParam(client, idParam);
    if (!reqRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Correction request was not found." };
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: `Correction request is already ${reqRow.status}.` };
    }

    const reqCode = reqRow.request_code || `COR-${String(reqRow.id).padStart(4, "0")}`;
    const updRes = await client.query(
      `UPDATE correction_requests
       SET status = 'rejected',
           reviewed_by = $1,
           reviewed_at = NOW(),
           review_comment = $2
       WHERE id = $3
       RETURNING *`,
      [Number(actor.id), reviewComment, Number(reqRow.id)]
    );

    const requester = userMap.get(Number(reqRow.requested_by));
    await insertAuditLog(client, {
      actor,
      action: "correction_rejected",
      entity: reqRow.target_code,
      oldValue: `${FIELD_LABELS[reqRow.field_name] || reqRow.field_name}: ${reqRow.original_value}`,
      newValue: `Rejected ${reqCode} (Proposed: ${reqRow.proposed_value} · Requested by ${requester ? requester.name : "Staff"} · Reason: ${reqRow.reason}${reviewComment ? ` · Comment: ${reviewComment}` : ""})`,
      summary: `${actor.name} rejected correction ${reqCode} on ${reqRow.target_code}; original record remains unchanged.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      request: formatCorrectionRow(updRes.rows[0], userMap, new Map())
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  SUBMIT_ROLES,
  FIELD_LABELS,
  listCorrectionTargets,
  listCorrectionRequests,
  createCorrectionRequest,
  approveCorrectionRequest,
  rejectCorrectionRequest
};
