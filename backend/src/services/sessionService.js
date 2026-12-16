const crypto = require("crypto");
const { formatDateOnly } = require("../utils/dateIst");

function hashSessionToken(rawToken, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(String(rawToken))
    .digest("hex");
}

async function createSession(pool, userId, secret, ttlMs, options = {}) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const sid = hashSessionToken(rawToken, secret);
  const expiresAt = new Date(Date.now() + ttlMs);
  const maxIdleMinutes =
    options.maxIdleMinutes && Number(options.maxIdleMinutes) > 0
      ? Number(options.maxIdleMinutes)
      : null;

  if (maxIdleMinutes !== null) {
    await pool.query(
      `INSERT INTO sessions (sid, user_id, expires_at, last_activity_at, max_idle_minutes)
       VALUES ($1, $2, $3, NOW(), $4)`,
      [sid, userId, expiresAt, maxIdleMinutes]
    );
  } else {
    await pool.query(
      `INSERT INTO sessions (sid, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [sid, userId, expiresAt]
    );
  }

  return { rawToken, expiresAt };
}

async function findSessionUser(pool, rawToken, secret) {
  if (!rawToken) {
    return null;
  }
  const sid = hashSessionToken(rawToken, secret);
  const result = await pool.query(
    `SELECT u.id, u.employee_code, u.name, u.username, u.role, u.phone, u.active, u.joined_date, u.created_at,
            s.last_activity_at, s.max_idle_minutes
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.sid = $1
       AND s.expires_at > NOW()
       AND u.active = TRUE`,
    [sid]
  );

  if (result.rows.length === 0) {
    return null;
  }

  const row = result.rows[0];
  if (row.max_idle_minutes && Number(row.max_idle_minutes) > 0 && row.last_activity_at) {
    const idleLimitMs = Number(row.max_idle_minutes) * 60 * 1000;
    const lastMs = new Date(row.last_activity_at).getTime();
    if (Date.now() - lastMs > idleLimitMs) {
      await pool.query("DELETE FROM sessions WHERE sid = $1", [sid]).catch(() => {});
      return null;
    }
    if (Date.now() - lastMs > 60 * 1000) {
      await pool.query("UPDATE sessions SET last_activity_at = NOW() WHERE sid = $1", [sid]).catch(() => {});
    }
  }

  return {
    id: row.id,
    dbId: row.id,
    employeeCode: row.employee_code,
    name: row.name,
    username: row.username,
    role: row.role,
    phone: row.phone || "",
    active: row.active,
    joinedDate: formatDateOnly(row.joined_date || row.created_at),
    createdAt: row.created_at
  };
}

async function deleteSession(pool, rawToken, secret) {
  if (!rawToken) {
    return;
  }
  const sid = hashSessionToken(rawToken, secret);
  await pool.query("DELETE FROM sessions WHERE sid = $1", [sid]);
}

async function deleteUserSessions(client, userId) {
  await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

module.exports = {
  hashSessionToken,
  createSession,
  findSessionUser,
  deleteSession,
  deleteUserSessions
};
