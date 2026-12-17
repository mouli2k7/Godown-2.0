const { findSessionUser } = require("../services/sessionService");
const { getRoleLabel } = require("../permissions");

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isApiRequest(req) {
  return Boolean(
    (req.originalUrl && req.originalUrl.startsWith("/api/")) ||
      (req.baseUrl && req.baseUrl.startsWith("/api")) ||
      req.path.startsWith("/api/")
  );
}

function renderStatusHtml({ title, heading, subtitle, message, actionHref, actionLabel }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} — Rajahmundry Gas Company</title>
  <script>(function(){try{var t=localStorage.getItem("hpg_theme")||((window.matchMedia&&window.matchMedia("(prefers-color-scheme:dark)").matches)?"dark":"light");document.documentElement.setAttribute("data-theme",t==="dark"?"dark":"light");}catch(e){}})();</script>
  <link rel="stylesheet" href="/assets/css/tokens.css">
  <link rel="stylesheet" href="/assets/css/base.css">
  <link rel="stylesheet" href="/assets/css/components.css">
</head>
<body>
  <div class="brand-rule" aria-hidden="true">
    <div class="brand-rule-blue"></div>
    <div class="brand-rule-red"></div>
  </div>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="dealership-name" href="/pages/login.html"><img class="dealership-logo" src="/assets/img/hp-gas-logo.png" alt="HP Gas logo" width="43" height="58" decoding="async"><span>Rajahmundry Gas Company</span></a>
    </div>
  </header>
  <main class="container">
    <div class="panel no-access-panel stack-4">
      <div>
        <h1>${escapeHtml(heading)}</h1>
        <p class="page-subtitle">${escapeHtml(subtitle)}</p>
      </div>
      <p>${escapeHtml(message)}</p>
      <div class="cluster">
        <a class="btn btn-primary" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>
      </div>
    </div>
  </main>
</body>
</html>`;
}

const SESSION_FREE_PATHS = new Set([
  "/api/auth/csrf",
  "/api/auth/login",
  "/api/auth/login/verify-2fa"
]);

function attachSessionUser({ pool, sessionSecret, cookieName }) {
  return async function sessionMiddleware(req, res, next) {
    try {
      if (SESSION_FREE_PATHS.has(req.path)) {
        req.user = null;
        return next();
      }
      const token = req.cookies ? req.cookies[cookieName] : null;
      const portalToken = req.get("x-portal-token") || "";
      const checkPortalSwitch = Boolean(req.cookies && req.cookies.hpg_ps === "1");
      req.user = token
        ? await findSessionUser(pool, token, sessionSecret, portalToken, { checkPortalSwitch })
        : null;
      next();
    } catch (err) {
      next(err);
    }
  };
}

function requireAuth(req, res, next) {
  if (req.user) {
    return next();
  }

  if (isApiRequest(req)) {
    return res.status(401).json({ error: "Sign in required." });
  }

  res.setHeader("Cache-Control", "private, no-store");
  res.vary("Cookie");
  return res.status(401).send(
    renderStatusHtml({
      title: "Sign in required",
      heading: "Sign in required",
      subtitle: "Authentication needed",
      message: "Sign in with your dealership account to open this page.",
      actionHref: "/pages/login.html",
      actionLabel: "Go to sign in"
    })
  );
}

function requireRole(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) {
      return requireAuth(req, res, next);
    }

    if (!allowedRoles.includes(req.user.role)) {
      if (isApiRequest(req)) {
        return res.status(403).json({ error: "You do not have permission to perform this action." });
      }

      const roleName = getRoleLabel(req.user.role);
      res.setHeader("Cache-Control", "private, no-store");
      res.vary("Cookie");
      return res.status(403).send(
        renderStatusHtml({
          title: "No access",
          heading: "No access",
          subtitle: `Signed in role: ${roleName}`,
          message: `You do not have permission to open this page under the ${roleName} role.`,
          actionHref: "/pages/dashboard.html",
          actionLabel: "Go to daily overview"
        })
      );
    }

    return next();
  };
}

module.exports = {
  attachSessionUser,
  requireAuth,
  requireRole,
  renderStatusHtml
};
