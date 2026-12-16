const express = require("express");
const { requireRole } = require("../middleware/auth");
const { formatAuditRow } = require("../services/auditService");
const { getIstDayUtcBounds } = require("../utils/dateIst");
const { parsePagination } = require("../utils/pagination");

function createAuditRouter({ pool }) {
  const router = express.Router();

  router.use(requireRole("admin"));

  router.get("/", async (req, res, next) => {
    try {
      const dateFrom = req.query.dateFrom ? String(req.query.dateFrom).trim() : "";
      const dateTo = req.query.dateTo ? String(req.query.dateTo).trim() : "";
      const person = req.query.person ? String(req.query.person).trim().toLowerCase() : "";
      const type = req.query.type ? String(req.query.type).trim() : "";
      const entity = req.query.entity ? String(req.query.entity).trim().toLowerCase() : "";
      const { limit, offset } = parsePagination(req.query, { defaultLimit: 200, maxLimit: 500 });

      try {
        const where = [];
        const params = [];
        if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
          params.push(getIstDayUtcBounds(dateFrom).startIso);
          where.push(`time >= $${params.length}::timestamptz`);
        }
        if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
          params.push(getIstDayUtcBounds(dateTo).endIso);
          where.push(`time < $${params.length}::timestamptz`);
        }
        if (person) {
          params.push(`%${person}%`);
          where.push(`LOWER(COALESCE(actor, '')) LIKE $${params.length}`);
        }
        if (type && type !== "all") {
          params.push(type);
          where.push(`action = $${params.length}`);
        }
        if (entity) {
          params.push(`%${entity}%`);
          where.push(`LOWER(COALESCE(entity, '')) LIKE $${params.length}`);
        }
        const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
        params.push(limit + 1);
        const limitParam = `$${params.length}`;
        params.push(offset);
        const offsetParam = `$${params.length}`;

        const sqlResult = await pool.query(
          `SELECT id, entry_code, time, actor, actor_id, actor_role, action, entity, old_value, new_value, summary
           FROM audit_log
           ${whereSql}
           ORDER BY time DESC, id DESC
           LIMIT ${limitParam} OFFSET ${offsetParam}`,
          params
        );
        const hasMore = sqlResult.rows.length > limit;
        const rows = hasMore ? sqlResult.rows.slice(0, limit) : sqlResult.rows;
        return res.json({
          entries: rows.map(formatAuditRow),
          limit,
          offset,
          hasMore
        });
      } catch (sqlErr) {
        if (!/Unsupported query|Unhandled.*SQL/i.test(String(sqlErr && sqlErr.message))) {
          throw sqlErr;
        }
      }

      const result = await pool.query(
        `SELECT id, entry_code, time, actor, actor_id, actor_role, action, entity, old_value, new_value, summary
         FROM audit_log
         ORDER BY time DESC, id DESC`
      );
      let entries = result.rows.map(formatAuditRow);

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

      const sliced = entries.slice(offset, offset + limit);
      return res.json({
        entries: sliced,
        limit,
        offset,
        hasMore: offset + limit < entries.length
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAuditRouter
};
