const crypto = require("crypto");
const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { insertAuditLog } = require("../services/auditService");
const { toSafeUser, findUserByParam } = require("../services/userService");
const { encryptAesGcm } = require("../utils/cryptoBox");

const FINGER_POSITIONS = ["thumb", "index", "middle"];

function protectTemplate(rawTemplate, secret) {
  const keyMaterial = secret || "hpg-template-protect";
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

  router.get("/:id/profile", requireAuth, async (req, res, next) => {
    try {
      const target = await findUserByParam(pool, req.params.id);
      if (!target) {
        return res.status(404).json({ error: "Employee profile was not found." });
      }

      if (req.user.role !== "admin" && target.id !== req.user.id) {
        return res.status(403).json({ error: "You may only view your own staff profile." });
      }

      const fingerRes = await pool.query(
        `SELECT finger_position, enrolled_at, is_simulated
         FROM fingerprint_templates
         WHERE user_id = $1`,
        [target.id]
      );

      const attRes = await pool.query(
        `SELECT id, attendance_date, check_in_at, check_out_at, duration_minutes,
                method, check_out_method, approval_status, status, entered_by_admin, is_simulated,
                entry_reason, check_out_reason
         FROM attendance_records
         WHERE user_id = $1
         ORDER BY attendance_date DESC
         LIMIT 10`,
        [target.id]
      );

      return res.json({
        employee: toSafeUser(target),
        fingers: formatFingerList(fingerRes.rows),
        recentAttendance: attRes.rows.map((r) => ({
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
