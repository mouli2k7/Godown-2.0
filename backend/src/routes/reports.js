const express = require("express");
const { requireRole } = require("../middleware/auth");
const { getDailyReport, getAgentPerformance } = require("../services/reportService");

function createReportsRouter({ pool }) {
  const router = express.Router();
  const adminOnly = requireRole("admin");

  router.get("/daily", adminOnly, async (req, res, next) => {
    try {
      const result = await getDailyReport(pool, req.query.date);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.get("/agent-performance", adminOnly, async (req, res, next) => {
    try {
      const result = await getAgentPerformance(pool, req.query.date);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createReportsRouter
};
