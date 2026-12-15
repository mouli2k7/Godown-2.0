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
      let entries = result.rows.map(formatAuditRow);

      const dateFrom = req.query.dateFrom ? String(req.query.dateFrom).trim() : "";
      const dateTo = req.query.dateTo ? String(req.query.dateTo).trim() : "";
      const person = req.query.person ? String(req.query.person).trim().toLowerCase() : "";
      const type = req.query.type ? String(req.query.type).trim() : "";
      const entity = req.query.entity ? String(req.query.entity).trim().toLowerCase() : "";

      if (dateFrom) {
        entries = entries.filter((e) => {
          const istDate = new Date(new Date(e.time).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
          return istDate >= dateFrom;
        });
      }
      if (dateTo) {
        entries = entries.filter((e) => {
          const istDate = new Date(new Date(e.time).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
          return istDate <= dateTo;
        });
      }
      if (person) {
        entries = entries.filter((e) => (e.actor || "").toLowerCase().includes(person));
      }
      if (type && type !== "all") {
        entries = entries.filter((e) => e.action === type);
      }
      if (entity) {
        entries = entries.filter((e) => (e.entity || "").toLowerCase().includes(entity));
      }

      return res.json({ entries });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAuditRouter
};
