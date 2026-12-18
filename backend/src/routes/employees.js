const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const { requireAuth, requireRole } = require("../middleware/auth");
const { deleteUserSessions } = require("../services/sessionService");
const { insertAuditLog } = require("../services/auditService");
const { toSafeUser, findUserByParam, SAFE_USER_SELECT_COLS } = require("../services/userService");
const { getRoleLabel } = require("../permissions");
const { encryptAesGcm } = require("../utils/cryptoBox");
const {
  safeProfileQuery,
  loadUserProfileDetails,
  upsertUserProfileDetails,
  buildEmployeeProfilePayload,
  formatProfileRequest,
  encryptPortalPassword
} = require("../services/profileService");

const FINGER_POSITIONS = ["thumb", "index", "middle"];
const BCRYPT_ROUNDS = 10;

function hasControlChars(val) {
  return /[\x00-\x1f\x7f]/.test(String(val || ""));
}

function isValidEmail(val) {
  const s = String(val || "").trim();
  if (!s) return true;
  if (s.length > 254 || hasControlChars(s)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

async function findProfileRequestByParam(db, reqParam) {
  const raw = String(reqParam || "").trim();
  const baseSelect = `
    SELECT r.*, u.employee_code, u.name AS employee_name, u.role,
           rev.name AS reviewed_by_name
    FROM profile_change_requests r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN users rev ON rev.id = r.reviewed_by`;
  if (/^\d+$/.test(raw)) {
    const res = await db.query(`${baseSelect} WHERE r.id = $1`, [Number(raw)]);
    if (res.rows.length > 0) return res.rows[0];
  }
  const byCode = await db.query(`${baseSelect} WHERE LOWER(r.request_code) = LOWER($1)`, [raw]);
  return byCode.rows[0] || null;
}

function protectTemplate(rawTemplate, secret) {
  const keyMaterial = String(secret || "");
  if (!keyMaterial) {
    throw new Error("Encryption secret (BIOMETRIC_ENCRYPTION_KEY or SESSION_SECRET) is required.");
  }
  const digest = crypto
    .createHmac("sha256", keyMaterial)
    .update(String(rawTemplate))
    .digest("hex");
  return encryptAesGcm(`${digest}:${String(rawTemplate)}`, keyMaterial, "hpg-biometric-template-v1");
}

function formatFingerList(rows) {
  const byPos = new Map();
  for (const row of rows) {
    byPos.set(row.finger_position, row);
  }
  return FINGER_POSITIONS.map((pos) => {
    const found = byPos.get(pos);
    return {
      fingerPosition: pos,
      enrolled: Boolean(found),
      isSimulated: found ? Boolean(found.is_simulated) : false,
      enrolledAt: found ? found.enrolled_at : null
    };
  });
}

function createEmployeesRouter({ pool, config, scannerAdapter }) {
  const router = express.Router();

  router.get("/kiosk-directory", requireRole("admin", "office"), async (req, res, next) => {
    try {
      const usersRes = await pool.query(
        `SELECT id, employee_code, name, username, role, phone, active, joined_date, created_at
         FROM users
         WHERE active = TRUE
         ORDER BY id ASC`
      );
      const templatesRes = await pool.query(
        `SELECT user_id, finger_position FROM fingerprint_templates`
      );

      const fingerMap = new Map();
      for (const t of templatesRes.rows) {
        if (!fingerMap.has(t.user_id)) fingerMap.set(t.user_id, []);
        fingerMap.get(t.user_id).push(t.finger_position);
      }

      const employees = usersRes.rows.map((row) => ({
        id: row.employee_code,
        dbId: row.id,
        employeeCode: row.employee_code,
        name: row.name,
        role: row.role,
        active: row.active,
        enrolledFingers: fingerMap.get(row.id) || []
      }));

      return res.json({ employees });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/profile-requests", requireAuth, async (req, res, next) => {
    try {
      const isRealAdmin = req.user.role === "admin" && !req.user.impersonatedBy;
      const status = String(req.query.status || "all").trim().toLowerCase();
      const whereParts = [];
      const params = [];

      if (!isRealAdmin) {
        params.push(Number(req.user.id));
        whereParts.push(`r.user_id = $${params.length}`);
      }
      if (["pending", "approved", "rejected"].includes(status)) {
        params.push(status);
        whereParts.push(`r.status = $${params.length}`);
      }

      const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
      const listRes = await safeProfileQuery(
        pool,
        `SELECT r.*, u.employee_code, u.name AS employee_name, u.role,
                rev.name AS reviewed_by_name
         FROM profile_change_requests r
         JOIN users u ON u.id = r.user_id
         LEFT JOIN users rev ON rev.id = r.reviewed_by
         ${whereSql}
         ORDER BY r.requested_at DESC, r.id DESC`,
        params
      );

      return res.json({ requests: listRes.rows.map(formatProfileRequest) });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/profile-requests/:reqId/approve", requireRole("admin"), async (req, res, next) => {
    if (req.user.impersonatedBy) {
      return res.status(403).json({ error: "Return to Admin portal before approving profile requests." });
    }
    const reviewComment = String(req.body.comment || req.body.reviewComment || "").trim();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const currentReq = await findProfileRequestByParam(client, req.params.reqId);
      if (!currentReq) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Profile change request was not found." });
      }
      if (currentReq.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: `This profile request is already ${currentReq.status}.` });
      }

      const target = await findUserByParam(client, currentReq.user_id);
      if (!target) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Staff account was not found." });
      }

      const nextName = String(currentReq.new_name || target.name).trim();
      const nextUsername = String(currentReq.new_username || target.username).trim().toLowerCase();
      const nextPhone = currentReq.new_phone !== undefined ? String(currentReq.new_phone).trim() : (target.phone || "");
      const nextEmail = String(currentReq.new_email || "").trim();
      const nextDesignation = String(currentReq.new_designation || "").trim();

      if (nextUsername !== target.username.toLowerCase()) {
        const dup = await client.query(
          "SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2",
          [nextUsername, target.id]
        );
        if (dup.rows.length > 0) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: `Username "${nextUsername}" is already in use by another account.` });
        }
      }

      const nextPasswordHash =
        currentReq.has_password_change && currentReq.new_password_hash
          ? currentReq.new_password_hash
          : target.password_hash;

      const updatedUserRes = await client.query(
        `UPDATE users
         SET name = $1, username = $2, password_hash = $3, phone = $4
         WHERE id = $5
         RETURNING ${SAFE_USER_SELECT_COLS}`,
        [nextName, nextUsername, nextPasswordHash, nextPhone, target.id]
      );
      const updatedUser = updatedUserRes.rows[0];

      if (currentReq.has_password_change && currentReq.new_password_hash) {
        await deleteUserSessions(client, target.id);
      }

      const detailsFields = {
        email: nextEmail,
        designation: nextDesignation
      };
      if (currentReq.has_password_change && currentReq.new_credential_encrypted) {
        detailsFields.credentialEncrypted = currentReq.new_credential_encrypted;
      }
      const savedExtra = await upsertUserProfileDetails(client, target.id, detailsFields, config);

      await client.query(
        `UPDATE profile_change_requests
         SET status = 'approved',
             reviewed_by = $1,
             reviewed_at = NOW(),
             review_comment = $2
         WHERE id = $3`,
        [req.user.id, reviewComment, currentReq.id]
      );

      const oldParts = [];
      const newParts = [];
      if (currentReq.old_name !== nextName) { oldParts.push(`Name: ${currentReq.old_name}`); newParts.push(`Name: ${nextName}`); }
      if (currentReq.old_designation !== nextDesignation) { oldParts.push(`Designation: ${currentReq.old_designation || "Default"}`); newParts.push(`Designation: ${nextDesignation || "Default"}`); }
      if (currentReq.old_phone !== nextPhone) { oldParts.push(`Phone: ${currentReq.old_phone || "None"}`); newParts.push(`Phone: ${nextPhone || "None"}`); }
      if (currentReq.old_email !== nextEmail) { oldParts.push(`Mail ID: ${currentReq.old_email || "None"}`); newParts.push(`Mail ID: ${nextEmail || "None"}`); }
      if (currentReq.old_username !== nextUsername) { oldParts.push(`User ID: ${currentReq.old_username}`); newParts.push(`User ID: ${nextUsername}`); }
      if (currentReq.has_password_change) { oldParts.push("Password: [protected]"); newParts.push("Password: [updated]"); }

      await insertAuditLog(client, {
        actor: req.user,
        action: "profile_change_approved",
        entity: currentReq.request_code || updatedUser.employee_code,
        oldValue: oldParts.join("; ") || "Unchanged",
        newValue: newParts.join("; ") || "Updated",
        summary: `Approved profile change request ${currentReq.request_code} for ${updatedUser.name} (${updatedUser.employee_code}).`
      });

      const refreshed = await findProfileRequestByParam(client, currentReq.id);
      await client.query("COMMIT");

      return res.json({
        request: formatProfileRequest(refreshed),
        employee: buildEmployeeProfilePayload(updatedUser, savedExtra, config, { includePassword: true })
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.post("/profile-requests/:reqId/reject", requireRole("admin"), async (req, res, next) => {
    if (req.user.impersonatedBy) {
      return res.status(403).json({ error: "Return to Admin portal before rejecting profile requests." });
    }
    const reviewComment = String(req.body.comment || req.body.reviewComment || "").trim();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const currentReq = await findProfileRequestByParam(client, req.params.reqId);
      if (!currentReq) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Profile change request was not found." });
      }
      if (currentReq.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: `This profile request is already ${currentReq.status}.` });
      }

      await client.query(
        `UPDATE profile_change_requests
         SET status = 'rejected',
             reviewed_by = $1,
             reviewed_at = NOW(),
             review_comment = $2
         WHERE id = $3`,
        [req.user.id, reviewComment, currentReq.id]
      );

      await insertAuditLog(client, {
        actor: req.user,
        action: "profile_change_rejected",
        entity: currentReq.request_code || currentReq.employee_code,
        oldValue: `${currentReq.old_name} (${currentReq.old_username})`,
        newValue: `Rejected${reviewComment ? ": " + reviewComment : ""}`,
        summary: `Rejected profile change request ${currentReq.request_code} for ${currentReq.employee_name}.`
      });

      const refreshed = await findProfileRequestByParam(client, currentReq.id);
      await client.query("COMMIT");
      return res.json({ request: formatProfileRequest(refreshed) });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.get("/:id/profile", requireAuth, async (req, res, next) => {
    try {
      const target = await findUserByParam(pool, req.params.id);
      if (!target) {
        return res.status(404).json({ error: "Employee profile was not found." });
      }

      if (req.user.role !== "admin" && target.id !== req.user.id) {
        return res.status(403).json({ error: "You may only view your own staff profile." });
      }

      const [attAndFingers, extraDetails, reqRes] = await Promise.all([
        (async () => {
          try {
            const combinedAttRes = await pool.query(
              `SELECT id, attendance_date, check_in_at, check_out_at, duration_minutes,
                      method, check_out_method, approval_status, status, entered_by_admin, is_simulated,
                      entry_reason, check_out_reason,
                      (SELECT COALESCE(json_agg(json_build_object('finger_position', f.finger_position, 'enrolled_at', f.enrolled_at, 'is_simulated', f.is_simulated)), '[]'::json)
                       FROM fingerprint_templates f WHERE f.user_id = $1) AS fingers_json
               FROM attendance_records
               WHERE user_id = $1
               ORDER BY attendance_date DESC
               LIMIT 10`,
              [target.id]
            );
            if (
              combinedAttRes.rows.length > 0 &&
              Object.prototype.hasOwnProperty.call(combinedAttRes.rows[0], "fingers_json")
            ) {
              return {
                attRows: combinedAttRes.rows,
                fingerRows: combinedAttRes.rows[0].fingers_json || []
              };
            }
          } catch (sqlErr) {
            if (!/Unsupported query|Unhandled.*SQL/i.test(String(sqlErr && sqlErr.message))) {
              throw sqlErr;
            }
          }
          const [fRes, aRes] = await Promise.all([
            pool.query(
              `SELECT finger_position, enrolled_at, is_simulated
               FROM fingerprint_templates
               WHERE user_id = $1`,
              [target.id]
            ),
            pool.query(
              `SELECT id, attendance_date, check_in_at, check_out_at, duration_minutes,
                      method, check_out_method, approval_status, status, entered_by_admin, is_simulated,
                      entry_reason, check_out_reason
               FROM attendance_records
               WHERE user_id = $1
               ORDER BY attendance_date DESC
               LIMIT 10`,
              [target.id]
            )
          ]);
          return { attRows: aRes.rows, fingerRows: fRes.rows };
        })(),
        loadUserProfileDetails(pool, target.id),
        safeProfileQuery(
          pool,
          `SELECT r.*, u.employee_code, u.name AS employee_name, u.role,
                  rev.name AS reviewed_by_name
           FROM profile_change_requests r
           JOIN users u ON u.id = r.user_id
           LEFT JOIN users rev ON rev.id = r.reviewed_by
           WHERE r.user_id = $1
           ORDER BY r.requested_at DESC, r.id DESC
           LIMIT 5`,
          [target.id]
        )
      ]);

      const canSeeCredential = req.user.role === "admin" || target.id === req.user.id;
      const formattedReqs = reqRes.rows.map(formatProfileRequest);

      return res.json({
        employee: buildEmployeeProfilePayload(target, extraDetails, config, {
          includePassword: canSeeCredential
        }),
        fingers: formatFingerList(attAndFingers.fingerRows),
        profileRequests: formattedReqs,
        pendingProfileRequest: formattedReqs.find((r) => r.status === "pending") || null,
        recentAttendance: attAndFingers.attRows.map((r) => ({
          id: r.id,
          attendanceDate: String(r.attendance_date).slice(0, 10),
          checkInAt: r.check_in_at,
          checkOutAt: r.check_out_at,
          durationMinutes: r.duration_minutes,
          method: r.method,
          checkOutMethod: r.check_out_method,
          approvalStatus: r.approval_status,
          status: r.status,
          enteredByAdmin: r.entered_by_admin,
          isSimulated: Boolean(r.is_simulated)
        }))
      });
    } catch (err) {
      return next(err);
    }
  });

  router.put("/:id/profile", requireRole("admin"), async (req, res, next) => {
    if (req.user.impersonatedBy) {
      return res.status(403).json({ error: "Staff members must submit a profile change request for admin approval." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await findUserByParam(client, req.params.id);
      if (!current) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Employee profile was not found." });
      }

      const currentExtra = await loadUserProfileDetails(client, current.id);
      const nextName = req.body.name !== undefined ? String(req.body.name || "").trim() : current.name;
      const nextUsername =
        req.body.username !== undefined
          ? String(req.body.username || "").trim().toLowerCase()
          : current.username.toLowerCase();
      const nextPhone = req.body.phone !== undefined ? String(req.body.phone || "").trim() : (current.phone || "");
      const nextEmail = req.body.email !== undefined ? String(req.body.email || "").trim() : currentExtra.email;
      const nextDesignation =
        req.body.designation !== undefined ? String(req.body.designation || "").trim() : currentExtra.designation;
      const nextPassword = req.body.password !== undefined ? String(req.body.password) : "";

      if (!nextName || nextName.length > 120 || hasControlChars(nextName)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid full name (up to 120 characters)." });
      }
      if (nextDesignation.length > 120 || hasControlChars(nextDesignation)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Designation must be under 120 characters." });
      }
      if (nextPhone.length > 32 || hasControlChars(nextPhone)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid phone number." });
      }
      if (!nextUsername || nextUsername.length < 3 || nextUsername.length > 64 || /\s/.test(nextUsername) || hasControlChars(nextUsername)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a User ID (3-64 characters, no spaces)." });
      }
      if (!isValidEmail(nextEmail)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid mail ID." });
      }
      if (nextPassword && (nextPassword.length < 6 || nextPassword.length > 128 || nextPassword.includes("\x00"))) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Password must be between 6 and 128 characters." });
      }

      if (nextUsername !== current.username.toLowerCase()) {
        const dup = await client.query(
          "SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2",
          [nextUsername, current.id]
        );
        if (dup.rows.length > 0) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "That User ID is already in use." });
        }
      }

      const passwordHash = nextPassword ? await bcrypt.hash(nextPassword, BCRYPT_ROUNDS) : current.password_hash;
      const updatedRes = await client.query(
        `UPDATE users
         SET name = $1, username = $2, password_hash = $3, phone = $4
         WHERE id = $5
         RETURNING ${SAFE_USER_SELECT_COLS}`,
        [nextName, nextUsername, passwordHash, nextPhone, current.id]
      );
      const updated = updatedRes.rows[0];
      if (nextPassword) {
        const currentCookieToken = req.cookies && config.cookieName ? req.cookies[config.cookieName] : "";
        await deleteUserSessions(
          client,
          current.id,
          current.id === req.user.id && currentCookieToken && config.sessionSecret
            ? { exceptRawToken: currentCookieToken, secret: config.sessionSecret }
            : {}
        );
      }
      const savedExtra = await upsertUserProfileDetails(
        client,
        current.id,
        {
          email: nextEmail,
          designation: nextDesignation,
          plainPassword: nextPassword || undefined
        },
        config
      );

      await insertAuditLog(client, {
        actor: req.user,
        action: "profile_updated",
        entity: updated.employee_code,
        oldValue: `${current.name} (${current.username})`,
        newValue: `${nextName} (${nextUsername})${nextPassword ? ", password updated" : ""}`,
        summary: `Updated profile details for ${updated.name} (${updated.employee_code}).`
      });

      await client.query("COMMIT");
      return res.json({
        employee: buildEmployeeProfilePayload(updated, savedExtra, config, { includePassword: true })
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.post("/:id/profile-requests", requireAuth, async (req, res, next) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const target = await findUserByParam(client, req.params.id);
      if (!target) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Employee profile was not found." });
      }
      const isRealAdmin = req.user.role === "admin" && !req.user.impersonatedBy;
      if (!isRealAdmin && target.id !== req.user.id) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "You may only submit profile change requests for your own account." });
      }

      const existingPending = await client.query(
        `SELECT id FROM profile_change_requests WHERE user_id = $1 AND status = 'pending' LIMIT 1`,
        [target.id]
      );
      if (existingPending.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "A profile change request is already pending admin approval for this account."
        });
      }

      const currentExtra = await loadUserProfileDetails(client, target.id);
      const effectiveOldDesignation = currentExtra.designation || getRoleLabel(target.role);
      const nextName = req.body.name !== undefined ? String(req.body.name || "").trim() : target.name;
      const nextDesignation =
        req.body.designation !== undefined ? String(req.body.designation || "").trim() : effectiveOldDesignation;
      const nextPhone = req.body.phone !== undefined ? String(req.body.phone || "").trim() : (target.phone || "");
      const nextEmail = req.body.email !== undefined ? String(req.body.email || "").trim() : currentExtra.email;
      const nextUsername =
        req.body.username !== undefined
          ? String(req.body.username || "").trim().toLowerCase()
          : target.username.toLowerCase();
      const nextPassword = req.body.password !== undefined ? String(req.body.password) : "";
      const reason = String(req.body.reason || "").trim();

      if (!nextName || nextName.length > 120 || hasControlChars(nextName)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid full name (up to 120 characters)." });
      }
      if (nextDesignation.length > 120 || hasControlChars(nextDesignation)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Designation must be under 120 characters." });
      }
      if (nextPhone.length > 32 || hasControlChars(nextPhone)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid phone number." });
      }
      if (reason.length > 500 || reason.includes("\x00")) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Reason must be under 500 characters." });
      }
      if (!nextUsername || nextUsername.length < 3 || nextUsername.length > 64 || /\s/.test(nextUsername) || hasControlChars(nextUsername)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a User ID (3-64 characters, no spaces)." });
      }
      if (!isValidEmail(nextEmail)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Enter a valid mail ID." });
      }
      if (nextPassword && (nextPassword.length < 6 || nextPassword.length > 128 || nextPassword.includes("\x00"))) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "New password must be between 6 and 128 characters." });
      }

      if (nextUsername !== target.username.toLowerCase()) {
        const dup = await client.query(
          "SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2",
          [nextUsername, target.id]
        );
        if (dup.rows.length > 0) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "That User ID is already in use." });
        }
      }

      const changed =
        nextName !== target.name ||
        nextDesignation !== effectiveOldDesignation ||
        nextPhone !== (target.phone || "") ||
        nextEmail !== currentExtra.email ||
        nextUsername !== target.username.toLowerCase() ||
        Boolean(nextPassword);

      if (!changed) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Change at least one field before confirming." });
      }

      const newPasswordHash = nextPassword ? await bcrypt.hash(nextPassword, BCRYPT_ROUNDS) : "";
      const newCredEnc = nextPassword ? encryptPortalPassword(nextPassword, config) : "";

      const inserted = await client.query(
        `INSERT INTO profile_change_requests (
           user_id, old_name, old_designation, old_phone, old_email, old_username,
           new_name, new_designation, new_phone, new_email, new_username,
           new_password_hash, new_credential_encrypted, has_password_change, reason
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING id`,
        [
          target.id,
          target.name,
          effectiveOldDesignation,
          target.phone || "",
          currentExtra.email,
          target.username,
          nextName,
          nextDesignation,
          nextPhone,
          nextEmail,
          nextUsername,
          newPasswordHash,
          newCredEnc,
          Boolean(nextPassword),
          reason
        ]
      );

      const createdReq = await findProfileRequestByParam(client, inserted.rows[0].id);

      await insertAuditLog(client, {
        actor: req.user,
        action: "profile_change_requested",
        entity: createdReq.request_code || target.employee_code,
        oldValue: `${target.name} (${target.username})`,
        newValue: `Requested ${nextName} (${nextUsername})${nextPassword ? ", password change" : ""}`,
        summary: `${target.name} (${target.employee_code}) submitted profile change request ${createdReq.request_code} for admin approval.`
      });

      await client.query("COMMIT");
      return res.status(201).json({ request: formatProfileRequest(createdReq) });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.get("/:id/fingers", requireRole("admin"), async (req, res, next) => {
    try {
      const target = await findUserByParam(pool, req.params.id);
      if (!target) {
        return res.status(404).json({ error: "Employee was not found." });
      }

      const fingerRes = await pool.query(
        `SELECT finger_position, enrolled_at, is_simulated
         FROM fingerprint_templates
         WHERE user_id = $1`,
        [target.id]
      );

      return res.json({
        employee: toSafeUser(target),
        fingers: formatFingerList(fingerRes.rows),
        scanner: scannerAdapter.getStatus()
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/fingers", requireRole("admin"), async (req, res, next) => {
    const fingerPosition = String(req.body.fingerPosition || "").trim().toLowerCase();
    const rawTemplate = req.body.protectedTemplate ? String(req.body.protectedTemplate) : "";

    if (!FINGER_POSITIONS.includes(fingerPosition)) {
      return res.status(400).json({ error: "Finger position must be thumb, index, or middle." });
    }

    // Never accept simulator templates unless SCANNER_MODE=simulator
    if (rawTemplate && /^sim-tpl-/i.test(rawTemplate) && scannerAdapter.mode !== "simulator") {
      return res.status(403).json({
        error: "Simulator templates are rejected unless SCANNER_MODE=simulator."
      });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const target = await findUserByParam(client, req.params.id);
      if (!target) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Employee was not found." });
      }

      // Enroll endpoint only marks a finger enrolled when the scanner adapter returns a template
      const scanRes = scannerAdapter.enroll(target, fingerPosition, {
        protectedTemplate: rawTemplate,
        outcome: req.body.outcome
      });

      if (!scanRes.ok || !scanRes.protectedTemplate) {
        await client.query("ROLLBACK");
        return res.status(scanRes.httpStatus || 503).json({
          error: scanRes.error,
          status: scanRes.status
        });
      }

      const existingRes = await client.query(
        `SELECT id FROM fingerprint_templates WHERE user_id = $1 AND finger_position = $2`,
        [target.id, fingerPosition]
      );
      const alreadyEnrolled = existingRes.rows.length > 0;
      const templateHash = protectTemplate(
        `${target.employee_code}:${fingerPosition}:${scanRes.protectedTemplate}`,
        config.biometricKey || config.sessionSecret
      );
      const isSimulated = Boolean(scanRes.isSimulated);

      await client.query(
        `INSERT INTO fingerprint_templates (user_id, finger_position, template_hash, is_simulated, enrolled_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, finger_position)
         DO UPDATE SET template_hash = EXCLUDED.template_hash, is_simulated = EXCLUDED.is_simulated, enrolled_at = NOW(), enrolled_by = EXCLUDED.enrolled_by`,
        [target.id, fingerPosition, templateHash, isSimulated, req.user.id]
      );

      await insertAuditLog(client, {
        actor: req.user,
        action: "finger_enrolled",
        entity: target.employee_code,
        oldValue: alreadyEnrolled ? `${fingerPosition}: Enrolled` : `${fingerPosition}: Not enrolled`,
        newValue: `${fingerPosition}: Protected template stored${isSimulated ? " (simulated)" : ""}`,
        summary: `Enrolled ${fingerPosition} finger for ${target.name} (${target.employee_code})${isSimulated ? " [simulator]" : ""}.`
      });

      const fingerRes = await client.query(
        `SELECT finger_position, enrolled_at, is_simulated FROM fingerprint_templates WHERE user_id = $1`,
        [target.id]
      );

      await client.query("COMMIT");
      return res.status(201).json({
        employee: toSafeUser(target),
        fingers: formatFingerList(fingerRes.rows)
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  return router;
}

module.exports = {
  createEmployeesRouter,
  FINGER_POSITIONS,
  formatFingerList
};
