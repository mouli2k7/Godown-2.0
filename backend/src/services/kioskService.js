const crypto = require("crypto");
const { insertAuditLog } = require("./auditService");

const VALID_SCOPES = new Set(["attendance", "godown", "both"]);

function hashKioskToken(rawToken, secret) {
  return crypto
    .createHmac("sha256", secret || "hpg-kiosk-token")
    .update(String(rawToken))
    .digest("hex");
}

function formatKioskRow(row) {
  return {
    id: Number(row.id),
    deviceCode: row.device_code || `KIOSK-${String(Number(row.id)).padStart(4, "0")}`,
    deviceName: row.device_name,
    deviceScope: row.device_scope,
    active: Boolean(row.active),
    registeredBy: Number(row.registered_by),
    registeredByName: row.registered_by_name || null,
    registeredAt: row.registered_at,
    lastSeenAt: row.last_seen_at || null,
    revokedByName: row.revoked_by_name || null,
    revokedAt: row.revoked_at || null,
    revokedReason: row.revoked_reason || ""
  };
}

async function listKioskDevices(pool) {
  const res = await pool.query(
    `SELECT d.id, d.device_code, d.device_name, d.device_scope, d.active,
            d.registered_by, reg.name AS registered_by_name, d.registered_at,
            d.last_seen_at, rev.name AS revoked_by_name, d.revoked_at, d.revoked_reason
     FROM trusted_kiosk_devices d
     LEFT JOIN users reg ON reg.id = d.registered_by
     LEFT JOIN users rev ON rev.id = d.revoked_by
     ORDER BY d.active DESC, d.id DESC`
  );
  return res.rows.map(formatKioskRow);
}

async function registerKioskDevice(pool, { deviceName, deviceScope = "both" }, actor, secret) {
  const cleanName = String(deviceName || "").trim();
  const cleanScope = String(deviceScope || "both").trim().toLowerCase();
  if (!cleanName || cleanName.length < 3 || cleanName.length > 80) {
    return { status: 400, error: "Device name must be 3 to 80 characters." };
  }
  if (!VALID_SCOPES.has(cleanScope)) {
    return { status: 400, error: "Device scope must be attendance, godown, or both." };
  }

  const rawToken = `hpgk_${crypto.randomBytes(32).toString("hex")}`;
  const tokenHash = hashKioskToken(rawToken, secret);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const ins = await client.query(
      `INSERT INTO trusted_kiosk_devices (device_code, device_name, device_scope, token_hash, active, registered_by)
       VALUES ('', $1, $2, $3, TRUE, $4)
       RETURNING *`,
      [cleanName, cleanScope, tokenHash, Number(actor.id)]
    );
    const row = ins.rows[0];
    const code = row.device_code || `KIOSK-${String(Number(row.id)).padStart(4, "0")}`;

    await insertAuditLog(client, {
      actor,
      action: "kiosk_device_registered",
      entity: code,
      oldValue: "None",
      newValue: `${cleanName} (${cleanScope})`,
      summary: `${actor.name} registered trusted kiosk device ${code}: ${cleanName} [${cleanScope}].`
    });

    await client.query("COMMIT");
    return {
      status: 201,
      device: formatKioskRow({ ...row, registered_by_name: actor.name }),
      rawToken
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function revokeKioskDevice(pool, idParam, reason, actor) {
  const cleanReason = String(reason || "").trim() || "Revoked by administrator";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lookup = await client.query(
      /^\d+$/.test(String(idParam).trim())
        ? "SELECT * FROM trusted_kiosk_devices WHERE id = $1"
        : "SELECT * FROM trusted_kiosk_devices WHERE LOWER(device_code) = LOWER($1)",
      [/^\d+$/.test(String(idParam).trim()) ? Number(idParam) : String(idParam).trim()]
    );

    if (lookup.rows.length === 0) {
      await client.query("ROLLBACK");
      return { status: 404, error: "Trusted kiosk device was not found." };
    }
    const existing = lookup.rows[0];
    const code = existing.device_code || `KIOSK-${String(Number(existing.id)).padStart(4, "0")}`;
    if (!existing.active) {
      await client.query("ROLLBACK");
      return { status: 409, error: `Kiosk device ${code} is already revoked.` };
    }

    const upd = await client.query(
      `UPDATE trusted_kiosk_devices
       SET active = FALSE, revoked_by = $1, revoked_at = NOW(), revoked_reason = $2
       WHERE id = $3
       RETURNING *`,
      [Number(actor.id), cleanReason, Number(existing.id)]
    );

    await insertAuditLog(client, {
      actor,
      action: "kiosk_device_revoked",
      entity: code,
      oldValue: `Active (${existing.device_name})`,
      newValue: `Revoked (${cleanReason})`,
      summary: `${actor.name} revoked trusted kiosk device ${code} (${existing.device_name}): ${cleanReason}.`
    });

    await client.query("COMMIT");
    return {
      status: 200,
      device: formatKioskRow({ ...upd.rows[0], revoked_by_name: actor.name })
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function authenticateKioskToken(pool, rawToken, requiredScope, secret) {
  if (!rawToken) return null;
  const tokenHash = hashKioskToken(rawToken, secret);
  const res = await pool.query(
    `SELECT * FROM trusted_kiosk_devices
     WHERE token_hash = $1 AND active = TRUE
     LIMIT 1`,
    [tokenHash]
  );
  if (res.rows.length === 0) {
    return null;
  }
  const device = res.rows[0];
  if (requiredScope && device.device_scope !== "both" && device.device_scope !== requiredScope) {
    return { wrongScope: true, device: formatKioskRow(device) };
  }
  await pool.query(
    "UPDATE trusted_kiosk_devices SET last_seen_at = NOW() WHERE id = $1",
    [Number(device.id)]
  );
  return { wrongScope: false, device: formatKioskRow(device) };
}

module.exports = {
  hashKioskToken,
  listKioskDevices,
  registerKioskDevice,
  revokeKioskDevice,
  authenticateKioskToken
};
