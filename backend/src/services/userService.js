const { formatDateOnly } = require("../utils/dateIst");

function makeInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function toSafeUser(row) {
  const joinedRaw = row.joined_date || row.joinedDate || row.created_at || row.createdAt;
  return {
    id: row.employee_code || row.employeeCode,
    dbId: row.id,
    employeeCode: row.employee_code || row.employeeCode,
    name: row.name,
    initials: makeInitials(row.name),
    username: row.username,
    role: row.role,
    phone: row.phone || "",
    active: row.active,
    joinedDate: formatDateOnly(joinedRaw),
    createdAt: row.created_at || row.createdAt
  };
}

const USER_SELECT_COLS = `id, employee_code, name, username, password_hash, role, phone, active, joined_date, created_at`;
const SAFE_USER_SELECT_COLS = `id, employee_code, name, username, role, phone, active, joined_date, created_at`;

async function findUserByParam(client, idParam) {
  const raw = String(idParam || "").trim();
  if (/^\d+$/.test(raw)) {
    const byId = await client.query(
      `SELECT ${USER_SELECT_COLS} FROM users WHERE id = $1`,
      [Number(raw)]
    );
    if (byId.rows.length > 0) return byId.rows[0];
  }
  const byCode = await client.query(
    `SELECT ${USER_SELECT_COLS} FROM users WHERE LOWER(employee_code) = LOWER($1)`,
    [raw]
  );
  return byCode.rows[0] || null;
}

module.exports = {
  makeInitials,
  toSafeUser,
  USER_SELECT_COLS,
  SAFE_USER_SELECT_COLS,
  findUserByParam
};
