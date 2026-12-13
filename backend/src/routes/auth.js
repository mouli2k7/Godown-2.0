const express = require("express");
const bcrypt = require("bcryptjs");
const { createSession, deleteSession } = require("../services/sessionService");
const { requireAuth } = require("../middleware/auth");

function makeInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function toSafeUser(row) {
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
    createdAt: row.created_at || row.createdAt
  };
}

function createAuthRouter({ pool, config, loginRateLimiter }) {
  const router = express.Router();

  router.post("/login", loginRateLimiter, async (req, res, next) => {
    try {
      const rawIdentifier = req.body.username || req.body.identifier || "";
      const rawPassword = req.body.password || req.body.passcode || "";
      const identifier = String(rawIdentifier).trim();
      const password = String(rawPassword);

      if (!identifier) {
        return res.status(400).json({ error: "Enter your username or employee ID." });
      }
      if (!password) {
        return res.status(400).json({ error: "Enter your password." });
      }

      const result = await pool.query(
        `SELECT id, employee_code, name, username, password_hash, role, phone, active, created_at
         FROM users
         WHERE LOWER(username) = LOWER($1) OR LOWER(employee_code) = LOWER($1)
         LIMIT 1`,
        [identifier]
      );

      if (result.rows.length === 0) {
        return res.status(401).json({ error: "Invalid username or password." });
      }

      const userRow = result.rows[0];
      if (!userRow.active) {
        return res.status(403).json({
          error: "This account is inactive. Ask the administrator to reactivate it."
        });
      }

      const passwordMatches = await bcrypt.compare(password, userRow.password_hash);
      if (!passwordMatches) {
        return res.status(401).json({ error: "Invalid username or password." });
      }

      const { rawToken, expiresAt } = await createSession(
        pool,
        userRow.id,
        config.sessionSecret,
        config.sessionTtlMs
      );

      res.cookie(config.cookieName, rawToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.isProduction,
        expires: expiresAt,
        path: "/"
      });

      return res.json({ user: toSafeUser(userRow) });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const token = req.cookies ? req.cookies[config.cookieName] : null;
      await deleteSession(pool, token, config.sessionSecret);
      res.clearCookie(config.cookieName, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.isProduction,
        path: "/"
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/me", requireAuth, (req, res) => {
    return res.json({ user: toSafeUser(req.user) });
  });

  return router;
}

module.exports = {
  createAuthRouter,
  toSafeUser,
  makeInitials
};
