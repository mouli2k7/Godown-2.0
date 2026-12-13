const express = require("express");
const { requireRole } = require("../middleware/auth");
const { formatAuditRow } = require("../services/auditService");

function createAuditRouter({ pool }) {
  const router = express.Router();

  router.use(requireRole("admin"));

  router.get("/", async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT id, entry_code, time, actor, actor_id, actor_role, action, entity, old_value, new_value, summary
         FROM audit_log
         ORDER BY time DESC, id DESC`
      );
      return res.json({ entries: result.rows.map(formatAuditRow) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAuditRouter
};
