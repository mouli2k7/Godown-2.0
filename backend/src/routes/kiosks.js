const express = require("express");
const { requireRole } = require("../middleware/auth");
const {
  listKioskDevices,
  registerKioskDevice,
  revokeKioskDevice,
  authenticateKioskToken
} = require("../services/kioskService");
const { extractKioskToken } = require("../middleware/kiosk");

function createKiosksRouter({ pool, config }) {
  const router = express.Router();
  const cookieName = config.kioskCookieName || "hpg_kiosk";

  // Admin can inspect all trusted kiosk devices
  router.get("/", requireRole("admin"), async (req, res, next) => {
    try {
      const devices = await listKioskDevices(pool);
      return res.json({
        devices,
        enforced: Boolean(config.isProduction || config.requireTrustedKiosk)
      });
    } catch (err) {
      return next(err);
    }
  });

  // Any signed-in operational staff member can check whether their current browser holds an active kiosk cookie/header
  router.get("/this-device", requireRole("admin", "office", "godown_manager", "godown"), async (req, res, next) => {
    try {
      const raw = extractKioskToken(req, cookieName);
      const auth = raw ? await authenticateKioskToken(pool, raw, null, config.sessionSecret) : null;
      return res.json({
        enforced: Boolean(config.isProduction || config.requireTrustedKiosk),
        trusted: Boolean(auth && !auth.wrongScope),
        device: auth && !auth.wrongScope ? auth.device : null
      });
    } catch (err) {
      return next(err);
    }
  });

  // Admin registers a trusted kiosk device; sets httpOnly kiosk cookie if bindBrowser=true and returns rawToken once
  router.post("/", requireRole("admin"), async (req, res, next) => {
    try {
      const resObj = await registerKioskDevice(
        pool,
        {
          deviceName: req.body && req.body.deviceName,
          deviceScope: (req.body && req.body.deviceScope) || "both"
        },
        req.user,
        config.sessionSecret
      );
      if (resObj.error) {
        return res.status(resObj.status).json({ error: resObj.error });
      }

      if (req.body && req.body.bindBrowser !== false) {
        res.cookie(cookieName, resObj.rawToken, {
          httpOnly: true,
          sameSite: "lax",
          secure: Boolean(config.isProduction),
          maxAge: 365 * 24 * 60 * 60 * 1000,
          path: "/"
        });
      }

      return res.status(201).json({
        device: resObj.device,
        rawToken: resObj.rawToken
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post("/:id/revoke", requireRole("admin"), async (req, res, next) => {
    try {
      const resObj = await revokeKioskDevice(
        pool,
        req.params.id,
        req.body && req.body.reason,
        req.user
      );
      if (resObj.error) {
        return res.status(resObj.status).json({ error: resObj.error });
      }
      return res.json({ device: resObj.device });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createKiosksRouter
};
