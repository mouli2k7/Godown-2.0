const crypto = require("crypto");

function securityHeaders({ isProduction }) {
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join("; ");

  return function securityHeadersMiddleware(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Content-Security-Policy", csp);

    if (isProduction && req.secure) {
      res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    next();
  };
}

function getExpectedOrigin(req) {
  const host = req.get("x-forwarded-host") || req.get("host");
  if (!host) return null;
  const proto = req.get("x-forwarded-proto") || req.protocol || "http";
  return `${String(proto).split(",")[0].trim()}://${String(host).split(",")[0].trim()}`.toLowerCase();
}

function safeTimingEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function issueCsrfCookie(req, res, { cookieName = "hpg_csrf", isProduction = false } = {}) {
  const existing = req.cookies ? req.cookies[cookieName] : null;
  const token = existing && /^[a-f0-9]{64}$/i.test(existing)
    ? existing
    : crypto.randomBytes(32).toString("hex");

  res.cookie(cookieName, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: Boolean(isProduction),
    path: "/"
  });
  return token;
}

function createCsrfProtection({ cookieName = "hpg_csrf" } = {}) {
  const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

  return function csrfMiddleware(req, res, next) {
    if (!STATE_CHANGING.has(req.method)) {
      return next();
    }

    const fetchSite = String(req.get("sec-fetch-site") || "").trim().toLowerCase();
    if (fetchSite === "cross-site") {
      return res.status(403).json({ error: "Cross-site state-changing requests are blocked." });
    }

    const expectedOrigin = getExpectedOrigin(req);
    const originHeader = req.get("origin");
    const refererHeader = req.get("referer");

    if (originHeader && expectedOrigin) {
      try {
        const parsedOrigin = new URL(originHeader).origin.toLowerCase();
        if (parsedOrigin !== expectedOrigin) {
          return res.status(403).json({ error: "Origin mismatch on state-changing request." });
        }
      } catch (err) {
        return res.status(403).json({ error: "Invalid request origin." });
      }
    } else if (refererHeader && expectedOrigin) {
      try {
        const parsedReferer = new URL(refererHeader).origin.toLowerCase();
        if (parsedReferer !== expectedOrigin) {
          return res.status(403).json({ error: "Referer mismatch on state-changing request." });
        }
      } catch (err) {
        return res.status(403).json({ error: "Invalid request referer." });
      }
    }

    const contentType = String(req.get("content-type") || "").toLowerCase();
    const hasBody = Number(req.get("content-length") || 0) > 0 || Boolean(req.get("transfer-encoding"));
    if (hasBody && contentType && !contentType.includes("application/json")) {
      return res.status(403).json({ error: "Only application/json requests are accepted." });
    }

    const cookieToken = req.cookies ? req.cookies[cookieName] : null;
    const headerToken = req.get("x-csrf-token");
    if (cookieToken || headerToken) {
      if (!safeTimingEqual(cookieToken, headerToken)) {
        return res.status(403).json({ error: "Invalid or missing CSRF token. Refresh the page and try again." });
      }
    }

    return next();
  };
}

function createCorsGuard() {
  return function corsGuardMiddleware(req, res, next) {
    const originHeader = req.get("origin");
    const expectedOrigin = getExpectedOrigin(req);

    if (originHeader) {
      if (!expectedOrigin) {
        return res.status(403).json({ error: "Cross-origin API requests are not allowed." });
      }
      try {
        const parsedOrigin = new URL(originHeader).origin.toLowerCase();
        if (parsedOrigin !== expectedOrigin) {
          return res.status(403).json({ error: "Cross-origin API requests are not allowed." });
        }
      } catch (err) {
        return res.status(403).json({ error: "Invalid request origin." });
      }
    }

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    return next();
  };
}

module.exports = {
  securityHeaders,
  issueCsrfCookie,
  createCsrfProtection,
  createCorsGuard
};
