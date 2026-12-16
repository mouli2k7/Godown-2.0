const express = require("express");
const { requireRole } = require("../middleware/auth");
const {
  listOpenIncomingMinimal,
  getPlanningOverview,
  createPendingOrder,
  updatePendingOrderStatus,
  createIncomingStock,
  confirmIncomingStock,
  cancelIncomingStock,
  receiveIncomingStock,
  updatePlanningSettings
} = require("../services/planningService");

function createPlanningRouter({ pool }) {
  const router = express.Router();
  const adminOnly = requireRole("admin");
  const canViewOpenIncoming = requireRole("admin", "godown_manager");

  // Minimal read-only endpoint for open incoming entries when recording a plant receipt on stock-ledger.html.
  router.get("/open-incoming", canViewOpenIncoming, async (req, res, next) => {
    try {
      const result = await listOpenIncomingMinimal(pool, req.query.movementType);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.get("/", adminOnly, async (req, res, next) => {
    try {
      const result = await getPlanningOverview(pool);
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/orders", adminOnly, async (req, res, next) => {
    try {
      const result = await createPendingOrder(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/orders/:id/status", adminOnly, async (req, res, next) => {
    try {
      const result = await updatePendingOrderStatus(pool, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/incoming", adminOnly, async (req, res, next) => {
    try {
      const result = await createIncomingStock(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/incoming/:id/confirm", adminOnly, async (req, res, next) => {
    try {
      const result = await confirmIncomingStock(pool, req.params.id, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/incoming/:id/cancel", adminOnly, async (req, res, next) => {
    try {
      const result = await cancelIncomingStock(pool, req.params.id, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/incoming/:id/receive", adminOnly, async (req, res, next) => {
    try {
      const result = await receiveIncomingStock(pool, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/settings", adminOnly, async (req, res, next) => {
    try {
      const result = await updatePlanningSettings(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createPlanningRouter
};
