const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");

const { attachSessionUser, requireAuth, requireRole } = require("./middleware/auth");
const { createLoginRateLimiter } = require("./middleware/rateLimit");
const { createAuthRouter } = require("./routes/auth");
const { createUsersRouter } = require("./routes/users");
const { createAuditRouter } = require("./routes/audit");
const { createDashboardRouter } = require("./routes/dashboard");

function createApp({ pool, config, rootDir, loginRateLimitOptions }) {
  const app = express();
  const projectRoot = rootDir || path.resolve(__dirname, "../..");

  app.use(express.json());
  app.use(cookieParser());

  app.use("/assets", express.static(path.join(projectRoot, "assets")));

  app.use(
    attachSessionUser({
      pool,
      sessionSecret: config.sessionSecret,
      cookieName: config.cookieName
    })
  );

  const loginRateLimiter = createLoginRateLimiter(loginRateLimitOptions);

  app.use("/api/auth", createAuthRouter({ pool, config, loginRateLimiter }));
  app.use("/api/users", createUsersRouter({ pool }));
  app.use("/api/audit-log", createAuditRouter({ pool }));
  app.use("/api/dashboard", createDashboardRouter({ pool }));

  app.use("/api", (req, res) => {
    res.status(404).json({ error: "API route was not found." });
  });

  // Page routes (role enforcement on server)
  app.get("/", (req, res) => {
    if (req.user) {
      return res.redirect("/pages/dashboard.html");
    }
    return res.redirect("/pages/login.html");
  });

  app.get("/index.html", (req, res) => {
    res.sendFile(path.join(projectRoot, "index.html"));
  });

  app.get("/pages/login.html", (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "login.html"));
  });

  app.get("/pages/style-guide.html", (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "style-guide.html"));
  });

  app.get("/pages/dashboard.html", requireAuth, (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "dashboard.html"));
  });

  app.get("/pages/staff.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "staff.html"));
  });

  app.get("/pages/audit-log.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "audit-log.html"));
  });

  // Global error handler
  app.use((err, req, res, next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
    console.error("Unhandled server error:", err);
    if (req.path.startsWith("/api/")) {
      return res.status(500).json({ error: "Internal server error." });
    }
    return res.status(500).send("Internal server error.");
  });

  return app;
}

module.exports = {
  createApp
};
