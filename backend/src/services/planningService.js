const { insertAuditLog } = require("./auditService");
const { getIstDateString, formatDateOnly, getIstDayUtcBounds } = require("../utils/dateIst");
const {
  CATEGORY_LABELS,
  acquireAdvisoryLock,
  loadUserMap,
  computeBalances,
  insertConfirmedLedgerEntryInTx,
  formatLedgerRow,
  parsePositiveInt,
  parseNonNegativeInt
} = require("./stockService");

function getTomorrowIstDate() {
  return getIstDateString(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

function formatOrderRow(row, userMap) {
  const creator = row.created_by ? userMap.get(Number(row.created_by)) : null;
  const updater = row.updated_by ? userMap.get(Number(row.updated_by)) : null;
  const numericId = Number(row.id);
  return {
    id: numericId,
    orderCode: row.order_code || `ORD-${String(numericId).padStart(4, "0")}`,
    targetDate: formatDateOnly(row.target_date),
    fullQuantity: Number(row.full_quantity),
    status: row.status,
    notes: row.notes || "",
    createdByName: creator ? creator.name : "Admin",
    createdAt: row.created_at,
    updatedByName: updater ? updater.name : null,
    updatedAt: row.updated_at || null
  };
}

function formatIncomingRow(row, userMap, ledgerMap) {
  const creator = row.created_by ? userMap.get(Number(row.created_by)) : null;
  const confirmer = row.confirmed_by ? userMap.get(Number(row.confirmed_by)) : null;
  const receiver = row.received_by ? userMap.get(Number(row.received_by)) : null;
  const ledger = row.received_ledger_entry_id
    ? ledgerMap.get(Number(row.received_ledger_entry_id))
    : null;
  const numericId = Number(row.id);
  const expectedQuantity = Number(row.full_quantity);
  const receivedQuantity =
    row.received_quantity !== null && row.received_quantity !== undefined
      ? Number(row.received_quantity)
      : row.status === "received"
        ? expectedQuantity
        : null;
  const quantityVariance = receivedQuantity !== null ? receivedQuantity - expectedQuantity : null;
  return {
    id: numericId,
    incomingCode: row.incoming_code || `INC-${String(numericId).padStart(4, "0")}`,
    expectedDate: formatDateOnly(row.expected_date),
    fullQuantity: expectedQuantity,
    receivedQuantity,
    quantityVariance,
    status: row.status,
    movementType: row.movement_type || "plant_full_receipt",
    notes: row.notes || "",
    createdByName: creator ? creator.name : "Admin",
    createdAt: row.created_at,
    confirmedByName: confirmer ? confirmer.name : null,
    confirmedAt: row.confirmed_at || null,
    receivedLedgerEntryId: row.received_ledger_entry_id
      ? Number(row.received_ledger_entry_id)
      : null,
    receivedTransactionId: ledger ? ledger.transaction_id : null,
    receivedByName: receiver ? receiver.name : null,
    receivedAt: row.received_at || null
  };
}

function computePlanningSummary(balances, orders, incoming, safetyBuffer) {
  const availableFull = Number(balances.full || 0);
  const pendingOrders = orders.filter((o) => o.status === "pending");
  const pendingOrdersCount = pendingOrders.length;
  const pendingDemand = pendingOrders.reduce((sum, o) => sum + Number(o.fullQuantity || 0), 0);

  const confirmedIncomingRows = incoming.filter((i) => i.status === "confirmed");
  const expectedIncomingRows = incoming.filter((i) => i.status === "expected");

  const confirmedIncoming = confirmedIncomingRows.reduce(
    (sum, i) => sum + Number(i.fullQuantity || 0),
    0
  );
  const expectedIncoming = expectedIncomingRows.reduce(
    (sum, i) => sum + Number(i.fullQuantity || 0),
    0
  );

  const buffer = Number(safetyBuffer || 0);
  const guaranteedSupply = availableFull + confirmedIncoming;
  const projectedBalance = guaranteedSupply - pendingDemand;
  const netAfterBuffer = projectedBalance - buffer;
  const isReady = netAfterBuffer >= 0;
  const additionalNeeded = netAfterBuffer < 0 ? Math.abs(netAfterBuffer) : 0;

  return {
    availableFull,
    atFillingPlant: Number(balances.at_filling_plant || 0),
    emptyAtGodown: Number(balances.empty || 0),
    pendingOrdersCount,
    pendingDemand,
    confirmedIncomingCount: confirmedIncomingRows.length,
    confirmedIncoming,
    expectedIncomingCount: expectedIncomingRows.length,
    expectedIncoming,
    safetyBuffer: buffer,
    guaranteedSupply,
    projectedBalance,
    netAfterBuffer,
    isReady,
    additionalNeeded
  };
}

async function resolveOrderByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT * FROM pending_orders WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query("SELECT * FROM pending_orders WHERE LOWER(order_code) = LOWER($1) LIMIT 1", [raw]);
  return res.rows[0] || null;
}

async function resolveIncomingByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (!raw) return null;
  const isNumeric = /^\d+$/.test(raw);
  const res = isNumeric
    ? await client.query("SELECT * FROM incoming_stock WHERE id = $1 LIMIT 1", [Number(raw)])
    : await client.query("SELECT * FROM incoming_stock WHERE LOWER(incoming_code) = LOWER($1) LIMIT 1", [raw]);
  return res.rows[0] || null;
}

async function listOpenIncomingMinimal(pool, movementTypeParam) {
  const mt = movementTypeParam ? String(movementTypeParam).trim() : "";
  if (mt && !["plant_full_receipt", "plant_refill_return"].includes(mt)) {
    return { status: 400, error: "Movement type must be plant_full_receipt or plant_refill_return." };
  }

  const res = await pool.query(
    `SELECT id, incoming_code, expected_date, full_quantity, movement_type, status
     FROM incoming_stock
     WHERE status IN ('expected', 'confirmed')
     ORDER BY expected_date ASC, id ASC`
  );

  const entries = res.rows
    .filter((r) => !mt || (r.movement_type || "plant_full_receipt") === mt)
    .map((r) => ({
      id: Number(r.id),
      incomingCode: r.incoming_code || `INC-${String(Number(r.id)).padStart(4, "0")}`,
      expectedDate: formatDateOnly(r.expected_date),
      fullQuantity: Number(r.full_quantity),
      movementType: r.movement_type || "plant_full_receipt"
    }));

  return { status: 200, entries };
}

async function getPlanningOverview(pool) {
  const { dateStr: todayIst, startIso: todayStartIso, endIso: todayEndIso } = getIstDayUtcBounds();

  let balances;
  let ordersRes;
  let incomingRes;
  let settingsRes;
  let userMap;

  try {
    const [balSetRes, ord, inc, uMap] = await Promise.all([
      pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN to_category='full' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='full' THEN quantity ELSE 0 END), 0)::int AS full,
           COALESCE(SUM(CASE WHEN to_category='empty' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='empty' THEN quantity ELSE 0 END), 0)::int AS empty,
           COALESCE(SUM(CASE WHEN to_category='damaged' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='damaged' THEN quantity ELSE 0 END), 0)::int AS damaged,
           COALESCE(SUM(CASE WHEN to_category='missing_disputed' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='missing_disputed' THEN quantity ELSE 0 END), 0)::int AS missing_disputed,
           COALESCE(SUM(CASE WHEN to_category='at_filling_plant' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='at_filling_plant' THEN quantity ELSE 0 END), 0)::int AS at_filling_plant,
           COALESCE(SUM(CASE WHEN to_category='with_agents' THEN quantity ELSE 0 END) - SUM(CASE WHEN from_category='with_agents' THEN quantity ELSE 0 END), 0)::int AS with_agents,
           (SELECT safety_buffer_full FROM planning_settings WHERE id = 1 LIMIT 1) AS safety_buffer_full,
           (SELECT updated_at FROM planning_settings WHERE id = 1 LIMIT 1) AS settings_updated_at
         FROM stock_ledger_entries
         WHERE confirmation_status = 'confirmed'`
      ),
      pool.query(
        `SELECT id, order_code, target_date, full_quantity, status, notes, created_by, created_at, updated_by, updated_at
         FROM pending_orders
         ORDER BY target_date ASC, id DESC
         LIMIT 200`
      ),
      pool.query(
        `SELECT id, incoming_code, expected_date, full_quantity, received_quantity, status, movement_type,
                notes, created_by, created_at, confirmed_by, confirmed_at, received_ledger_entry_id,
                received_by, received_at
         FROM incoming_stock
         ORDER BY expected_date ASC, id DESC
         LIMIT 200`
      ),
      loadUserMap(pool)
    ]);

    const r0 = balSetRes.rows[0];
    if (
      r0 &&
      Object.prototype.hasOwnProperty.call(r0, "full") &&
      Object.prototype.hasOwnProperty.call(r0, "safety_buffer_full")
    ) {
      balances = {
        full: Number(r0.full || 0),
        empty: Number(r0.empty || 0),
        damaged: Number(r0.damaged || 0),
        missing_disputed: Number(r0.missing_disputed || 0),
        at_filling_plant: Number(r0.at_filling_plant || 0),
        with_agents: Number(r0.with_agents || 0)
      };
      settingsRes = {
        rows: [{ safety_buffer_full: r0.safety_buffer_full, updated_at: r0.settings_updated_at }]
      };
      ordersRes = ord;
      incomingRes = inc;
      userMap = uMap;
    }
  } catch (err) {
    if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
      throw err;
    }
  }

  let ledgerRes;
  if (!balances) {
    [balances, ordersRes, incomingRes, settingsRes, ledgerRes, userMap] = await Promise.all([
      computeBalances(pool),
      pool.query("SELECT * FROM pending_orders ORDER BY target_date ASC, id DESC"),
      pool.query("SELECT * FROM incoming_stock ORDER BY expected_date ASC, id DESC"),
      pool.query("SELECT id, safety_buffer_full, updated_by, updated_at FROM planning_settings WHERE id = 1 LIMIT 1"),
      pool.query(
        `SELECT id, transaction_id, movement_type, to_category, quantity, occurred_at, confirmation_status, entry_kind, reverses_entry_id
         FROM stock_ledger_entries`
      ),
      loadUserMap(pool)
    ]);
  } else {
    const linkedIds = Array.from(
      new Set(
        incomingRes.rows
          .map((r) => (r.received_ledger_entry_id ? Number(r.received_ledger_entry_id) : null))
          .filter(Boolean)
      )
    );
    const hasOpenIncoming = incomingRes.rows.some(
      (i) =>
        ["expected", "confirmed"].includes(i.status) &&
        ["plant_full_receipt", "plant_refill_return"].includes(i.movement_type || "plant_full_receipt")
    );
    if (linkedIds.length === 0 && !hasOpenIncoming) {
      ledgerRes = { rows: [] };
    } else {
      try {
        ledgerRes = await pool.query(
          `SELECT id, transaction_id, movement_type, to_category, quantity, occurred_at, confirmation_status, entry_kind, reverses_entry_id
           FROM stock_ledger_entries
           WHERE ($1::int[] IS NOT NULL AND id = ANY($1::int[]))
              OR (
                confirmation_status = 'confirmed'
                AND (
                  (occurred_at >= $2::timestamptz AND occurred_at < $3::timestamptz AND movement_type IN ('plant_full_receipt', 'plant_refill_return'))
                  OR (entry_kind = 'reversal' AND reverses_entry_id IS NOT NULL)
                )
              )`,
          [linkedIds.length > 0 ? linkedIds : null, todayStartIso, todayEndIso]
        );
      } catch (err) {
        if (!/(Unsupported query|Unhandled.*SQL)/i.test(String(err && err.message))) {
          throw err;
        }
        ledgerRes = await pool.query(
          `SELECT id, transaction_id, movement_type, to_category, quantity, occurred_at, confirmation_status, entry_kind, reverses_entry_id
           FROM stock_ledger_entries`
        );
      }
    }
  }

  const ledgerMap = new Map();
  const reversedIds = new Set();
  for (const l of ledgerRes.rows) {
    ledgerMap.set(Number(l.id), l);
    if (l.entry_kind === "reversal" && l.reverses_entry_id) {
      reversedIds.add(Number(l.reverses_entry_id));
    }
  }

  const orders = ordersRes.rows.map((r) => formatOrderRow(r, userMap));
  const incoming = incomingRes.rows.map((r) => formatIncomingRow(r, userMap, ledgerMap));
  const safetyBuffer = settingsRes.rows[0] ? Number(settingsRes.rows[0].safety_buffer_full || 0) : 0;
  const summary = computePlanningSummary(balances, orders, incoming, safetyBuffer);

  // Check if today's ledger has plant receipts not linked to any incoming entry while open entries of that type exist.
  const linkedLedgerIds = new Set(
    incomingRes.rows
      .map((r) => (r.received_ledger_entry_id ? Number(r.received_ledger_entry_id) : null))
      .filter(Boolean)
  );
  const openIncomingByType = {
    plant_full_receipt: incoming.filter((i) => ["expected", "confirmed"].includes(i.status) && i.movementType === "plant_full_receipt"),
    plant_refill_return: incoming.filter((i) => ["expected", "confirmed"].includes(i.status) && i.movementType === "plant_refill_return")
  };

  const unlinkedReceiptWarnings = [];
  for (const mt of ["plant_full_receipt", "plant_refill_return"]) {
    const openRows = openIncomingByType[mt];
    if (openRows.length === 0) continue;

    const unlinkedToday = ledgerRes.rows.filter(
      (l) =>
        l.confirmation_status === "confirmed" &&
        l.entry_kind !== "reversal" &&
        !reversedIds.has(Number(l.id)) &&
        l.movement_type === mt &&
        l.to_category === "full" &&
        getIstDateString(l.occurred_at) === todayIst &&
        !linkedLedgerIds.has(Number(l.id))
    );

    if (unlinkedToday.length > 0) {
      const openQty = openRows.reduce((s, r) => s + Number(r.fullQuantity || 0), 0);
      unlinkedReceiptWarnings.push({
        movementType: mt,
        movementLabel: mt === "plant_full_receipt" ? "New full receipt from plant" : "Returned from refilling",
        unlinkedCount: unlinkedToday.length,
        unlinkedEntries: unlinkedToday.map((u) => ({
          id: Number(u.id),
          transactionId: u.transaction_id,
          quantity: Number(u.quantity),
          occurredAt: u.occurred_at
        })),
        openIncomingCount: openRows.length,
        openIncomingCodes: openRows.map((o) => o.incomingCode),
        openIncomingQuantity: openQty,
        message: `Today's ledger has ${unlinkedToday.length} unlinked ${
          mt === "plant_full_receipt" ? "new plant full receipt(s)" : "plant refill return(s)"
        } while ${openRows.length} open incoming entry/entries (${openRows.map((o) => o.incomingCode).join(", ")}, ${openQty} full) still exist. Verify so the same cylinders are not counted twice.`
      });
    }
  }

  return {
    status: 200,
    defaultTargetDate: getTomorrowIstDate(),
    summary,
    orders,
    incoming,
    unlinkedReceiptWarnings,
    settings: {
      safetyBufferFull: safetyBuffer,
      updatedAt: settingsRes.rows[0] ? settingsRes.rows[0].updated_at : null
    }
  };
}

async function createPendingOrder(pool, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can manage stock planning." };
  }

  const fullQuantity = parsePositiveInt(payload.fullQuantity);
  if (fullQuantity === null) {
    return { status: 400, error: "Full cylinder quantity must be a whole number greater than 0." };
  }

  const targetDate = payload.targetDate ? String(payload.targetDate).trim() : getTomorrowIstDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return { status: 400, error: "Target date must be formatted as YYYY-MM-DD." };
  }

  const statusVal = payload.status ? String(payload.status).trim() : "pending";
  if (!["pending", "fulfilled", "cancelled"].includes(statusVal)) {
    return { status: 400, error: "Order status must be pending, fulfilled, or cancelled." };
  }

  const notes = String(payload.notes || "").trim();
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30601);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const existing = await client.query(
        "SELECT * FROM pending_orders WHERE idempotency_key = $1 LIMIT 1",
        [idempotencyKey]
      );
      if (existing.rows.length > 0) {
        await client.query("COMMIT");
        return { status: 200, duplicate: true, order: formatOrderRow(existing.rows[0], userMap) };
      }
    }

    const insRes = await client.query(
      `INSERT INTO pending_orders (order_code, target_date, full_quantity, status, notes, created_by, idempotency_key)
       VALUES ('', $1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [targetDate, fullQuantity, statusVal, notes, Number(actor.id), idempotencyKey]
    );
    const row = insRes.rows[0];
    const orderCode = row.order_code || `ORD-${String(row.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "pending_order_created",
      entity: orderCode,
      oldValue: "None",
      newValue: `${fullQuantity} full for ${targetDate} (${statusVal})`,
      summary: `${actor.name} added next-day order ${orderCode} for ${fullQuantity} full cylinder(s).`
    });

    await client.query("COMMIT");
    return { status: 201, duplicate: false, order: formatOrderRow(row, userMap) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function updatePendingOrderStatus(pool, idParam, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can update planning orders." };
  }

  const nextStatus = String(payload.status || "").trim();
  if (!["pending", "fulfilled", "cancelled"].includes(nextStatus)) {
    return { status: 400, error: "Order status must be pending, fulfilled, or cancelled." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const existing = await resolveOrderByParam(client, idParam);
    if (!existing) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Pending order was not found." };
    }

    const updRes = await client.query(
      `UPDATE pending_orders
       SET status = $1,
           updated_by = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [nextStatus, Number(actor.id), Number(existing.id)]
    );
    const row = updRes.rows[0];
    const orderCode = row.order_code || `ORD-${String(row.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "pending_order_updated",
      entity: orderCode,
      oldValue: existing.status,
      newValue: nextStatus,
      summary: `${actor.name} marked order ${orderCode} (${row.full_quantity} full) as ${nextStatus}.`
    });

    await client.query("COMMIT");
    return { status: 200, order: formatOrderRow(row, userMap) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function createIncomingStock(pool, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can manage incoming plant stock." };
  }

  const fullQuantity = parsePositiveInt(payload.fullQuantity);
  if (fullQuantity === null) {
    return { status: 400, error: "Full cylinder quantity must be a whole number greater than 0." };
  }

  const expectedDate = payload.expectedDate ? String(payload.expectedDate).trim() : getTomorrowIstDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) {
    return { status: 400, error: "Expected date must be formatted as YYYY-MM-DD." };
  }

  const statusVal = payload.status ? String(payload.status).trim() : "expected";
  if (!["expected", "confirmed"].includes(statusVal)) {
    return { status: 400, error: "Incoming stock status must be expected or confirmed." };
  }

  const movementType = payload.movementType ? String(payload.movementType).trim() : "plant_full_receipt";
  if (!["plant_full_receipt", "plant_refill_return"].includes(movementType)) {
    return { status: 400, error: "Receipt movement type must be plant_full_receipt or plant_refill_return." };
  }

  const notes = String(payload.notes || "").trim();
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30602);

    const userMap = await loadUserMap(client);

    if (idempotencyKey) {
      const existing = await client.query(
        "SELECT * FROM incoming_stock WHERE idempotency_key = $1 LIMIT 1",
        [idempotencyKey]
      );
      if (existing.rows.length > 0) {
        await client.query("COMMIT");
        return {
          status: 200,
          duplicate: true,
          incoming: formatIncomingRow(existing.rows[0], userMap, new Map())
        };
      }
    }

    const insRes = await client.query(
      `INSERT INTO incoming_stock (
         incoming_code, expected_date, full_quantity, status, movement_type,
         notes, created_by, confirmed_by, confirmed_at, idempotency_key
       )
       VALUES ('', $1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        expectedDate,
        fullQuantity,
        statusVal,
        movementType,
        notes,
        Number(actor.id),
        statusVal === "confirmed" ? Number(actor.id) : null,
        statusVal === "confirmed" ? new Date().toISOString() : null,
        idempotencyKey
      ]
    );
    const row = insRes.rows[0];
    const incomingCode = row.incoming_code || `INC-${String(row.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "incoming_stock_recorded",
      entity: incomingCode,
      oldValue: "None",
      newValue: `${fullQuantity} full for ${expectedDate} (${statusVal})`,
      summary: `${actor.name} added ${statusVal} plant incoming entry ${incomingCode} for ${fullQuantity} full cylinder(s).`
    });

    await client.query("COMMIT");
    return {
      status: 201,
      duplicate: false,
      incoming: formatIncomingRow(row, userMap, new Map())
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function confirmIncomingStock(pool, idParam, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can confirm incoming plant stock." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const existing = await resolveIncomingByParam(client, idParam);
    if (!existing) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Incoming stock entry was not found." };
    }
    if (existing.status !== "expected") {
      await client.query("ROLLBACK");
      return { status: 400, error: `Cannot confirm entry that is currently ${existing.status}.` };
    }

    const updRes = await client.query(
      `UPDATE incoming_stock
       SET status = 'confirmed',
           confirmed_by = $1,
           confirmed_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [Number(actor.id), Number(existing.id)]
    );
    const row = updRes.rows[0];
    const incomingCode = row.incoming_code || `INC-${String(row.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "incoming_stock_confirmed",
      entity: incomingCode,
      oldValue: "expected",
      newValue: "confirmed",
      summary: `${actor.name} confirmed plant incoming ${incomingCode} (${row.full_quantity} full).`
    });

    await client.query("COMMIT");
    return { status: 200, incoming: formatIncomingRow(row, userMap, new Map()) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function cancelIncomingStock(pool, idParam, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can cancel incoming plant stock." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userMap = await loadUserMap(client);
    const existing = await resolveIncomingByParam(client, idParam);
    if (!existing) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Incoming stock entry was not found." };
    }
    if (!["expected", "confirmed"].includes(existing.status)) {
      await client.query("ROLLBACK");
      return { status: 400, error: `Cannot cancel entry that is already ${existing.status}.` };
    }

    const updRes = await client.query(
      `UPDATE incoming_stock
       SET status = 'cancelled'
       WHERE id = $1
       RETURNING *`,
      [Number(existing.id)]
    );
    const row = updRes.rows[0];
    const incomingCode = row.incoming_code || `INC-${String(row.id).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "incoming_stock_cancelled",
      entity: incomingCode,
      oldValue: existing.status,
      newValue: "cancelled",
      summary: `${actor.name} cancelled incoming entry ${incomingCode}.`
    });

    await client.query("COMMIT");
    return { status: 200, incoming: formatIncomingRow(row, userMap, new Map()) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function receiveIncomingStock(pool, idParam, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can mark incoming stock received." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquireAdvisoryLock(client, 30603);

    const userMap = await loadUserMap(client);
    const existing = await resolveIncomingByParam(client, idParam);
    if (!existing) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Incoming stock entry was not found." };
    }

    if (existing.status === "received" || existing.status === "cancelled") {
      await client.query("ROLLBACK");
      return {
        status: 409,
        error: `This incoming shipment is already ${existing.status} and cannot be received or linked again.`
      };
    }

    const incomingCode = existing.incoming_code || `INC-${String(existing.id).padStart(4, "0")}`;
    const movementType =
      payload && payload.movementType && ["plant_full_receipt", "plant_refill_return"].includes(payload.movementType)
        ? payload.movementType
        : existing.movement_type || "plant_full_receipt";
    const fromCategory = movementType === "plant_refill_return" ? "at_filling_plant" : null;
    const toCategory = "full";
    const qty = Number(existing.full_quantity);

    const balancesBefore = await computeBalances(client);
    if (fromCategory && balancesBefore[fromCategory] - qty < 0) {
      await client.query("ROLLBACK");
      return {
        status: 400,
        error: `Cannot receive as plant refill return: ${CATEGORY_LABELS[fromCategory]} has only ${balancesBefore[fromCategory]} cylinder(s). Record empty cylinders sent to the plant first or receive as new plant stock.`
      };
    }

    const auditRow = await insertAuditLog(client, {
      actor,
      action: "incoming_stock_received",
      entity: incomingCode,
      oldValue: `${existing.status} (${qty} full)`,
      newValue: `received and posted to stock ledger (+${qty} full)`,
      summary: `${actor.name} received plant incoming ${incomingCode} (${qty} full) into the stock ledger.`
    });
    const auditRef = auditRow.entry_code || `AUD-${String(Number(auditRow.id)).padStart(4, "0")}`;

    const ledgerEntryRow = await insertConfirmedLedgerEntryInTx(client, {
      movementType,
      fromCategory,
      toCategory,
      quantity: qty,
      occurredAt: new Date(),
      recordedBy: Number(actor.id),
      auditRef,
      notes: `${incomingCode} arrived at godown${existing.notes ? `: ${existing.notes}` : ""}`,
      idempotencyKey: `incoming-receive:${existing.id}`
    });

    const updRes = await client.query(
      `UPDATE incoming_stock
       SET status = 'received',
           received_ledger_entry_id = $1,
           received_quantity = $2,
           received_by = $3,
           received_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [Number(ledgerEntryRow.id), qty, Number(actor.id), Number(existing.id)]
    );

    const ledgerMap = new Map([[Number(ledgerEntryRow.id), ledgerEntryRow]]);
    const updatedBalances = await computeBalances(client);
    await client.query("COMMIT");

    return {
      status: 200,
      incoming: formatIncomingRow(updRes.rows[0], userMap, ledgerMap),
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

async function updatePlanningSettings(pool, payload, actor) {
  if (actor.role !== "admin") {
    return { status: 403, error: "Only the administrator can change planning settings." };
  }

  const safetyBufferFull = parseNonNegativeInt(payload.safetyBufferFull);
  if (safetyBufferFull === null) {
    return { status: 400, error: "Safety buffer must be a whole number (0 or greater)." };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const prevRes = await client.query(
      "SELECT safety_buffer_full FROM planning_settings WHERE id = 1 LIMIT 1"
    );
    const oldVal = prevRes.rows[0] ? Number(prevRes.rows[0].safety_buffer_full || 0) : 0;

    const updRes = await client.query(
      `INSERT INTO planning_settings (id, safety_buffer_full, updated_by, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE
         SET safety_buffer_full = EXCLUDED.safety_buffer_full,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING id, safety_buffer_full, updated_by, updated_at`,
      [safetyBufferFull, Number(actor.id)]
    );

    await insertAuditLog(client, {
      actor,
      action: "planning_buffer_updated",
      entity: "PLANNING-SETTINGS",
      oldValue: `Safety buffer: ${oldVal}`,
      newValue: `Safety buffer: ${safetyBufferFull}`,
      summary: `${actor.name} updated next-day full cylinder safety buffer from ${oldVal} to ${safetyBufferFull}.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      settings: {
        safetyBufferFull: Number(updRes.rows[0].safety_buffer_full),
        updatedAt: updRes.rows[0].updated_at
      }
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listOpenIncomingMinimal,
  getPlanningOverview,
  createPendingOrder,
  updatePendingOrderStatus,
  createIncomingStock,
  confirmIncomingStock,
  cancelIncomingStock,
  receiveIncomingStock,
  updatePlanningSettings
};
