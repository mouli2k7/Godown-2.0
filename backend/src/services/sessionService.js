const crypto = require("crypto");
const { formatDateOnly } = require("../utils/dateIst");

function hashSessionToken(rawToken, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(String(rawToken))
    .digest("hex");
}

async function createSession(pool, userId, secret, ttlMs) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const sid = hashSessionToken(rawToken, secret);
  const expiresAt = new Date(Date.now() + ttlMs);

  await pool.query(
    `INSERT INTO sessions (sid, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [sid, userId, expiresAt]
  );

  return { rawToken, expiresAt };
}

async function findSessionUser(pool, rawToken, secret) {
  if (!rawToken) {
    return null;
  }
  const sid = hashSessionToken(rawToken, secret);
  const result = await pool.query(
    `SELECT u.id, u.employee_code, u.name, u.username, u.role, u.phone, u.active, u.joined_date, u.created_at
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
