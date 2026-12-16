const express = require("express");
const bcrypt = require("bcryptjs");
const { createSession, deleteSession } = require("../services/sessionService");
const { requireAuth } = require("../middleware/auth");
const { issueCsrfCookie } = require("../middleware/security");
const { toSafeUser, makeInitials, USER_SELECT_COLS } = require("../services/userService");

const DUMMY_PASSWORD_HASH = "$2a$10$7EqJtq98hPqEX7fNZaFWoO5r5v4uJ8V5Q0p6zJ5g8iL7xM5xP3xK2";

function createAuthRouter({ pool, config, loginRateLimiter }) {
  const router = express.Router();

  router.get("/csrf", (req, res) => {
    const csrfToken = issueCsrfCookie(req, res, {
      cookieName: config.csrfCookieName || "hpg_csrf",
      isProduction: config.isProduction
    });
    return res.json({ csrfToken });
  });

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
        `SELECT ${USER_SELECT_COLS}
         FROM users
         WHERE LOWER(username) = LOWER($1) OR LOWER(employee_code) = LOWER($1)
         LIMIT 1`,
        [identifier]
      );

      const userRow = result.rows[0] || null;
      const passwordMatches = await bcrypt.compare(
        password,
        userRow ? userRow.password_hash : DUMMY_PASSWORD_HASH
      );

      if (!userRow || !passwordMatches) {
        return res.status(401).json({ error: "Invalid username or password." });
      }

      if (!userRow.active) {
        return res.status(403).json({
          error: "This account is inactive. Ask the administrator to reactivate it."
        });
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
