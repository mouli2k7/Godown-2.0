const express = require("express");
const { requireRole } = require("../middleware/auth");
const { getIstDateString } = require("../utils/dateIst");
const {
  computeBalances,
  computeTodaySummary,
  computeAgentBreakdown,
  listLedgerEntries,
  recordLedgerMovement,
  listPhysicalCounts,
  recordPhysicalCount
} = require("../services/stockService");

function createStockRouter({ pool }) {
  const router = express.Router();
  const canViewStock = requireRole("admin", "godown_manager", "godown");
  const canManageStock = requireRole("admin", "godown_manager");

  router.get("/balances", canViewStock, async (req, res, next) => {
    try {
      const todayIst = getIstDateString();
      const [balances, todaySummary] = await Promise.all([
        computeBalances(pool),
        computeTodaySummary(pool, todayIst)
      ]);
      return res.json({ balances, todaySummary });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/ledger", canViewStock, async (req, res, next) => {
    try {
      const data = await listLedgerEntries(pool, {
        movementType: req.query.movementType,
        cylinderStatus: req.query.cylinderStatus,
        employeeId: req.query.employeeId,
        dateFrom: req.query.dateFrom,
        dateTo: req.query.dateTo,
        search: req.query.search
      });
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/movements", canManageStock, async (req, res, next) => {
    try {
      const result = await recordLedgerMovement(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({
        entry: result.entry,
        balances: result.balances,
        duplicate: Boolean(result.duplicate)
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/counts", canViewStock, async (req, res, next) => {
    try {
      const data = await listPhysicalCounts(pool, req.query.date);
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/counts", canManageStock, async (req, res, next) => {
    try {
      const result = await recordPhysicalCount(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({
        count: result.count,
        agentBreakdown: result.agentBreakdown,
        duplicate: Boolean(result.duplicate)
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/discrepancy-breakdown", canViewStock, async (req, res, next) => {
    try {
      const dateStr = req.query.date ? String(req.query.date).trim() : getIstDateString();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        return res.status(400).json({ error: "Date must be formatted as YYYY-MM-DD." });
      }
      const breakdown = await computeAgentBreakdown(pool, dateStr);
      return res.json(breakdown);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createStockRouter
};
