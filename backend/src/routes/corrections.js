const express = require("express");
const { requireRole } = require("../middleware/auth");
const {
  listCorrectionTargets,
  listCorrectionRequests,
  createCorrectionRequest,
  approveCorrectionRequest,
  rejectCorrectionRequest
} = require("../services/correctionService");

function createCorrectionsRouter({ pool }) {
  const router = express.Router();
  const canSubmitOrView = requireRole("admin", "godown_manager", "godown", "office", "delivery");
  const adminOnly = requireRole("admin");

  router.get("/targets", canSubmitOrView, async (req, res, next) => {
    try {
      const result = await listCorrectionTargets(pool, req.user, {
        limit: req.query.limit
      });
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({
        trips: result.trips,
        ledgerEntries: result.ledgerEntries,
        limit: result.limit
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get("/", canSubmitOrView, async (req, res, next) => {
    try {
      const result = await listCorrectionRequests(pool, req.user, {
        status: req.query.status
      });
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({
        requests: result.requests,
        pendingCount: result.pendingCount
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/", canSubmitOrView, async (req, res, next) => {
    try {
      const result = await createCorrectionRequest(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/approve", adminOnly, async (req, res, next) => {
    try {
      const result = await approveCorrectionRequest(pool, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/reject", adminOnly, async (req, res, next) => {
    try {
      const result = await rejectCorrectionRequest(pool, req.params.id, req.body || {}, req.user);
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
  createCorrectionsRouter
};
