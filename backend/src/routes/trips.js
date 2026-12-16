const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { requireTrustedKiosk } = require("../middleware/kiosk");
const {
  listDeliveryAgentsForDispatch,
  listTrips,
  getTripDetail,
  createPendingDispatch,
  confirmDispatch,
  cancelPendingDispatch,
  confirmReturn
} = require("../services/tripService");

function createTripsRouter({ pool, config, scannerAdapter }) {
  const router = express.Router();
  const canOperateTrips = requireRole("admin", "godown_manager", "godown");
  const canViewTrips = requireRole("admin", "godown_manager", "godown", "delivery", "office");
  const requireGodownKiosk = requireTrustedKiosk({ pool, config, scope: "godown" });

  router.get("/agents", canOperateTrips, async (req, res, next) => {
    try {
      const agents = await listDeliveryAgentsForDispatch(pool);
      return res.json({ agents });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/", canViewTrips, async (req, res, next) => {
    try {
      const result = await listTrips(pool, req.user, {
        status: req.query.status,
        agentId: req.query.agentId,
        dateFrom: req.query.dateFrom,
        dateTo: req.query.dateTo,
        search: req.query.search,
        limit: req.query.limit,
        offset: req.query.offset
      });
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({
        trips: result.trips,
        summary: result.summary,
        agents: result.agents,
        limit: result.limit,
        offset: result.offset,
        hasMore: result.hasMore
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/:id", canViewTrips, async (req, res, next) => {
    try {
      const result = await getTripDetail(pool, req.user, req.params.id);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({
        trip: result.trip,
        ledgerEntries: result.ledgerEntries,
        revisions: result.revisions || [],
        pendingCorrection: result.pendingCorrection || null
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/dispatch-pending", canOperateTrips, async (req, res, next) => {
    try {
      const result = await createPendingDispatch(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({
        trip: result.trip,
        duplicate: Boolean(result.duplicate)
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/confirm-dispatch", canOperateTrips, requireGodownKiosk, async (req, res, next) => {
    try {
      const result = await confirmDispatch(pool, scannerAdapter, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({
        trip: result.trip,
        ledgerEntry: result.ledgerEntry || null,
        balances: result.balances,
        duplicate: Boolean(result.duplicate)
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/cancel", canOperateTrips, async (req, res, next) => {
    try {
      const result = await cancelPendingDispatch(pool, req.params.id, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({ trip: result.trip });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/confirm-return", canOperateTrips, requireGodownKiosk, async (req, res, next) => {
    try {
      const result = await confirmReturn(pool, scannerAdapter, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json({
        trip: result.trip,
        balances: result.balances,
        duplicate: Boolean(result.duplicate)
      });
    } catch (err) {
      return next(err);
    }
  });

  // Confirmed trips cannot be edited or deleted directly; corrections go through /api/corrections.
  const rejectDirectEdit = (req, res) =>
    res.status(403).json({
      error: "Confirmed trip records cannot be edited or deleted directly. Submit a correction request instead."
    });
  router.put("/:id", requireAuth, rejectDirectEdit);
  router.patch("/:id", requireAuth, rejectDirectEdit);
  router.delete("/:id", requireAuth, rejectDirectEdit);

  return router;
}

module.exports = {
  createTripsRouter
};
