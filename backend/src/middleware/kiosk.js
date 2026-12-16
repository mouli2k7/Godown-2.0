const { authenticateKioskToken } = require("../services/kioskService");

function extractKioskToken(req, cookieName = "hpg_kiosk") {
  const headerToken = req.get("x-kiosk-token");
  if (headerToken && String(headerToken).trim()) {
    return String(headerToken).trim();
  }
  if (req.cookies && req.cookies[cookieName]) {
    return String(req.cookies[cookieName]).trim();
  }
  return "";
}

function requireTrustedKiosk({ pool, config, scope }) {
  const enforced = Boolean(config && (config.isProduction || config.requireTrustedKiosk));
  const cookieName = (config && config.kioskCookieName) || "hpg_kiosk";
  const secret = (config && config.sessionSecret) || "";

  return async function trustedKioskGuard(req, res, next) {
    try {
      const rawToken = extractKioskToken(req, cookieName);
      if (!enforced) {
        if (rawToken) {
          const auth = await authenticateKioskToken(pool, rawToken, scope, secret);
          if (auth && !auth.wrongScope) {
            req.kioskDevice = auth.device;
          }
        }
        return next();
      }

      if (!rawToken) {
        return res.status(403).json({
          error: "This action requires a registered trusted kiosk device. Remote browsers cannot confirm scans.",
          code: "UNTRUSTED_DEVICE"
        });
      }

      const auth = await authenticateKioskToken(pool, rawToken, scope, secret);
      if (!auth) {
        return res.status(403).json({
          error: "Trusted kiosk device token is invalid or has been revoked.",
          code: "UNTRUSTED_DEVICE"
        });
      }
      if (auth.wrongScope) {
        return res.status(403).json({
          error: `Trusted kiosk device ${auth.device.deviceCode} is not authorized for ${scope} confirmations.`,
          code: "UNTRUSTED_DEVICE_SCOPE"
        });
      }

      req.kioskDevice = auth.device;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  extractKioskToken,
  requireTrustedKiosk
};
