const crypto = require("crypto");
const { formatDateOnly } = require("../utils/dateIst");
const { isMissingProfileSchemaOrMockErr } = require("./profileService");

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

  // Prune expired sessions opportunistically (fail-open for test mocks without matching regex)
  await pool.query("DELETE FROM sessions WHERE expires_at <= NOW()").catch(() => {});

  return { rawToken, expiresAt };
}

async function findSessionUser(pool, rawToken, secret, rawPortalToken = "", options = {}) {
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

  const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
  if (!findSessionUser._touchCache) {
    findSessionUser._touchCache = new Map();
  }
  const touchCache = findSessionUser._touchCache;
  const row = result.rows[0];
  if (row.max_idle_minutes && Number(row.max_idle_minutes) > 0 && row.last_activity_at) {
    const idleLimitMs = Number(row.max_idle_minutes) * 60 * 1000;
    const lastMs = new Date(row.last_activity_at).getTime();
    const nowMs = Date.now();
    if (nowMs - lastMs > idleLimitMs) {
      touchCache.delete(sid);
      await pool.query("DELETE FROM sessions WHERE sid = $1", [sid]).catch(() => {});
      return null;
    }
    const lastTouchCached = touchCache.get(sid) || 0;
    if (nowMs - lastMs > SESSION_TOUCH_INTERVAL_MS && nowMs - lastTouchCached > SESSION_TOUCH_INTERVAL_MS) {
      if (touchCache.size >= 500) {
        touchCache.clear();
      }
      touchCache.set(sid, nowMs);
      await pool
        .query(
          "UPDATE sessions SET last_activity_at = NOW() WHERE sid = $1 AND (last_activity_at IS NULL OR last_activity_at < NOW() - INTERVAL '5 minutes')",
          [sid]
        )
        .catch(() => {});
    }
  }

  const adminUser = {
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

  if (row.role === "admin") {
    const cleanPortalToken = String(rawPortalToken || "").trim();
    if (cleanPortalToken) {
      try {
        const portalHash = hashSessionToken(cleanPortalToken, secret);
        const tabRes = await pool.query(
          `SELECT tu.id, tu.employee_code, tu.name, tu.username, tu.role, tu.phone, tu.active, tu.joined_date, tu.created_at
           FROM portal_tab_sessions pts
           JOIN users tu ON tu.id = pts.target_user_id
           WHERE pts.portal_token_hash = $1
             AND pts.sid = $2
             AND tu.active = TRUE`,
          [portalHash, sid]
        );
        if (tabRes.rows.length > 0) {
          const target = tabRes.rows[0];
          return {
            id: target.id,
            dbId: target.id,
            employeeCode: target.employee_code,
            name: target.name,
            username: target.username,
            role: target.role,
            phone: target.phone || "",
            active: target.active,
            joinedDate: formatDateOnly(target.joined_date || target.created_at),
            createdAt: target.created_at,
            impersonatedBy: {
              id: adminUser.id,
              dbId: adminUser.dbId,
              employeeCode: adminUser.employeeCode,
              name: adminUser.name,
              username: adminUser.username,
              role: adminUser.role,
              portalTabScoped: true
            }
          };
        }
      } catch (err) {
        if (!isMissingProfileSchemaOrMockErr(err)) {
          throw err;
        }
      }
    }

    if (options.checkPortalSwitch) {
      try {
        const switchRes = await pool.query(
          `SELECT tu.id, tu.employee_code, tu.name, tu.username, tu.role, tu.phone, tu.active, tu.joined_date, tu.created_at
           FROM session_portal_switches sps
           JOIN users tu ON tu.id = sps.target_user_id
           WHERE sps.sid = $1
             AND tu.active = TRUE`,
          [sid]
        );
        if (switchRes.rows.length > 0) {
          const target = switchRes.rows[0];
          return {
            id: target.id,
            dbId: target.id,
            employeeCode: target.employee_code,
            name: target.name,
            username: target.username,
            role: target.role,
            phone: target.phone || "",
            active: target.active,
            joinedDate: formatDateOnly(target.joined_date || target.created_at),
            createdAt: target.created_at,
            impersonatedBy: {
              id: adminUser.id,
              dbId: adminUser.dbId,
              employeeCode: adminUser.employeeCode,
              name: adminUser.name,
              username: adminUser.username,
              role: adminUser.role
            }
          };
        }
      } catch (err) {
        if (!isMissingProfileSchemaOrMockErr(err)) {
          throw err;
        }
      }
    }
  }

  return adminUser;
}

async function setPortalSwitch(pool, rawToken, secret, adminUserId, targetUserId) {
  const sid = hashSessionToken(rawToken, secret);
  await pool.query(
    `INSERT INTO session_portal_switches (sid, admin_user_id, target_user_id, started_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (sid) DO UPDATE SET
       target_user_id = EXCLUDED.target_user_id,
       started_at = NOW()`,
    [sid, Number(adminUserId), Number(targetUserId)]
  );
}

async function clearPortalSwitch(pool, rawToken, secret) {
  if (!rawToken) return;
  const sid = hashSessionToken(rawToken, secret);
  await pool.query("DELETE FROM session_portal_switches WHERE sid = $1", [sid]);
}

async function createPortalTabSession(pool, rawToken, secret, adminUserId, targetUserId) {
  const sid = hashSessionToken(rawToken, secret);
  const rawPortalToken = crypto.randomBytes(24).toString("hex");
  const portalHash = hashSessionToken(rawPortalToken, secret);
  await pool.query(
    `INSERT INTO portal_tab_sessions (portal_token_hash, sid, admin_user_id, target_user_id, created_at)
     VALUES ($1, $2, $3, $4, NOW())`,
    [portalHash, sid, Number(adminUserId), Number(targetUserId)]
  );
  return { portalToken: rawPortalToken };
}

async function clearPortalTabSession(pool, rawPortalToken, secret) {
  const clean = String(rawPortalToken || "").trim();
  if (!clean) return;
  const portalHash = hashSessionToken(clean, secret);
  await pool.query("DELETE FROM portal_tab_sessions WHERE portal_token_hash = $1", [portalHash]);
}

async function deleteSession(pool, rawToken, secret) {
  if (!rawToken) {
    return;
  }
  const sid = hashSessionToken(rawToken, secret);
  await pool.query("DELETE FROM sessions WHERE sid = $1", [sid]);
}

async function deleteUserSessions(client, userId, options = {}) {
  const exceptRawToken = options && options.exceptRawToken ? String(options.exceptRawToken) : "";
  const secret = options && options.secret ? String(options.secret) : "";
  if (exceptRawToken && secret) {
    const exceptSid = hashSessionToken(exceptRawToken, secret);
    await client.query("DELETE FROM sessions WHERE user_id = $1 AND sid <> $2", [userId, exceptSid]);
    return;
  }
  await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

module.exports = {
  hashSessionToken,
  createSession,
  findSessionUser,
  setPortalSwitch,
  clearPortalSwitch,
  createPortalTabSession,
  clearPortalTabSession,
  deleteSession,
  deleteUserSessions
};
