const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const { createSession, deleteSession, hashSessionToken, setPortalSwitch, clearPortalSwitch, createPortalTabSession, clearPortalTabSession } = require("../services/sessionService");
const { requireAuth, requireRole } = require("../middleware/auth");
const { issueCsrfCookie } = require("../middleware/security");
const { toSafeUser, makeInitials, findUserByParam, USER_SELECT_COLS } = require("../services/userService");
const { ensureCredentialOnLogin } = require("../services/profileService");
const { insertAuditLog } = require("../services/auditService");
const { encryptAesGcm, decryptAesGcm } = require("../utils/cryptoBox");
const {
  generateTotpSecret,
  verifyTotpCode,
  buildOtpAuthUri,
  generateRecoveryCodes,
  hashRecoveryCode
} = require("../utils/totp");

const DUMMY_PASSWORD_HASH = "$2a$10$7EqJtq98hPqEX7fNZaFWoO5r5v4uJ8V5Q0p6zJ5g8iL7xM5xP3xK2";
const TOTP_MAX_FAILED_ATTEMPTS = 5;
const TOTP_LOCKOUT_MINUTES = 15;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;

function createAuthRouter({ pool, config, loginRateLimiter, authChallengeRateLimiter }) {
  const router = express.Router();
  const challengeLimiter = authChallengeRateLimiter || ((req, res, next) => next());
  const totpEncKey = config.biometricKey || config.sessionSecret;
  const mfaCookieName = config.mfaCookieName || "hpg_mfa";

  function issueSessionCookieAndRespond(res, userRow, sessionMeta) {
    res.cookie(config.cookieName, sessionMeta.rawToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: config.isProduction,
      expires: sessionMeta.expiresAt,
      path: "/"
    });
    return res.json({ user: toSafeUser(userRow) });
  }

  function getSessionParamsForUser(userRow) {
    const isAdmin = userRow.role === "admin";
    return {
      ttlMs: isAdmin ? (config.adminSessionTtlMs || 4 * 60 * 60 * 1000) : config.sessionTtlMs,
      maxIdleMinutes: isAdmin ? (config.adminIdleTimeoutMinutes || 30) : null
    };
  }

  async function loadUserTotpState(db, userId) {
    const res = await db.query(
      `SELECT id, totp_enabled, totp_secret_encrypted, totp_pending_secret_encrypted,
              totp_failed_attempts, totp_locked_until, totp_last_used_step
       FROM users
       WHERE id = $1`,
      [Number(userId)]
    );
    return res.rows[0] || null;
  }

  async function issueRecoveryCodesForUser(client, userId) {
    await client.query("DELETE FROM totp_recovery_codes WHERE user_id = $1", [Number(userId)]);
    const plainCodes = generateRecoveryCodes(8);
    for (const c of plainCodes) {
      const codeHash = hashRecoveryCode(c, config.sessionSecret);
      await client.query(
        `INSERT INTO totp_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
        [Number(userId), codeHash]
      );
    }
    return plainCodes;
  }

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
      if (identifier.length > 128 || /[\x00-\x1f\x7f]/.test(identifier) || password.length > 128 || password.includes("\x00")) {
        return res.status(401).json({ error: "Invalid username or password." });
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

      await ensureCredentialOnLogin(pool, userRow, password, config);

      const totpState = userRow.role === "admin" ? await loadUserTotpState(pool, userRow.id) : null;
      if (totpState && totpState.totp_enabled) {
        if (totpState.totp_locked_until && new Date(totpState.totp_locked_until).getTime() > Date.now()) {
          return res.status(423).json({
            error: "Two-step verification is temporarily locked after repeated failures. Try again later.",
            code: "MFA_LOCKED",
            lockedUntil: totpState.totp_locked_until
          });
        }

        const rawChallenge = crypto.randomBytes(32).toString("hex");
        const challengeHash = hashSessionToken(rawChallenge, config.sessionSecret);
        const challengeExpiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_MS);

        await pool.query(
          `INSERT INTO mfa_challenges (challenge_hash, user_id, expires_at)
           VALUES ($1, $2, $3)`,
          [challengeHash, userRow.id, challengeExpiresAt]
        );

        res.cookie(mfaCookieName, rawChallenge, {
          httpOnly: true,
          sameSite: "lax",
          secure: Boolean(config.isProduction),
          expires: challengeExpiresAt,
          path: "/"
        });

        return res.json({
          requiresTwoFactor: true,
          challengeExpiresAt: challengeExpiresAt.toISOString(),
          user: toSafeUser(userRow)
        });
      }

      const sessParams = getSessionParamsForUser(userRow);
      const sessionMeta = await createSession(
        pool,
        userRow.id,
        config.sessionSecret,
        sessParams.ttlMs,
        { maxIdleMinutes: sessParams.maxIdleMinutes }
      );

      return issueSessionCookieAndRespond(res, userRow, sessionMeta);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/login/verify-2fa", challengeLimiter, async (req, res, next) => {
    try {
      const rawChallenge = req.cookies ? req.cookies[mfaCookieName] : "";
      if (!rawChallenge) {
        return res.status(401).json({ error: "Two-step login challenge expired or missing. Sign in again." });
      }

      const challengeHash = hashSessionToken(rawChallenge, config.sessionSecret);
      const code = String(req.body.code || "").trim();
      const recoveryCode = String(req.body.recoveryCode || "").trim();
      if (!code && !recoveryCode) {
        return res.status(400).json({ error: "Enter your 6-digit authenticator code or a recovery code." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const chRes = await client.query(
          `SELECT c.challenge_hash, c.user_id, c.expires_at,
                  u.id, u.employee_code, u.name, u.username, u.role, u.phone, u.active, u.joined_date, u.created_at,
                  u.totp_enabled, u.totp_secret_encrypted, u.totp_failed_attempts, u.totp_locked_until, u.totp_last_used_step
           FROM mfa_challenges c
           JOIN users u ON u.id = c.user_id
           WHERE c.challenge_hash = $1 AND c.expires_at > NOW() AND u.active = TRUE
           LIMIT 1`,
          [challengeHash]
        );

        if (chRes.rows.length === 0) {
          await client.query("ROLLBACK");
          res.clearCookie(mfaCookieName, { httpOnly: true, sameSite: "lax", secure: Boolean(config.isProduction), path: "/" });
          return res.status(401).json({ error: "Two-step login challenge expired or invalid. Sign in again." });
        }

        const userRow = chRes.rows[0];
        if (!userRow.totp_enabled || !userRow.totp_secret_encrypted) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "Two-step verification is not configured on this account." });
        }

        if (userRow.totp_locked_until && new Date(userRow.totp_locked_until).getTime() > Date.now()) {
          await client.query("ROLLBACK");
          return res.status(423).json({
            error: "Two-step verification is temporarily locked due to repeated failures. Wait before trying again.",
            code: "MFA_LOCKED",
            lockedUntil: userRow.totp_locked_until
          });
        }

        let verified = false;
        let usedRecoveryId = null;
        let matchedStep = null;

        if (recoveryCode) {
          const recHash = hashRecoveryCode(recoveryCode, config.sessionSecret);
          const recRes = await client.query(
            `SELECT id FROM totp_recovery_codes
             WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
             LIMIT 1`,
            [userRow.id, recHash]
          );
          if (recRes.rows.length > 0) {
            verified = true;
            usedRecoveryId = Number(recRes.rows[0].id);
          }
        } else {
          const secretBase32 = decryptAesGcm(userRow.totp_secret_encrypted, totpEncKey, "hpg-admin-totp-v1").toString("utf8");
          const check = verifyTotpCode(secretBase32, code);
          if (check.valid) {
            if (userRow.totp_last_used_step !== null && userRow.totp_last_used_step !== undefined && Number(userRow.totp_last_used_step) >= check.step) {
              verified = false;
            } else {
              verified = true;
              matchedStep = check.step;
            }
          }
        }

        const auditActor = {
          id: Number(userRow.id),
          name: userRow.name,
          username: userRow.username,
          role: userRow.role
        };

        if (!verified) {
          const nextFailures = Number(userRow.totp_failed_attempts || 0) + 1;
          const lockedUntil =
            nextFailures >= TOTP_MAX_FAILED_ATTEMPTS
              ? new Date(Date.now() + TOTP_LOCKOUT_MINUTES * 60 * 1000)
              : null;

          await client.query(
            `UPDATE users
             SET totp_failed_attempts = $1,
                 totp_locked_until = COALESCE($2, totp_locked_until)
             WHERE id = $3`,
            [nextFailures, lockedUntil, userRow.id]
          );

          if (lockedUntil) {
            await insertAuditLog(client, {
              actor: auditActor,
              action: "admin_2fa_lockout",
              entity: userRow.employee_code,
              oldValue: `${userRow.totp_failed_attempts || 0} failed attempts`,
              newValue: `Locked for ${TOTP_LOCKOUT_MINUTES}m`,
              summary: `Admin account ${userRow.employee_code} (${userRow.username}) locked for ${TOTP_LOCKOUT_MINUTES} minutes after ${nextFailures} failed 2FA checks.`
            });
          }

          await client.query("COMMIT");
          if (lockedUntil) {
            return res.status(423).json({
              error: `Too many invalid verification codes. Account locked for ${TOTP_LOCKOUT_MINUTES} minutes.`,
              code: "MFA_LOCKED",
              lockedUntil: lockedUntil.toISOString()
            });
          }
          return res.status(401).json({
            error: `Invalid verification code. ${TOTP_MAX_FAILED_ATTEMPTS - nextFailures} attempt(s) left before lockout.`
          });
        }

        if (usedRecoveryId !== null) {
          await client.query("UPDATE totp_recovery_codes SET used_at = NOW() WHERE id = $1", [usedRecoveryId]);
        }

        await client.query(
          `UPDATE users
           SET totp_failed_attempts = 0,
               totp_locked_until = NULL,
               totp_last_used_step = COALESCE($1, totp_last_used_step)
           WHERE id = $2`,
          [matchedStep, userRow.id]
        );
        await client.query("DELETE FROM mfa_challenges WHERE challenge_hash = $1", [challengeHash]);

        await insertAuditLog(client, {
          actor: auditActor,
          action: usedRecoveryId !== null ? "admin_2fa_recovery_used" : "admin_2fa_verified",
          entity: userRow.employee_code,
          oldValue: "Password verified",
          newValue: usedRecoveryId !== null ? "Recovery code verified" : "Authenticator TOTP verified",
          summary: `${userRow.name} completed two-step verification (${usedRecoveryId !== null ? "recovery code" : "TOTP app"}).`
        });

        await client.query("COMMIT");

        res.clearCookie(mfaCookieName, { httpOnly: true, sameSite: "lax", secure: Boolean(config.isProduction), path: "/" });
        const sessParams = getSessionParamsForUser(userRow);
        const sessionMeta = await createSession(
          pool,
          userRow.id,
          config.sessionSecret,
          sessParams.ttlMs,
          { maxIdleMinutes: sessParams.maxIdleMinutes }
        );
        return issueSessionCookieAndRespond(res, userRow, sessionMeta);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return next(err);
    }
  });

  router.get("/totp/status", requireRole("admin"), async (req, res, next) => {
    try {
      const state = await loadUserTotpState(pool, req.user.id);
      const recRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM totp_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
        [req.user.id]
      );
      return res.json({
        enabled: Boolean(state && state.totp_enabled),
        recoveryCodesRemaining: Number((recRes.rows[0] && recRes.rows[0].cnt) || 0),
        lockedUntil: state ? state.totp_locked_until : null,
        idleTimeoutMinutes: config.adminIdleTimeoutMinutes || 30
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/totp/setup", requireRole("admin"), async (req, res, next) => {
    try {
      const secret = generateTotpSecret();
      const pendingEncrypted = encryptAesGcm(secret, totpEncKey, "hpg-admin-totp-v1");
      await pool.query(
        `UPDATE users SET totp_pending_secret_encrypted = $1 WHERE id = $2`,
        [pendingEncrypted, req.user.id]
      );
      return res.json({
        secret,
        otpauthUri: buildOtpAuthUri({ secret, accountName: req.user.username })
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/totp/verify-setup", challengeLimiter, requireRole("admin"), async (req, res, next) => {
    try {
      const code = String(req.body.code || "").trim();
      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Enter the 6-digit code from your authenticator app." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const state = await loadUserTotpState(client, req.user.id);
        if (!state || !state.totp_pending_secret_encrypted) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "Start 2FA setup first before verifying." });
        }

        const secret = decryptAesGcm(state.totp_pending_secret_encrypted, totpEncKey, "hpg-admin-totp-v1").toString("utf8");
        const check = verifyTotpCode(secret, code);
        if (!check.valid) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "That 6-digit code did not match. Check your device clock and try again." });
        }

        await client.query(
          `UPDATE users
           SET totp_enabled = TRUE,
               totp_secret_encrypted = totp_pending_secret_encrypted,
               totp_pending_secret_encrypted = NULL,
               totp_failed_attempts = 0,
               totp_locked_until = NULL,
               totp_last_used_step = $1,
               totp_enabled_at = NOW()
           WHERE id = $2`,
          [check.step, req.user.id]
        );

        const recoveryCodes = await issueRecoveryCodesForUser(client, req.user.id);

        await insertAuditLog(client, {
          actor: req.user,
          action: "admin_2fa_enabled",
          entity: req.user.employeeCode,
          oldValue: "Disabled",
          newValue: "Enabled (TOTP + 8 recovery codes)",
          summary: `${req.user.name} enabled Admin two-step verification (TOTP).`
        });

        await client.query("COMMIT");
        return res.json({
          enabled: true,
          recoveryCodes
        });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return next(err);
    }
  });

  router.post("/totp/regenerate-recovery", challengeLimiter, requireRole("admin"), async (req, res, next) => {
    try {
      const password = String(req.body.password || "");
      const code = String(req.body.code || "").trim();
      if (!password || !code) {
        return res.status(400).json({ error: "Enter your password and current 6-digit authenticator code." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const uRes = await client.query(
          `SELECT id, password_hash, totp_enabled, totp_secret_encrypted FROM users WHERE id = $1`,
          [req.user.id]
        );
        const uRow = uRes.rows[0];
        const passOk = uRow && (await bcrypt.compare(password, uRow.password_hash));
        if (!passOk) {
          await client.query("ROLLBACK");
          return res.status(401).json({ error: "Password is incorrect." });
        }
        if (!uRow.totp_enabled || !uRow.totp_secret_encrypted) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "Two-step verification is not enabled." });
        }

        const secret = decryptAesGcm(uRow.totp_secret_encrypted, totpEncKey, "hpg-admin-totp-v1").toString("utf8");
        const check = verifyTotpCode(secret, code);
        if (!check.valid) {
          await client.query("ROLLBACK");
          return res.status(401).json({ error: "Authenticator code is incorrect." });
        }

        const recoveryCodes = await issueRecoveryCodesForUser(client, req.user.id);
        await insertAuditLog(client, {
          actor: req.user,
          action: "admin_2fa_recovery_regenerated",
          entity: req.user.employeeCode,
          oldValue: "Previous recovery codes invalidated",
          newValue: "8 new recovery codes issued",
          summary: `${req.user.name} regenerated Admin 2FA recovery codes.`
        });
        await client.query("COMMIT");
        return res.json({ recoveryCodes });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return next(err);
    }
  });

  router.post("/totp/disable", challengeLimiter, requireRole("admin"), async (req, res, next) => {
    try {
      const password = String(req.body.password || "");
      const code = String(req.body.code || "").trim();
      const recoveryCode = String(req.body.recoveryCode || "").trim();
      if (!password || (!code && !recoveryCode)) {
        return res.status(400).json({ error: "Enter your password and an authenticator or recovery code." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const uRes = await client.query(
          `SELECT id, password_hash, totp_enabled, totp_secret_encrypted FROM users WHERE id = $1`,
          [req.user.id]
        );
        const uRow = uRes.rows[0];
        const passOk = uRow && (await bcrypt.compare(password, uRow.password_hash));
        if (!passOk) {
          await client.query("ROLLBACK");
          return res.status(401).json({ error: "Password is incorrect." });
        }
        if (!uRow.totp_enabled || !uRow.totp_secret_encrypted) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "Two-step verification is already disabled." });
        }

        let verified = false;
        if (recoveryCode) {
          const recHash = hashRecoveryCode(recoveryCode, config.sessionSecret);
          const recRes = await client.query(
            `SELECT id FROM totp_recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL LIMIT 1`,
            [req.user.id, recHash]
          );
          verified = recRes.rows.length > 0;
        } else {
          const secret = decryptAesGcm(uRow.totp_secret_encrypted, totpEncKey, "hpg-admin-totp-v1").toString("utf8");
          verified = verifyTotpCode(secret, code).valid;
        }

        if (!verified) {
          await client.query("ROLLBACK");
          return res.status(401).json({ error: "Verification code is incorrect." });
        }

        await client.query(
          `UPDATE users
           SET totp_enabled = FALSE,
               totp_secret_encrypted = NULL,
               totp_pending_secret_encrypted = NULL,
               totp_failed_attempts = 0,
               totp_locked_until = NULL,
               totp_last_used_step = NULL,
               totp_enabled_at = NULL
           WHERE id = $1`,
          [req.user.id]
        );
        await client.query("DELETE FROM totp_recovery_codes WHERE user_id = $1", [req.user.id]);

        await insertAuditLog(client, {
          actor: req.user,
          action: "admin_2fa_disabled",
          entity: req.user.employeeCode,
          oldValue: "Enabled",
          newValue: "Disabled",
          summary: `${req.user.name} disabled Admin two-step verification.`
        });
        await client.query("COMMIT");
        return res.json({ enabled: false });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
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
      res.clearCookie(mfaCookieName, {
        httpOnly: true,
        sameSite: "lax",
        secure: Boolean(config.isProduction),
        path: "/"
      });
      res.clearCookie("hpg_ps", {
        httpOnly: true,
        sameSite: "lax",
        secure: Boolean(config.isProduction),
        path: "/"
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/impersonate", challengeLimiter, requireAuth, async (req, res, next) => {
    try {
      const realAdmin =
        req.user.impersonatedBy && req.user.impersonatedBy.role === "admin"
          ? req.user.impersonatedBy
          : req.user.role === "admin"
            ? req.user
            : null;
      if (!realAdmin) {
        return res.status(403).json({ error: "Only the administrator can enter another staff portal." });
      }

      const rawToken = req.cookies ? req.cookies[config.cookieName] : null;
      if (!rawToken) {
        return res.status(401).json({ error: "Active session cookie is required." });
      }

      const targetParam = req.body.targetUserId || req.body.employeeId || req.body.userId || "";
      const target = await findUserByParam(pool, targetParam);
      if (!target) {
        return res.status(404).json({ error: "Target staff account was not found." });
      }
      if (!target.active) {
        return res.status(400).json({ error: "Cannot open portal for an inactive account." });
      }

      const tabScoped = req.body.tabScoped === true;

      if (Number(target.id) === Number(realAdmin.id)) {
        if (!tabScoped) {
          await clearPortalSwitch(pool, rawToken, config.sessionSecret);
          res.clearCookie("hpg_ps", { httpOnly: true, sameSite: "lax", secure: Boolean(config.isProduction), path: "/" });
        }
        await insertAuditLog(pool, {
          actor: realAdmin,
          action: "portal_exited",
          entity: realAdmin.employeeCode,
          oldValue: req.user.employeeCode || "Staff portal",
          newValue: realAdmin.employeeCode,
          summary: `Administrator ${realAdmin.name} returned to Admin portal.`
        });
        return res.json({ user: toSafeUser(target) });
      }

      let portalToken = "";
      if (tabScoped) {
        const createdTab = await createPortalTabSession(pool, rawToken, config.sessionSecret, realAdmin.id, target.id);
        portalToken = createdTab.portalToken;
      } else {
        await setPortalSwitch(pool, rawToken, config.sessionSecret, realAdmin.id, target.id);
        res.cookie("hpg_ps", "1", {
          httpOnly: true,
          sameSite: "lax",
          secure: Boolean(config.isProduction),
          path: "/"
        });
      }

      await insertAuditLog(pool, {
        actor: realAdmin,
        action: "portal_entered",
        entity: target.employee_code,
        oldValue: realAdmin.employeeCode,
        newValue: `${target.name} (${target.employee_code}, ${target.role})`,
        summary: `Administrator ${realAdmin.name} opened ${target.name} (${target.employee_code}) portal.`
      });

      return res.json({
        ...(portalToken ? { portalToken } : {}),
        user: {
          ...toSafeUser(target),
          impersonatedBy: {
            id: realAdmin.id,
            dbId: realAdmin.id,
            employeeCode: realAdmin.employeeCode,
            name: realAdmin.name,
            username: realAdmin.username,
            role: realAdmin.role,
            ...(tabScoped ? { portalTabScoped: true } : {})
          }
        }
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/stop-impersonate", requireAuth, async (req, res, next) => {
    try {
      const realAdmin = req.user.impersonatedBy;
      const rawToken = req.cookies ? req.cookies[config.cookieName] : null;
      const rawPortalToken = req.get("x-portal-token") || req.body.portalToken || "";
      if (!realAdmin || !rawToken) {
        return res.json({ user: toSafeUser(req.user) });
      }
      if (rawPortalToken) {
        await clearPortalTabSession(pool, rawPortalToken, config.sessionSecret);
      } else {
        await clearPortalSwitch(pool, rawToken, config.sessionSecret);
        res.clearCookie("hpg_ps", { httpOnly: true, sameSite: "lax", secure: Boolean(config.isProduction), path: "/" });
      }
      const adminRow = await findUserByParam(pool, realAdmin.id);
      await insertAuditLog(pool, {
        actor: realAdmin,
        action: "portal_exited",
        entity: req.user.employeeCode || realAdmin.employeeCode,
        oldValue: `${req.user.name} (${req.user.employeeCode})`,
        newValue: realAdmin.employeeCode,
        summary: `Administrator ${realAdmin.name} returned to Admin portal from ${req.user.name}.`
      });
      return res.json({ user: adminRow ? toSafeUser(adminRow) : realAdmin });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/me", requireAuth, (req, res) => {
    const payload = { ...toSafeUser(req.user) };
    if (req.user.impersonatedBy) {
      payload.impersonatedBy = req.user.impersonatedBy;
    }
    return res.json({ user: payload });
  });

  return router;
}

module.exports = {
  createAuthRouter,
  toSafeUser,
  makeInitials
};
