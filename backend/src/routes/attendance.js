const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { requireTrustedKiosk } = require("../middleware/kiosk");
const { insertAuditLog } = require("../services/auditService");
const { findUserByParam } = require("../services/userService");
const { getIstDateString, formatIstDateTime, formatDateOnly } = require("../utils/dateIst");
const { parsePagination } = require("../utils/pagination");
const { isValidRole } = require("../permissions");

const REPEAT_SCAN_WINDOW_MS = 60 * 1000;

function formatAttendanceRow(row) {
  return {
    id: row.id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    role: row.employee_role,
    attendanceDate: formatDateOnly(row.attendance_date),
    checkInAt: row.check_in_at,
    checkOutAt: row.check_out_at,
    durationMinutes: row.duration_minutes !== null && row.duration_minutes !== undefined
      ? Number(row.duration_minutes)
      : null,
    method: row.method,
    checkOutMethod: row.check_out_method || null,
    verificationResult: row.verification_result,
    approvalStatus: row.approval_status,
    status: row.status,
    enteredByName: row.entered_by_name || null,
    enteredAt: row.entered_at || null,
    entryReason: row.entry_reason || "",
    enteredByAdmin: Boolean(row.entered_by_admin),
    isSimulated: Boolean(row.is_simulated),
    checkOutEnteredByName: row.checkout_entered_by_name || null,
    checkOutEnteredAt: row.check_out_entered_at || null,
    checkOutReason: row.check_out_reason || "",
    reviewedByName: row.reviewed_by_name || null,
    reviewedAt: row.reviewed_at || null,
    reviewNote: row.review_note || "",
    lastScanAt: row.last_scan_at || null
  };
}

function summarizeAttendance(records) {
  let presentCount = 0;
  let incompleteCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  let totalApprovedMinutes = 0;

  for (const r of records) {
    if (r.approvalStatus === "pending") {
      pendingCount += 1;
      continue;
    }
    if (r.approvalStatus === "rejected") {
      rejectedCount += 1;
      continue;
    }
    // Only approved records count toward present, incomplete, and total working hours.
    if (r.status === "present") {
      presentCount += 1;
      if (typeof r.durationMinutes === "number" && r.durationMinutes >= 0) {
        totalApprovedMinutes += r.durationMinutes;
      }
    } else if (r.status === "incomplete") {
      incompleteCount += 1;
    }
  }

  return {
    presentCount,
    incompleteCount,
    pendingCount,
    rejectedCount,
    totalApprovedMinutes
  };
}

const ATTENDANCE_BASE_SELECT = `
  SELECT
    ar.id,
    ar.user_id,
    u.employee_code,
    u.name AS employee_name,
    u.role AS employee_role,
    ar.attendance_date,
    ar.check_in_at,
    ar.check_out_at,
    ar.duration_minutes,
    ar.method,
    ar.check_out_method,
    ar.verification_result,
    ar.approval_status,
    ar.status,
    ent.name AS entered_by_name,
    ar.entered_at,
    ar.entry_reason,
    ar.entered_by_admin,
    ar.is_simulated,
    co_ent.name AS checkout_entered_by_name,
    ar.check_out_entered_at,
    ar.check_out_reason,
    rev.name AS reviewed_by_name,
    ar.reviewed_at,
    ar.review_note,
    ar.last_scan_at
  FROM attendance_records ar
  JOIN users u ON u.id = ar.user_id
  LEFT JOIN users ent ON ent.id = ar.entered_by
  LEFT JOIN users co_ent ON co_ent.id = ar.check_out_entered_by
  LEFT JOIN users rev ON rev.id = ar.reviewed_by
`;

function createAttendanceRouter({ pool, config, scannerAdapter }) {
  const router = express.Router();
  const requireAttendanceKiosk = requireTrustedKiosk({ pool, config, scope: "attendance" });

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const isAdmin = req.user.role === "admin";
      const requestedEmployee = req.query.employeeId ? String(req.query.employeeId).trim() : "";
      const requestedCategory = req.query.category ? String(req.query.category).trim() : "";
      const requestedStatus = req.query.status ? String(req.query.status).trim() : "";
      const dateFrom = req.query.dateFrom ? String(req.query.dateFrom).trim() : "";
      const dateTo = req.query.dateTo ? String(req.query.dateTo).trim() : "";
      const { limit, offset } = parsePagination(req.query, { defaultLimit: 200, maxLimit: 500 });

      if (!isAdmin) {
        if (
          requestedEmployee &&
          requestedEmployee.toLowerCase() !== req.user.employeeCode.toLowerCase() &&
          requestedEmployee !== String(req.user.id)
        ) {
          return res.status(403).json({ error: "You may only view your own attendance history." });
        }
        if (requestedCategory && requestedCategory !== "all" && requestedCategory !== req.user.role) {
          return res.status(403).json({ error: "You may only view your own attendance history." });
        }
      }

      try {
        const where = [];
        const params = [];
        if (!isAdmin) {
          params.push(Number(req.user.id));
          where.push(`ar.user_id = $${params.length}`);
        } else {
          if (requestedEmployee && requestedEmployee !== "all") {
            params.push(requestedEmployee.toLowerCase());
            where.push(`LOWER(u.employee_code) = $${params.length}`);
          }
          if (requestedCategory && requestedCategory !== "all") {
            params.push(requestedCategory);
            where.push(`u.role = $${params.length}`);
          }
        }
        if (requestedStatus && requestedStatus !== "all") {
          params.push(requestedStatus);
          where.push(`ar.status = $${params.length}`);
        }
        if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
          params.push(dateFrom);
          where.push(`ar.attendance_date >= $${params.length}::date`);
        }
        if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
          params.push(dateTo);
          where.push(`ar.attendance_date <= $${params.length}::date`);
        }
        const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
        const rowParams = [...params, limit + 1, offset];
        const limitParam = `$${rowParams.length - 1}`;
        const offsetParam = `$${rowParams.length}`;

        const [sumRes, pageRes] = await Promise.all([
          pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE ar.approval_status = 'pending')::int AS pending_count,
               COUNT(*) FILTER (WHERE ar.approval_status = 'rejected')::int AS rejected_count,
               COUNT(*) FILTER (WHERE ar.approval_status = 'approved' AND ar.status = 'present')::int AS present_count,
               COUNT(*) FILTER (WHERE ar.approval_status = 'approved' AND ar.status = 'incomplete')::int AS incomplete_count,
               COALESCE(SUM(ar.duration_minutes) FILTER (WHERE ar.approval_status = 'approved' AND ar.status = 'present' AND ar.duration_minutes >= 0), 0)::int AS total_approved_minutes,
               COUNT(*)::int AS total_count
             FROM attendance_records ar
             JOIN users u ON u.id = ar.user_id
             ${whereSql}`,
            params
          ),
          pool.query(
            `${ATTENDANCE_BASE_SELECT}
             ${whereSql}
             ORDER BY ar.attendance_date DESC, ar.check_in_at DESC
             LIMIT ${limitParam} OFFSET ${offsetParam}`,
            rowParams
          )
        ]);
        const s = sumRes.rows[0];
        if (s && Object.prototype.hasOwnProperty.call(s, "present_count")) {
          const hasMore = pageRes.rows.length > limit;
          const rows = hasMore ? pageRes.rows.slice(0, limit) : pageRes.rows;
          return res.json({
            records: rows.map(formatAttendanceRow),
            summary: {
              presentCount: Number(s.present_count || 0),
              incompleteCount: Number(s.incomplete_count || 0),
              pendingCount: Number(s.pending_count || 0),
              rejectedCount: Number(s.rejected_count || 0),
              totalApprovedMinutes: Number(s.total_approved_minutes || 0)
            },
            total: Number(s.total_count || 0),
            limit,
            offset,
            hasMore
          });
        }
      } catch (sqlErr) {
        if (!/Unsupported query|Unhandled.*SQL/i.test(String(sqlErr && sqlErr.message))) {
          throw sqlErr;
        }
      }

      const result = await pool.query(
        `${ATTENDANCE_BASE_SELECT}
         ORDER BY ar.attendance_date DESC, ar.check_in_at DESC`
      );

      const allFormatted = result.rows.map(formatAttendanceRow);
      const filtered = allFormatted.filter((row) => {
        if (!isAdmin && row.employeeCode !== req.user.employeeCode) {
          return false;
        }
        if (isAdmin && requestedEmployee && requestedEmployee !== "all") {
          if (row.employeeCode.toLowerCase() !== requestedEmployee.toLowerCase()) {
            return false;
          }
        }
        if (isAdmin && requestedCategory && requestedCategory !== "all") {
          if (row.role !== requestedCategory) return false;
        }
        if (requestedStatus && requestedStatus !== "all") {
          if (row.status !== requestedStatus) return false;
        }
        if (dateFrom && row.attendanceDate < dateFrom) return false;
        if (dateTo && row.attendanceDate > dateTo) return false;
        return true;
      });

      const sliced = filtered.slice(offset, offset + limit);
      return res.json({
        records: sliced,
        summary: summarizeAttendance(filtered),
        total: filtered.length,
        limit,
        offset,
        hasMore: offset + limit < filtered.length
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/today", requireRole("admin", "office"), async (req, res, next) => {
    try {
      const todayIst = getIstDateString();
      const result = await pool.query(
        `${ATTENDANCE_BASE_SELECT}
         WHERE ar.attendance_date = $1
         ORDER BY COALESCE(ar.last_scan_at, ar.check_in_at) DESC`,
        [todayIst]
      );
      return res.json({
        attendanceDate: todayIst,
        records: result.rows.map(formatAttendanceRow)
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/scan", requireRole("admin", "office"), requireAttendanceKiosk, async (req, res, next) => {
    const employeeId = String(req.body.employeeId || "").trim();
    const fingerPosition = req.body.fingerPosition
      ? String(req.body.fingerPosition).trim().toLowerCase()
      : "";

    const scannerStatus = scannerAdapter.getStatus();
    if (!scannerStatus.available) {
      return res.status(scannerStatus.mode === "device" ? 501 : 503).json({
        error: scannerStatus.message,
        status: scannerStatus.mode === "device" ? "not_implemented" : "unavailable"
      });
    }

    if (!employeeId) {
      return res.status(400).json({ error: "Select or identify an employee before scanning." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const employee = await findUserByParam(client, employeeId);
      const idRes = scannerAdapter.identify(employee && employee.active ? [employee] : [], {
        employeeId,
        fingerPosition,
        outcome: req.body.outcome
      });

      if (!idRes.ok) {
        await client.query("ROLLBACK");
        return res.status(idRes.httpStatus || 404).json({ error: idRes.error, status: idRes.status });
      }

      const fingerRes = await client.query(
        `SELECT finger_position FROM fingerprint_templates WHERE user_id = $1`,
        [employee.id]
      );
      const enrolledPositions = fingerRes.rows.map((r) => r.finger_position);
      if (enrolledPositions.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          error: `${employee.name} has no enrolled fingerprints. Enroll at least one finger first.`
        });
      }
      if (fingerPosition && !enrolledPositions.includes(fingerPosition)) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          error: `Selected finger (${fingerPosition}) is not enrolled for ${employee.name}.`
        });
      }

      const now = new Date();
      const todayIst = getIstDateString(now);
      const isSimulated = Boolean(idRes.isSimulated);
      const verificationResult = isSimulated ? "simulated" : "matched";

      const existingRes = await client.query(
        `SELECT id, user_id, attendance_date, check_in_at, check_out_at, duration_minutes,
                method, check_out_method, approval_status, status, last_scan_at
         FROM attendance_records
         WHERE user_id = $1 AND attendance_date = $2`,
        [employee.id, todayIst]
      );

      if (existingRes.rows.length === 0) {
        const inserted = await client.query(
          `INSERT INTO attendance_records
           (user_id, attendance_date, check_in_at, method, verification_result, approval_status, status, is_simulated, last_scan_at)
           VALUES ($1, $2, $3, 'scanner', $4, 'approved', 'incomplete', $5, $3)
           RETURNING id`,
          [employee.id, todayIst, now, verificationResult, isSimulated]
        );

        const fullRow = await client.query(
          `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
          [inserted.rows[0].id]
        );
        await client.query("COMMIT");
        return res.status(201).json({
          action: "checked_in",
          ignored: false,
          message: `${employee.name} checked in at ${formatIstDateTime(now)}.`,
          record: formatAttendanceRow(fullRow.rows[0])
        });
      }

      const current = existingRes.rows[0];
      const lastScanTime = current.last_scan_at || current.check_out_at || current.check_in_at;
      if (lastScanTime && now.getTime() - new Date(lastScanTime).getTime() < REPEAT_SCAN_WINDOW_MS) {
        const fullRow = await client.query(
          `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
          [current.id]
        );
        await client.query("COMMIT");
        return res.json({
          action: "already_scanned",
          ignored: true,
          message: `Already scanned for ${employee.name}. Repeated scan within one minute was ignored.`,
          record: formatAttendanceRow(fullRow.rows[0])
        });
      }

      if (current.approval_status === "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: `${employee.name} already has a pending manual attendance entry for today.`
        });
      }

      if (current.approval_status === "rejected") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: `${employee.name} has a rejected manual entry for today.`
        });
      }

      if (current.check_out_at) {
        const fullRow = await client.query(
          `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
          [current.id]
        );
        await client.query("COMMIT");
        return res.json({
          action: "already_completed",
          ignored: true,
          message: `${employee.name} already checked in and checked out today.`,
          record: formatAttendanceRow(fullRow.rows[0])
        });
      }

      const checkInMs = new Date(current.check_in_at).getTime();
      const durationMinutes = Math.max(0, Math.round((now.getTime() - checkInMs) / 60000));

      await client.query(
        `UPDATE attendance_records
         SET check_out_at = $1,
             check_out_method = 'scanner',
             duration_minutes = $2,
             status = 'present',
             last_scan_at = $1
         WHERE id = $3`,
        [now, durationMinutes, current.id]
      );

      const fullRow = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [current.id]
      );
      await client.query("COMMIT");
      return res.json({
        action: "checked_out",
        ignored: false,
        message: `${employee.name} checked out at ${formatIstDateTime(now)}.`,
        record: formatAttendanceRow(fullRow.rows[0])
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.post("/manual", requireRole("admin", "office"), async (req, res, next) => {
    const employeeId = String(req.body.employeeId || "").trim();
    const attendanceDate = String(req.body.attendanceDate || "").trim();
    const checkInRaw = req.body.checkInAt;
    const checkOutRaw = req.body.checkOutAt || null;
    const reason = String(req.body.reason || "").trim();

    if (!employeeId) {
      return res.status(400).json({ error: "Select an employee." });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
      return res.status(400).json({ error: "Enter a valid attendance date." });
    }
    if (!checkInRaw) {
      return res.status(400).json({ error: "Enter the check-in time." });
    }
    if (!reason) {
      return res.status(400).json({ error: "Enter a reason for the manual attendance entry." });
    }

    const checkInDate = new Date(checkInRaw);
    if (Number.isNaN(checkInDate.getTime())) {
      return res.status(400).json({ error: "Enter a valid check-in date and time." });
    }

    let checkOutDate = null;
    let durationMinutes = null;
    if (checkOutRaw) {
      checkOutDate = new Date(checkOutRaw);
      if (Number.isNaN(checkOutDate.getTime())) {
        return res.status(400).json({ error: "Enter a valid check-out date and time." });
      }
      if (checkOutDate.getTime() < checkInDate.getTime()) {
        return res.status(400).json({ error: "Check-out time cannot be earlier than check-in time." });
      }
      durationMinutes = Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000);
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const target = await findUserByParam(client, employeeId);
      if (!target || !target.active) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Active employee was not found." });
      }

      const existing = await client.query(
        `SELECT id FROM attendance_records WHERE user_id = $1 AND attendance_date = $2`,
        [target.id, attendanceDate]
      );
      if (existing.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: `An attendance record already exists for ${target.name} on ${attendanceDate}.`
        });
      }

      const isAdminActor = req.user.role === "admin";
      const approvalStatus = isAdminActor ? "approved" : "pending";
      const status = isAdminActor ? (checkOutDate ? "present" : "incomplete") : "pending";
      const now = new Date();

      const inserted = await client.query(
        `INSERT INTO attendance_records (
           user_id, attendance_date, check_in_at, check_out_at, duration_minutes,
           method, check_out_method, verification_result, approval_status, status,
           entered_by, entered_at, entry_reason, entered_by_admin,
           reviewed_by, reviewed_at
         )
         VALUES ($1, $2, $3, $4, $5, 'manual', $6, 'manual_entry', $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id`,
        [
          target.id,
          attendanceDate,
          checkInDate,
          checkOutDate,
          durationMinutes,
          checkOutDate ? "manual" : null,
          approvalStatus,
          status,
          req.user.id,
          now,
          reason,
          isAdminActor,
          isAdminActor ? req.user.id : null,
          isAdminActor ? now : null
        ]
      );

      const newSummary = `Date: ${attendanceDate}; In: ${formatIstDateTime(checkInDate)}${
        checkOutDate ? `; Out: ${formatIstDateTime(checkOutDate)}` : ""
      }; Status: ${approvalStatus}; Reason: ${reason}`;

      await insertAuditLog(client, {
        actor: req.user,
        action: "attendance_manual_entered",
        entity: `${target.employee_code}:${attendanceDate}`,
        oldValue: "None",
        newValue: newSummary,
        summary: `${req.user.name} entered manual attendance for ${target.name} (${approvalStatus}).`
      });

      const fullRow = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [inserted.rows[0].id]
      );

      await client.query("COMMIT");
      return res.status(201).json({
        record: formatAttendanceRow(fullRow.rows[0])
      });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  router.post("/:id/checkout", requireRole("admin"), async (req, res, next) => {
    const recordId = Number(req.params.id);
    const checkOutRaw = req.body.checkOutAt;
    const reason = String(req.body.reason || "").trim();

    if (!Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ error: "Invalid attendance record ID." });
    }
    if (!checkOutRaw) {
      return res.status(400).json({ error: "Enter the check-out time." });
    }
    if (!reason) {
      return res.status(400).json({ error: "Enter why the check-out was entered manually." });
    }

    const checkOutDate = new Date(checkOutRaw);
    if (Number.isNaN(checkOutDate.getTime())) {
      return res.status(400).json({ error: "Enter a valid check-out date and time." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const currentRes = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [recordId]
      );
      if (currentRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Attendance record was not found." });
      }

      const current = currentRes.rows[0];
      if (current.approval_status !== "approved") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Approve the pending entry before entering check-out." });
      }
      if (current.check_out_at) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Check-out is already recorded for this day." });
      }

      const checkInMs = new Date(current.check_in_at).getTime();
      if (checkOutDate.getTime() < checkInMs) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Check-out time cannot be earlier than check-in time." });
      }

      const durationMinutes = Math.round((checkOutDate.getTime() - checkInMs) / 60000);
      const now = new Date();

      await client.query(
        `UPDATE attendance_records
         SET check_out_at = $1,
             check_out_method = 'manual',
             duration_minutes = $2,
             status = 'present',
             check_out_entered_by = $3,
             check_out_entered_at = $4,
             check_out_reason = $5,
             entered_by_admin = TRUE
         WHERE id = $6`,
        [checkOutDate, durationMinutes, req.user.id, now, reason, recordId]
      );

      await insertAuditLog(client, {
        actor: req.user,
        action: "attendance_manual_checkout",
        entity: `${current.employee_code}:${formatDateOnly(current.attendance_date)}`,
        oldValue: "Check-out: Incomplete (none)",
        newValue: `Check-out: ${formatIstDateTime(checkOutDate)} (Entered by admin; Reason: ${reason})`,
        summary: `Admin entered forgotten check-out for ${current.employee_name}.`
      });

      const fullRow = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [recordId]
      );
      await client.query("COMMIT");
      return res.json({ record: formatAttendanceRow(fullRow.rows[0]) });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  });

  async function handleDecision(req, res, next, decision) {
    const recordId = Number(req.params.id);
    const note = String(req.body.note || "").trim();

    if (!Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({ error: "Invalid attendance record ID." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const currentRes = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [recordId]
      );
      if (currentRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Attendance record was not found." });
      }

      const current = currentRes.rows[0];
      if (current.approval_status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Only pending manual entries can be reviewed." });
      }

      const now = new Date();
      let nextApproval = decision === "approve" ? "approved" : "rejected";
      let nextStatus = "rejected";
      if (decision === "approve") {
        nextStatus = current.check_out_at ? "present" : "incomplete";
      }

      await client.query(
        `UPDATE attendance_records
         SET approval_status = $1,
             status = $2,
             reviewed_by = $3,
             reviewed_at = $4,
             review_note = $5
         WHERE id = $6`,
        [nextApproval, nextStatus, req.user.id, now, note, recordId]
      );

      await insertAuditLog(client, {
        actor: req.user,
        action: decision === "approve" ? "attendance_manual_approved" : "attendance_manual_rejected",
        entity: `${current.employee_code}:${formatDateOnly(current.attendance_date)}`,
        oldValue: `Pending (${formatIstDateTime(current.check_in_at)})`,
        newValue: `${decision === "approve" ? "Approved" : "Rejected"}${note ? ` (${note})` : ""}`,
        summary: `Admin ${decision === "approve" ? "approved" : "rejected"} manual attendance for ${current.employee_name}.`
      });

      const fullRow = await client.query(
        `${ATTENDANCE_BASE_SELECT} WHERE ar.id = $1`,
        [recordId]
      );
      await client.query("COMMIT");
      return res.json({ record: formatAttendanceRow(fullRow.rows[0]) });
    } catch (err) {
      await client.query("ROLLBACK");
      return next(err);
    } finally {
      client.release();
    }
  }

  router.post("/:id/approve", requireRole("admin"), (req, res, next) =>
    handleDecision(req, res, next, "approve")
  );

  router.post("/:id/reject", requireRole("admin"), (req, res, next) =>
    handleDecision(req, res, next, "reject")
  );

  return router;
}

module.exports = {
  createAttendanceRouter,
  formatAttendanceRow,
  summarizeAttendance
};
