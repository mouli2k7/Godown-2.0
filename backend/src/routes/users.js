const express = require("express");
const bcrypt = require("bcryptjs");
const { requireRole } = require("../middleware/auth");
const { isValidRole, getRoleLabel } = require("../permissions");
const { insertAuditLog } = require("../services/auditService");
const { deleteUserSessions } = require("../services/sessionService");
const { toSafeUser, SAFE_USER_SELECT_COLS, findUserByParam } = require("../services/userService");
const { getIstDateString, formatDateOnly } = require("../utils/dateIst");
const {
  loadAllProfileDetails,
  loadUserProfileDetails,
  upsertUserProfileDetails,
  buildEmployeeProfilePayload
} = require("../services/profileService");

function hasControlChars(val) {
  return /[\x00-\x1f\x7f]/.test(String(val || ""));
}

function isValidEmail(val) {
  const s = String(val || "").trim();
  if (!s) return true;
  if (s.length > 254 || hasControlChars(s)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

const BCRYPT_ROUNDS = 10;

function isValidDateString(val) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(val || "").trim());
}

async function generateNextEmployeeCode(client) {
  const result = await client.query("SELECT employee_code FROM users");
  let maxNum = 0;
  for (const row of result.rows) {
    const match = /^EMP-(\d+)$/.exec(row.employee_code || "");
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return `EMP-${String(maxNum + 1).padStart(3, "0")}`;
}

function createUsersRouter({ pool, config = {} }) {
  const router = express.Router();

  router.use(requireRole("admin"));

  router.get("/", async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT ${SAFE_USER_SELECT_COLS}
         FROM users
         ORDER BY id ASC`
      );
      const detailsMap = await loadAllProfileDetails(pool);
      const employees = result.rows.map((row) => {
        const extra = detailsMap.get(Number(row.id)) || {};
        return buildEmployeeProfilePayload(row, extra, config, { includePassword: false });
      });
      return res.json({ employees });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/credentials", async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT ${SAFE_USER_SELECT_COLS}
         FROM users
         ORDER BY id ASC`
      );
      const detailsMap = await loadAllProfileDetails(pool);
      const employees = result.rows.map((row) => {
        const extra = detailsMap.get(Number(row.id)) || {};
        return buildEmployeeProfilePayload(row, extra, config, { includePassword: true });
      });
      return res.json({ employees });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    const name = String(req.body.name || "").trim();
    const username = String(req.body.username || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const role = String(req.body.role || "").trim();
    const phone = String(req.body.phone || "").trim();
    const email = req.body.email !== undefined ? String(req.body.email || "").trim() : "";
    const designation = req.body.designation !== undefined ? String(req.body.designation || "").trim() : "";
    const active = req.body.active !== false;
    const joinedDate = req.body.joinedDate ? String(req.body.joinedDate).trim() : getIstDateString();

    if (!name || name.length > 120 || hasControlChars(name)) {
      return res.status(400).json({ error: "Enter a valid employee full name (up to 120 characters)." });
    }
    if (designation.length > 120 || hasControlChars(designation)) {
      return res.status(400).json({ error: "Designation must be under 120 characters." });
    }
    if (phone.length > 32 || hasControlChars(phone)) {
      return res.status(400).json({ error: "Enter a valid phone number." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Enter a valid mail ID." });
    }
    if (!username || username.length < 3 || username.length > 64 || /\s/.test(username) || hasControlChars(username)) {
      return res.status(400).json({ error: "Enter a username (3-64 characters, no spaces)." });
    }
    if (!password || password.length < 6 || password.length > 128 || password.includes("\x00")) {
      return res.status(400).json({ error: "Enter an initial password between 6 and 128 characters." });
    }
    if (!isValidRole(role)) {
      return res.status(400).json({ error: "Select a valid role." });
    }
    if (!isValidDateString(joinedDate)) {
      return res.status(400).json({ error: "Enter a valid joined date (YYYY-MM-DD)." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await client.query(
        "SELECT id FROM users WHERE LOWER(username) = LOWER($1)",
        [username]
      );
      if (existing.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "That username is already in use." });
      }

      const employeeCode = await generateNextEmployeeCode(client);
      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      const inserted = await client.query(
        `INSERT INTO users (employee_code, name, username, password_hash, role, phone, active, joined_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${SAFE_USER_SELECT_COLS}`,
        [employeeCode, name, username, passwordHash, role, phone, active, joinedDate]
      );

      const created = inserted.rows[0];

      await insertAuditLog(client, {
        actor: req.user,
        action: "staff_created",
        entity: created.employee_code,
        oldValue: "None",
        newValue: `${created.name} (${created.username}, ${getRoleLabel(created.role)})`,
        summary: `Added staff account ${created.employee_code} for ${created.name}.`
      });

      await client.query("COMMIT");
      const savedExtra = await upsertUserProfileDetails(
        pool,
        created.id,
        { email, designation, plainPassword: password },
        config
      );
      return res.status(201).json({
        employee: buildEmployeeProfilePayload(created, savedExtra, config, { includePassword: false })
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  async function handleUpdate(req, res, next) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const current = await findUserByParam(client, req.params.id);
      if (!current) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Staff record was not found." });
      }

      const nextName = req.body.name !== undefined ? String(req.body.name).trim() : current.name;
      const nextUsername = req.body.username !== undefined
        ? String(req.body.username).trim().toLowerCase()
        : current.username;
      const nextRole = req.body.role !== undefined ? String(req.body.role).trim() : current.role;
      const nextPhone = req.body.phone !== undefined ? String(req.body.phone).trim() : (current.phone || "");
      const hasEmailField = req.body.email !== undefined;
      const hasDesignationField = req.body.designation !== undefined;
      const nextEmail = hasEmailField ? String(req.body.email || "").trim() : undefined;
      const nextDesignation = hasDesignationField ? String(req.body.designation || "").trim() : undefined;
      const nextActive = typeof req.body.active === "boolean" ? req.body.active : current.active;
      const nextPassword = req.body.password !== undefined ? String(req.body.password) : "";
      const currentJoined = formatDateOnly(current.joined_date || current.created_at);
      const nextJoined = req.body.joinedDate !== undefined ? String(req.body.joinedDate).trim() : currentJoined;

      if (!nextName || nextName.length > 120 || hasControlChars(nextName)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid employee full name (up to 120 characters)." });
      }
      if ((nextDesignation && nextDesignation.length > 120) || (hasDesignationField && hasControlChars(nextDesignation))) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Designation must be under 120 characters." });
      }
      if (nextPhone.length > 32 || hasControlChars(nextPhone)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid phone number." });
      }
      if (hasEmailField && !isValidEmail(nextEmail)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid mail ID." });
      }
      if (!nextUsername || nextUsername.length < 3 || nextUsername.length > 64 || /\s/.test(nextUsername) || hasControlChars(nextUsername)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a username (3-64 characters, no spaces)." });
      }
      if (!isValidRole(nextRole)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Select a valid role." });
      }
      if (nextPassword && (nextPassword.length < 6 || nextPassword.length > 128 || nextPassword.includes("\x00"))) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "New password must be between 6 and 128 characters." });
      }
      if (!isValidDateString(nextJoined)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid joined date (YYYY-MM-DD)." });
      }

      if (current.id === req.user.id && (!nextActive || nextRole !== "admin")) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "You cannot deactivate or remove Admin role from your own active account." });
      }

      if (nextUsername !== current.username.toLowerCase()) {
        const dup = await client.query(
          "SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2",
          [nextUsername, current.id]
        );
        if (dup.rows.length > 0) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "That username is already in use." });
        }
      }

      const oldChanges = [];
      const newChanges = [];
      let action = "staff_updated";

      if (current.name !== nextName) {
        oldChanges.push(`Name: ${current.name}`);
        newChanges.push(`Name: ${nextName}`);
      }
      if (current.username !== nextUsername) {
        oldChanges.push(`Username: ${current.username}`);
        newChanges.push(`Username: ${nextUsername}`);
      }
      if (current.role !== nextRole) {
        oldChanges.push(`Role: ${getRoleLabel(current.role)}`);
        newChanges.push(`Role: ${getRoleLabel(nextRole)}`);
        action = "role_changed";
      }
      if ((current.phone || "") !== nextPhone) {
        oldChanges.push(`Phone: ${current.phone || "None"}`);
        newChanges.push(`Phone: ${nextPhone || "None"}`);
      }
      if (currentJoined !== nextJoined) {
        oldChanges.push(`Joined: ${currentJoined}`);
        newChanges.push(`Joined: ${nextJoined}`);
      }
      if (current.active !== nextActive) {
        oldChanges.push(`Status: ${current.active ? "Active" : "Inactive"}`);
        newChanges.push(`Status: ${nextActive ? "Active" : "Inactive"}`);
        if (oldChanges.length === 1) {
          action = nextActive ? "staff_reactivated" : "staff_deactivated";
        }
      }
      if (nextPassword) {
        oldChanges.push("Password: [protected]");
        newChanges.push("Password: [updated]");
      }

      const passwordHash = nextPassword
        ? await bcrypt.hash(nextPassword, BCRYPT_ROUNDS)
        : current.password_hash;

      const updatedResult = await client.query(
        `UPDATE users
         SET name = $1, username = $2, password_hash = $3, role = $4, phone = $5, active = $6, joined_date = $7
         WHERE id = $8
         RETURNING ${SAFE_USER_SELECT_COLS}`,
        [nextName, nextUsername, passwordHash, nextRole, nextPhone, nextActive, nextJoined, current.id]
      );

      const updated = updatedResult.rows[0];

      if (!nextActive || current.role !== nextRole) {
        await deleteUserSessions(client, updated.id);
      } else if (nextPassword) {
        const currentCookieToken = req.cookies && config.cookieName ? req.cookies[config.cookieName] : "";
        await deleteUserSessions(
          client,
          updated.id,
          updated.id === req.user.id && currentCookieToken && config.sessionSecret
            ? { exceptRawToken: currentCookieToken, secret: config.sessionSecret }
            : {}
        );
      }

      if (oldChanges.length > 0) {
        await insertAuditLog(client, {
          actor: req.user,
          action,
          entity: updated.employee_code,
          oldValue: oldChanges.join("; "),
          newValue: newChanges.join("; "),
          summary: `Updated ${updated.name} (${updated.employee_code}).`
        });
      }

      await client.query("COMMIT");
      const extraFields = {};
      if (hasEmailField) extraFields.email = nextEmail;
      if (hasDesignationField) extraFields.designation = nextDesignation;
      if (nextPassword) extraFields.plainPassword = nextPassword;
      const savedExtra =
        hasEmailField || hasDesignationField || nextPassword
          ? await upsertUserProfileDetails(pool, updated.id, extraFields, config)
          : await loadUserProfileDetails(pool, updated.id);
      return res.json({
        employee: buildEmployeeProfilePayload(updated, savedExtra, config, { includePassword: false })
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  }

  router.put("/:id", handleUpdate);
  router.patch("/:id", handleUpdate);

  return router;
}

module.exports = {
  createUsersRouter
};
