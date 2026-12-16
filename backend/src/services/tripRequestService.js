const { insertAuditLog } = require("./auditService");
const { getIstDateString, formatDateOnly } = require("../utils/dateIst");
const { formatTripRow } = require("./tripService");
const {
  acquireAdvisoryLock,
  loadUserMap,
  computeBalances,
  insertConfirmedLedgerEntryInTx,
  parsePositiveInt,
  parseNonNegativeInt
} = require("./stockService");

const REVIEW_ROLES = ["admin", "godown_manager"];
const VIEW_ROLES = ["admin", "godown_manager", "delivery"];

function formatTripRequestRow(row, userMap, tripCodeMap) {
  const agent = row.delivery_agent_id ? userMap.get(Number(row.delivery_agent_id)) : null;
  const reviewer = row.reviewed_by ? userMap.get(Number(row.reviewed_by)) : null;
  const numericId = Number(row.id);
  const closesTripId = row.closes_trip_id ? Number(row.closes_trip_id) : null;
  const closedTripId = row.closed_trip_id ? Number(row.closed_trip_id) : null;
  const createdTripId = row.created_trip_id ? Number(row.created_trip_id) : null;

  return {
    id: numericId,
    requestCode: row.request_code || `TRQ-${String(numericId).padStart(4, "0")}`,
    deliveryAgentId: Number(row.delivery_agent_id),
    deliveryAgentCode: agent ? agent.employee_code : "",
    deliveryAgentName: agent ? agent.name : "Agent",
    requestDate: formatDateOnly(row.request_date),
    tripSequenceForDay: Number(row.trip_sequence_for_day || 1),
    closesTripId,
    closesTripCode: closesTripId && tripCodeMap.has(closesTripId) ? tripCodeMap.get(closesTripId) : null,
    requestedNextFull: Number(row.requested_next_full),
    requestedPrevEmptyReturned:
      row.requested_prev_empty_returned !== null && row.requested_prev_empty_returned !== undefined
        ? Number(row.requested_prev_empty_returned)
        : null,
    requestedPrevFullUndelivered:
      row.requested_prev_full_undelivered !== null && row.requested_prev_full_undelivered !== undefined
        ? Number(row.requested_prev_full_undelivered)
        : null,
    agentNotes: row.agent_notes || "",
    status: row.status,
    approvedNextFull:
      row.approved_next_full !== null && row.approved_next_full !== undefined
        ? Number(row.approved_next_full)
        : null,
    approvedPrevEmptyReturned:
      row.approved_prev_empty_returned !== null && row.approved_prev_empty_returned !== undefined
        ? Number(row.approved_prev_empty_returned)
        : null,
    approvedPrevFullUndelivered:
      row.approved_prev_full_undelivered !== null && row.approved_prev_full_undelivered !== undefined
        ? Number(row.approved_prev_full_undelivered)
        : null,
    wasEdited: Boolean(row.was_edited),
    reviewedByName: reviewer ? reviewer.name : null,
    reviewedByRole: reviewer ? reviewer.role : null,
    reviewedAt: row.reviewed_at || null,
    reviewNote: row.review_note || "",
    closedTripId,
    closedTripCode: closedTripId && tripCodeMap.has(closedTripId) ? tripCodeMap.get(closedTripId) : null,
    createdTripId,
    createdTripCode: createdTripId && tripCodeMap.has(createdTripId) ? tripCodeMap.get(createdTripId) : null,
    createdAt: row.created_at
  };
}

async function resolveTripRequestByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT * FROM trip_requests WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query("SELECT * FROM trip_requests WHERE LOWER(request_code) = LOWER($1) LIMIT 1", [raw]);
  return res.rows[0] || null;
}

async function buildAgentContext(pool, agentId, userMap, tripsRows, requestsRows) {
  const todayIst = getIstDateString();
  const agentTrips = tripsRows.filter((t) => Number(t.delivery_agent_id) === Number(agentId));
  const openTripRow = agentTrips.find((t) => t.status === "open") || null;
  const pendingDispatchTrip = agentTrips.find((t) => t.status === "pending") || null;
  const tripsTodayCount = agentTrips.filter((t) => {
    if (t.status === "cancelled" || t.status === "pending") return false;
    const refTs = t.dispatch_at || t.created_at;
    return refTs && getIstDateString(refTs) === todayIst;
  }).length;
  const pendingReqRow = requestsRows.find(
    (r) => Number(r.delivery_agent_id) === Number(agentId) && r.status === "pending"
  ) || null;

  return {
    todayIst,
    tripsTodayCount,
    nextSequenceForDay: tripsTodayCount + 1,
    hasOpenTrip: Boolean(openTripRow),
    openTrip: openTripRow ? formatTripRow(openTripRow, userMap) : null,
    hasPendingDispatch: Boolean(pendingDispatchTrip),
    hasPendingRequest: Boolean(pendingReqRow)
  };
}

async function listTripRequests(pool, actor, filters = {}) {
  if (!VIEW_ROLES.includes(actor.role)) {
    return { status: 403, error: "You do not have permission to view delivery trip requests." };
  }

  const [reqRes, tripsRes, userMap] = await Promise.all([
    pool.query("SELECT * FROM trip_requests ORDER BY created_at DESC, id DESC"),
    pool.query("SELECT * FROM trips ORDER BY id DESC"),
    loadUserMap(pool)
  ]);

  const tripCodeMap = new Map();
  for (const t of tripsRes.rows) {
    tripCodeMap.set(Number(t.id), t.trip_code || `T-${String(Number(t.id)).padStart(4, "0")}`);
  }

  let rows = reqRes.rows;
  if (actor.role === "delivery") {
    rows = rows.filter((r) => Number(r.delivery_agent_id) === Number(actor.id));
  }

  const pendingCount = rows.filter((r) => r.status === "pending").length;

  let requests = rows.map((r) => formatTripRequestRow(r, userMap, tripCodeMap));
  if (filters.status && filters.status !== "all") {
    requests = requests.filter((r) => r.status === filters.status);
  }

  const agentContext =
    actor.role === "delivery"
      ? await buildAgentContext(pool, actor.id, userMap, tripsRes.rows, reqRes.rows)
      : null;

  return {
    status: 200,
    requests,
    pendingCount,
    agentContext
  };
}

async function createTripRequest(pool, payload, actor) {
  if (actor.role !== "delivery") {
    return {
      status: 403,
      error: "Only delivery staff can submit self-service trip requests."
    };
  }

  const nextFull = parsePositiveInt(payload.nextFullDispatched);
  if (nextFull === null) {
    return {
      status: 400,
      error: "Full cylinders taken for this trip must be a whole number greater than 0."
    };
  }

  const agentNotes = String(payload.notes || payload.agentNotes || "").trim();
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;
  if (idempotencyKey && idempotencyKey.length > 128) {
    return { status: 400, error: "Idempotency key is too long." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30701);

    const userMap = await loadUserMap(client);
    const tripsRes = await client.query(
      "SELECT * FROM trips WHERE delivery_agent_id = $1 ORDER BY id DESC",
      [Number(actor.id)]
    );
    const reqRes = await client.query(
      "SELECT * FROM trip_requests WHERE delivery_agent_id = $1 ORDER BY id DESC",
      [Number(actor.id)]
    );

    const tripCodeMap = new Map();
    for (const t of tripsRes.rows) {
      tripCodeMap.set(Number(t.id), t.trip_code || `T-${String(Number(t.id)).padStart(4, "0")}`);
    }

    if (idempotencyKey) {
      const dup = reqRes.rows.find((r) => r.idempotency_key === idempotencyKey);
      if (dup) {
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          request: formatTripRequestRow(dup, userMap, tripCodeMap)
        };
      }
    }

    const existingPending = reqRes.rows.find((r) => r.status === "pending");
    if (existingPending) {
      const code = existingPending.request_code || `TRQ-${String(existingPending.id).padStart(4, "0")}`;
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `You already have a pending trip request (${code}) awaiting review by godown manager or admin.`
      };
    }

    const pendingTrip = tripsRes.rows.find((t) => t.status === "pending");
    if (pendingTrip) {
      const tCode = pendingTrip.trip_code || `T-${String(pendingTrip.id).padStart(4, "0")}`;
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `You already have a pending godown dispatch (${tCode}) awaiting fingerprint confirmation.`
      };
    }

    const todayIst = getIstDateString();
    const openTrip = tripsRes.rows.find((t) => t.status === "open") || null;
    const tripsTodayCount = tripsRes.rows.filter((t) => {
      if (t.status === "cancelled" || t.status === "pending") return false;
      const refTs = t.dispatch_at || t.created_at;
      return refTs && getIstDateString(refTs) === todayIst;
    }).length;
    const sequenceForDay = tripsTodayCount + 1;

    let prevEmptyReturned = null;
    let prevFullUndelivered = null;
    let closesTripId = null;

    if (openTrip) {
      closesTripId = Number(openTrip.id);
      prevEmptyReturned = parseNonNegativeInt(payload.prevEmptyReturned);
      prevFullUndelivered = parseNonNegativeInt(payload.prevFullReturnedUndelivered);
      if (prevEmptyReturned === null || prevFullUndelivered === null) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Enter empty cylinders brought back and full cylinders brought back (0 or more) for open trip ${
            openTrip.trip_code || closesTripId
          } before taking cylinders for your next trip.`
        };
      }
      if (prevFullUndelivered > Number(openTrip.full_dispatched)) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Full cylinders brought back (${prevFullUndelivered}) cannot exceed the ${openTrip.full_dispatched} full cylinders dispatched on ${
            openTrip.trip_code || closesTripId
          }.`
        };
      }
    } else if (sequenceForDay > 1) {
      // Optional turnaround figures if provided on 2nd+ trip (when previous trip was already closed, defaults to null)
      if (
        payload.prevEmptyReturned !== undefined &&
        payload.prevEmptyReturned !== null &&
        payload.prevEmptyReturned !== ""
      ) {
        prevEmptyReturned = parseNonNegativeInt(payload.prevEmptyReturned);
        if (prevEmptyReturned === null) {
          await client.query("ROLLBACK");
          return { status: 400, error: "Empty cylinders brought back must be 0 or greater." };
        }
      }
      if (
        payload.prevFullReturnedUndelivered !== undefined &&
        payload.prevFullReturnedUndelivered !== null &&
        payload.prevFullReturnedUndelivered !== ""
      ) {
        prevFullUndelivered = parseNonNegativeInt(payload.prevFullReturnedUndelivered);
        if (prevFullUndelivered === null) {
          await client.query("ROLLBACK");
          return { status: 400, error: "Full cylinders brought back must be 0 or greater." };
        }
      }
    }

    const insRes = await client.query(
      `INSERT INTO trip_requests (
         request_code, delivery_agent_id, request_date, trip_sequence_for_day, closes_trip_id,
         requested_next_full, requested_prev_empty_returned, requested_prev_full_undelivered,
         agent_notes, status, idempotency_key
       )
       VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)
       RETURNING *`,
      [
        Number(actor.id),
        todayIst,
        sequenceForDay,
        closesTripId,
        nextFull,
        prevEmptyReturned,
        prevFullUndelivered,
        agentNotes,
        idempotencyKey
      ]
    );
    const reqRow = insRes.rows[0];
    const reqCode = reqRow.request_code || `TRQ-${String(reqRow.id).padStart(4, "0")}`;

    const descParts = [`Trip #${sequenceForDay} request: take ${nextFull} full`];
    if (closesTripId) {
      descParts.push(
        `return ${prevEmptyReturned} empty, ${prevFullUndelivered} full from ${tripCodeMap.get(closesTripId)}`
      );
    }

    await insertAuditLog(client, {
      actor,
      action: "trip_request_submitted",
      entity: reqCode,
      oldValue: closesTripId ? `Open trip ${tripCodeMap.get(closesTripId)}` : "No active trip",
      newValue: `${descParts.join(" · ")} (Pending review)`,
      summary: `${actor.name} submitted trip request ${reqCode} (${descParts.join(", ")}).`
    });

    await client.query("COMMIT");
    return {
      status: 201,
      duplicate: false,
      request: formatTripRequestRow(reqRow, userMap, tripCodeMap)
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function editPendingTripRequest(pool, idParam, payload, actor) {
  if (!REVIEW_ROLES.includes(actor.role)) {
    return {
      status: 403,
      error: "Only the godown manager or administrator can edit pending trip requests."
    };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30701);

    const userMap = await loadUserMap(client);
    const reqRow = await resolveTripRequestByParam(client, idParam);
    if (!reqRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Trip request was not found." };
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: `Trip request has already been ${reqRow.status}.` };
    }

    const nextFullRaw =
      payload.nextFullDispatched !== undefined
        ? payload.nextFullDispatched
        : reqRow.approved_next_full !== null && reqRow.approved_next_full !== undefined
          ? reqRow.approved_next_full
          : reqRow.requested_next_full;
    const nextFull = parsePositiveInt(nextFullRaw);
    if (nextFull === null) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Full cylinders taken must be a whole number greater than 0." };
    }

    const baseEmpty =
      reqRow.approved_prev_empty_returned !== null && reqRow.approved_prev_empty_returned !== undefined
        ? reqRow.approved_prev_empty_returned
        : reqRow.requested_prev_empty_returned;
    const baseFullUndeliv =
      reqRow.approved_prev_full_undelivered !== null && reqRow.approved_prev_full_undelivered !== undefined
        ? reqRow.approved_prev_full_undelivered
        : reqRow.requested_prev_full_undelivered;

    const nextEmpty =
      payload.prevEmptyReturned !== undefined && payload.prevEmptyReturned !== null && payload.prevEmptyReturned !== ""
        ? parseNonNegativeInt(payload.prevEmptyReturned)
        : baseEmpty !== null && baseEmpty !== undefined
          ? Number(baseEmpty)
          : null;
    if (
      payload.prevEmptyReturned !== undefined &&
      payload.prevEmptyReturned !== null &&
      payload.prevEmptyReturned !== "" &&
      nextEmpty === null
    ) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Empty cylinders brought back must be 0 or greater." };
    }

    const nextFullUndeliv =
      payload.prevFullReturnedUndelivered !== undefined &&
      payload.prevFullReturnedUndelivered !== null &&
      payload.prevFullReturnedUndelivered !== ""
        ? parseNonNegativeInt(payload.prevFullReturnedUndelivered)
        : baseFullUndeliv !== null && baseFullUndeliv !== undefined
          ? Number(baseFullUndeliv)
          : null;
    if (
      payload.prevFullReturnedUndelivered !== undefined &&
      payload.prevFullReturnedUndelivered !== null &&
      payload.prevFullReturnedUndelivered !== "" &&
      nextFullUndeliv === null
    ) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Full cylinders brought back must be 0 or greater." };
    }

    const tripsRes = await client.query(
      "SELECT * FROM trips WHERE delivery_agent_id = $1 ORDER BY id DESC",
      [Number(reqRow.delivery_agent_id)]
    );
    const openTrip = tripsRes.rows.find((t) => t.status === "open") || null;
    if (openTrip && nextFullUndeliv !== null && nextFullUndeliv > Number(openTrip.full_dispatched)) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Full cylinders brought back (${nextFullUndeliv}) cannot exceed dispatched quantity (${openTrip.full_dispatched}).`
      };
    }

    const reviewNote =
      payload.reviewNote !== undefined ? String(payload.reviewNote || "").trim() : reqRow.review_note || "";

    const updRes = await client.query(
      `UPDATE trip_requests
       SET approved_next_full = $1,
           approved_prev_empty_returned = $2,
           approved_prev_full_undelivered = $3,
           was_edited = TRUE,
           review_note = $4
       WHERE id = $5 AND status = 'pending'
       RETURNING *`,
      [nextFull, nextEmpty, nextFullUndeliv, reviewNote, Number(reqRow.id)]
    );

    const reqCode = reqRow.request_code || `TRQ-${String(reqRow.id).padStart(4, "0")}`;
    await insertAuditLog(client, {
      actor,
      action: "trip_request_edited",
      entity: reqCode,
      oldValue: `Next full: ${reqRow.requested_next_full}${
        reqRow.requested_prev_empty_returned !== null
          ? `, Empties back: ${reqRow.requested_prev_empty_returned}, Full back: ${reqRow.requested_prev_full_undelivered}`
          : ""
      }`,
      newValue: `Next full: ${nextFull}${
        nextEmpty !== null ? `, Empties back: ${nextEmpty}, Full back: ${nextFullUndeliv}` : ""
      } (Pending review)`,
      summary: `${actor.name} edited pending trip request ${reqCode}.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      request: formatTripRequestRow(updRes.rows[0], userMap, new Map())
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function approveTripRequest(pool, idParam, payload, actor) {
  if (!REVIEW_ROLES.includes(actor.role)) {
    return {
      status: 403,
      error: "Only the godown manager or administrator can approve trip requests."
    };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30701);
    await acquireAdvisoryLock(client, 30401);

    const userMap = await loadUserMap(client);
    const reqRow = await resolveTripRequestByParam(client, idParam);
    if (!reqRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Trip request was not found." };
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `Trip request has already been ${reqRow.status} and cannot be approved again.`
      };
    }

    const agent = userMap.get(Number(reqRow.delivery_agent_id));
    if (!agent || !agent.active) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Delivery agent account is inactive." };
    }

    const reqCode = reqRow.request_code || `TRQ-${String(reqRow.id).padStart(4, "0")}`;

    const rawNextFull =
      payload && payload.nextFullDispatched !== undefined && payload.nextFullDispatched !== ""
        ? payload.nextFullDispatched
        : reqRow.approved_next_full !== null && reqRow.approved_next_full !== undefined
          ? reqRow.approved_next_full
          : reqRow.requested_next_full;
    const finalNextFull = parsePositiveInt(rawNextFull);
    if (finalNextFull === null) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Approved full cylinders taken must be a whole number greater than 0." };
    }

    const baseEmpty =
      reqRow.approved_prev_empty_returned !== null && reqRow.approved_prev_empty_returned !== undefined
        ? reqRow.approved_prev_empty_returned
        : reqRow.requested_prev_empty_returned;
    const baseFullUndeliv =
      reqRow.approved_prev_full_undelivered !== null && reqRow.approved_prev_full_undelivered !== undefined
        ? reqRow.approved_prev_full_undelivered
        : reqRow.requested_prev_full_undelivered;

    const rawPrevEmpty =
      payload && payload.prevEmptyReturned !== undefined && payload.prevEmptyReturned !== ""
        ? payload.prevEmptyReturned
        : baseEmpty;
    const rawPrevFullUndeliv =
      payload && payload.prevFullReturnedUndelivered !== undefined && payload.prevFullReturnedUndelivered !== ""
        ? payload.prevFullReturnedUndelivered
        : baseFullUndeliv;

    const finalPrevEmpty =
      rawPrevEmpty !== null && rawPrevEmpty !== undefined ? parseNonNegativeInt(rawPrevEmpty) : null;
    const finalPrevFullUndeliv =
      rawPrevFullUndeliv !== null && rawPrevFullUndeliv !== undefined
        ? parseNonNegativeInt(rawPrevFullUndeliv)
        : null;

    if (
      (rawPrevEmpty !== null && rawPrevEmpty !== undefined && finalPrevEmpty === null) ||
      (rawPrevFullUndeliv !== null && rawPrevFullUndeliv !== undefined && finalPrevFullUndeliv === null)
    ) {
      await client.query("ROLLBACK");
      return { status: 400, error: "Brought-back empty and full quantities must be 0 or greater." };
    }

    const tripsRes = await client.query(
      "SELECT * FROM trips WHERE delivery_agent_id = $1 ORDER BY id DESC",
      [Number(agent.id)]
    );
    const pendingTrip = tripsRes.rows.find((t) => t.status === "pending");
    if (pendingTrip) {
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `${agent.name} has an unconfirmed pending dispatch (${pendingTrip.trip_code}). Confirm or cancel it first.`
      };
    }

    const openTrip = tripsRes.rows.find((t) => t.status === "open") || null;
    const now = new Date();
    const nowIso = now.toISOString();

    let closedTrip = null;
    if (openTrip) {
      if (finalPrevEmpty === null || finalPrevFullUndeliv === null) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `${agent.name} has open trip ${openTrip.trip_code}. Enter brought-back empty and full quantities to close it first.`
        };
      }
      if (finalPrevFullUndeliv > Number(openTrip.full_dispatched)) {
        await client.query("ROLLBACK");
        return {
          status: 400,
          error: `Full returned undelivered (${finalPrevFullUndeliv}) cannot exceed dispatched quantity (${openTrip.full_dispatched}).`
        };
      }

      const openCode = openTrip.trip_code || `T-${String(openTrip.id).padStart(4, "0")}`;
      const deliveredCount = Number(openTrip.full_dispatched) - finalPrevFullUndeliv;
      const isExc = finalPrevEmpty !== deliveredCount;
      const retStatus = isExc ? "returned_with_exception" : "returned";
      const excNote = isExc
        ? `Via ${reqCode}: delivered ${deliveredCount}, empties returned ${finalPrevEmpty}`
        : "";
      const durationMin = openTrip.dispatch_at
        ? Math.max(0, Math.round((now.getTime() - new Date(openTrip.dispatch_at).getTime()) / 60000))
        : 0;

      const auditCloseRow = await insertAuditLog(client, {
        actor,
        action: isExc ? "trip_return_exception" : "trip_return_confirmed",
        entity: openCode,
        oldValue: "open",
        newValue: `${retStatus} (${finalPrevFullUndeliv} full back, ${finalPrevEmpty} empties back · ${reqCode})`,
        summary: `${actor.name} closed trip ${openCode} while approving ${reqCode} for ${agent.name}.`
      });
      const closeAuditRef =
        auditCloseRow.entry_code || `AUD-${String(Number(auditCloseRow.id)).padStart(4, "0")}`;

      let returnFullEntryId = null;
      if (finalPrevFullUndeliv > 0) {
        const retFullEntry = await insertConfirmedLedgerEntryInTx(client, {
          movementType: "return_full_undelivered",
          fromCategory: "with_agents",
          toCategory: "full",
          quantity: finalPrevFullUndeliv,
          occurredAt: nowIso,
          relatedEmployeeId: Number(agent.id),
          relatedTripId: openCode,
          recordedBy: Number(actor.id),
          auditRef: closeAuditRef,
          notes: `Trip ${openCode} return via ${reqCode}`,
          idempotencyKey: `trq:${reqRow.id}:ret-full:${openTrip.id}`
        });
        returnFullEntryId = Number(retFullEntry.id);
      }

      let returnEmptyEntryId = null;
      if (finalPrevEmpty > 0) {
        const retEmptyEntry = await insertConfirmedLedgerEntryInTx(client, {
          movementType: "return_empty",
          fromCategory: "with_agents",
          toCategory: "empty",
          quantity: finalPrevEmpty,
          occurredAt: nowIso,
          relatedEmployeeId: Number(agent.id),
          relatedTripId: openCode,
          recordedBy: Number(actor.id),
          auditRef: closeAuditRef,
          notes: `Trip ${openCode} empties via ${reqCode}`,
          idempotencyKey: `trq:${reqRow.id}:ret-empty:${openTrip.id}`
        });
        returnEmptyEntryId = Number(retEmptyEntry.id);
      }

      const closeUpd = await client.query(
        `UPDATE trips
         SET status = $1,
             return_at = $2,
             empty_returned = $3,
             full_returned_undelivered = $4,
             delivered_count = $5,
             trip_duration_minutes = $6,
             return_recorded_by = $7,
             return_confirmation_status = 'confirmed',
             return_verification_method = 'agent_request_approved',
             return_manual_reason = $8,
             return_confirmed_by = $9,
             return_confirmed_at = $2,
             return_exception_note = $10,
             return_full_ledger_entry_id = $11,
             return_empty_ledger_entry_id = $12,
             return_idempotency_key = $13
         WHERE id = $14
         RETURNING *`,
        [
          retStatus,
          nowIso,
          finalPrevEmpty,
          finalPrevFullUndeliv,
          deliveredCount,
          durationMin,
          Number(agent.id),
          `Approved from agent request ${reqCode}`,
          Number(actor.id),
          excNote,
          returnFullEntryId,
          returnEmptyEntryId,
          `trq-ret:${reqRow.id}`,
          Number(openTrip.id)
        ]
      );
      closedTrip = closeUpd.rows[0];
    }

    // Now check godown full stock for the new dispatch (undelivered full returned above is already back in balances.full!)
    const balancesBeforeDispatch = await computeBalances(client);
    if (balancesBeforeDispatch.full < finalNextFull) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Only ${balancesBeforeDispatch.full} full cylinder(s) are available in the godown; cannot approve dispatch of ${finalNextFull}.`
      };
    }

    const tripIns = await client.query(
      `INSERT INTO trips (
         trip_code, delivery_agent_id, dispatch_at, full_dispatched, dispatch_recorded_by,
         dispatch_confirmation_status, dispatch_verification_method, dispatch_manual_reason,
         dispatch_confirmed_by, dispatch_confirmed_at, dispatch_idempotency_key, status
       )
       VALUES ('', $1, $2, $3, $4, 'confirmed', 'agent_request_approved', $5, $6, $2, $7, 'open')
       RETURNING *`,
      [
        Number(agent.id),
        nowIso,
        finalNextFull,
        Number(agent.id),
        `Approved from agent request ${reqCode}`,
        Number(actor.id),
        `trq-disp:${reqRow.id}`
      ]
    );
    let newTripRow = tripIns.rows[0];
    const newTripCode = newTripRow.trip_code || `T-${String(newTripRow.id).padStart(4, "0")}`;

    const wasEdited =
      finalNextFull !== Number(reqRow.requested_next_full) ||
      (reqRow.requested_prev_empty_returned !== null &&
        finalPrevEmpty !== Number(reqRow.requested_prev_empty_returned)) ||
      (reqRow.requested_prev_full_undelivered !== null &&
        finalPrevFullUndeliv !== Number(reqRow.requested_prev_full_undelivered));

    const reviewNote =
      payload && payload.reviewNote !== undefined
        ? String(payload.reviewNote || "").trim()
        : reqRow.review_note || "";

    const approveAudit = await insertAuditLog(client, {
      actor,
      action: wasEdited ? "trip_request_edited_and_approved" : "trip_request_approved",
      entity: reqCode,
      oldValue: `Requested: take ${reqRow.requested_next_full} full${
        reqRow.requested_prev_empty_returned !== null
          ? ` (return ${reqRow.requested_prev_empty_returned} empty, ${reqRow.requested_prev_full_undelivered} full)`
          : ""
      }`,
      newValue: `Approved -> ${newTripCode}: take ${finalNextFull} full${
        closedTrip ? `; closed ${closedTrip.trip_code}` : ""
      }${reviewNote ? ` · Note: ${reviewNote}` : ""}`,
      summary: `${actor.name} (${actor.role}) ${wasEdited ? "edited & approved" : "approved"} ${reqCode} for ${agent.name} -> ${newTripCode}.`
    });
    const dispAuditRef =
      approveAudit.entry_code || `AUD-${String(Number(approveAudit.id)).padStart(4, "0")}`;

    const dispLedger = await insertConfirmedLedgerEntryInTx(client, {
      movementType: "dispatch_out",
      fromCategory: "full",
      toCategory: "with_agents",
      quantity: finalNextFull,
      occurredAt: nowIso,
      relatedEmployeeId: Number(agent.id),
      relatedTripId: newTripCode,
      recordedBy: Number(actor.id),
      auditRef: dispAuditRef,
      notes: `Trip ${newTripCode} approved from ${reqCode}`,
      idempotencyKey: `trq:${reqRow.id}:disp`
    });

    // Attach dispatch_ledger_entry_id on newly created trip inside same tx
    try {
      await client.query("SELECT set_config('app.allow_trip_correction', 'on', true)");
    } catch (err) {
      if (!/not implemented|unsupported|unrecognized/i.test(err.message)) throw err;
    }
    const linkedTripRes = await client.query(
      "UPDATE trips SET dispatch_ledger_entry_id = $1 WHERE id = $2 RETURNING *",
      [Number(dispLedger.id), Number(newTripRow.id)]
    );
    newTripRow = linkedTripRes.rows[0] || newTripRow;

    const reqUpd = await client.query(
      `UPDATE trip_requests
       SET status = 'approved',
           approved_next_full = $1,
           approved_prev_empty_returned = $2,
           approved_prev_full_undelivered = $3,
           was_edited = $4,
           reviewed_by = $5,
           reviewed_at = NOW(),
           review_note = $6,
           closed_trip_id = $7,
           created_trip_id = $8
       WHERE id = $9 AND status = 'pending'
       RETURNING *`,
      [
        finalNextFull,
        finalPrevEmpty,
        finalPrevFullUndeliv,
        wasEdited,
        Number(actor.id),
        reviewNote,
        closedTrip ? Number(closedTrip.id) : null,
        Number(newTripRow.id),
        Number(reqRow.id)
      ]
    );

    const tripCodeMap = new Map();
    if (reqRow.closes_trip_id) {
      const c = tripsRes.rows.find((t) => Number(t.id) === Number(reqRow.closes_trip_id));
      if (c) tripCodeMap.set(Number(c.id), c.trip_code || `T-${String(c.id).padStart(4, "0")}`);
    }
    if (closedTrip) tripCodeMap.set(Number(closedTrip.id), closedTrip.trip_code || `T-${closedTrip.id}`);
    tripCodeMap.set(Number(newTripRow.id), newTripCode);

    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 200,
      request: formatTripRequestRow(reqUpd.rows[0], userMap, tripCodeMap),
      closedTrip: closedTrip ? formatTripRow(closedTrip, userMap) : null,
      createdTrip: formatTripRow(newTripRow, userMap),
      balances: updatedBalances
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

async function declineTripRequest(pool, idParam, payload, actor) {
  if (!REVIEW_ROLES.includes(actor.role)) {
    return {
      status: 403,
      error: "Only the godown manager or administrator can decline trip requests."
    };
  }

  const reviewNote = String((payload && (payload.reviewNote || payload.comment || payload.reason)) || "").trim();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const reqRow = await resolveTripRequestByParam(client, idParam);
    if (!reqRow) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Trip request was not found." };
    }
    if (reqRow.status !== "pending") {
      await client.query("ROLLBACK");
      return { status: 409, error: `Trip request has already been ${reqRow.status}.` };
    }

    const updRes = await client.query(
      `UPDATE trip_requests
       SET status = 'declined',
           reviewed_by = $1,
           reviewed_at = NOW(),
           review_note = $2
       WHERE id = $3 AND status = 'pending'
       RETURNING *`,
      [Number(actor.id), reviewNote, Number(reqRow.id)]
    );

    const reqCode = reqRow.request_code || `TRQ-${String(reqRow.id).padStart(4, "0")}`;
    const agent = userMap.get(Number(reqRow.delivery_agent_id));
    await insertAuditLog(client, {
      actor,
      action: "trip_request_declined",
      entity: reqCode,
      oldValue: `Pending (${agent ? agent.name : "Agent"} requested ${reqRow.requested_next_full} full)`,
      newValue: `Declined${reviewNote ? ` · Reason: ${reviewNote}` : ""}`,
      summary: `${actor.name} (${actor.role}) declined trip request ${reqCode} from ${agent ? agent.name : "Agent"}.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      request: formatTripRequestRow(updRes.rows[0], userMap, new Map())
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listTripRequests,
  createTripRequest,
  editPendingTripRequest,
  approveTripRequest,
  declineTripRequest
};
