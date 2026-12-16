const express = require("express");
const { requireRole } = require("../middleware/auth");
const {
  listTripRequests,
  createTripRequest,
  editPendingTripRequest,
  approveTripRequest,
  declineTripRequest
} = require("../services/tripRequestService");

function createTripRequestsRouter({ pool }) {
  const router = express.Router();
  const canView = requireRole("admin", "godown_manager", "delivery");
  const canCreate = requireRole("delivery");
  const canReview = requireRole("admin", "godown_manager");

  router.get("/", canView, async (req, res, next) => {
    try {
      const result = await listTripRequests(pool, req.user, {
        status: req.query.status
      });
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/", canCreate, async (req, res, next) => {
    try {
      const result = await createTripRequest(pool, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.patch("/:id", canReview, async (req, res, next) => {
    try {
      const result = await editPendingTripRequest(pool, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/approve", canReview, async (req, res, next) => {
    try {
      const result = await approveTripRequest(pool, req.params.id, req.body || {}, req.user);
      if (result.error) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(result.status).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/decline", canReview, async (req, res, next) => {
    try {
      const result = await declineTripRequest(pool, req.params.id, req.body || {}, req.user);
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
  createTripRequestsRouter
};
