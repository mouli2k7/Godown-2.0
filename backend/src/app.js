const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");

const { attachSessionUser, requireAuth, requireRole, renderStatusHtml } = require("./middleware/auth");
const { createLoginRateLimiter } = require("./middleware/rateLimit");
const { securityHeaders, createCsrfProtection } = require("./middleware/security");
const { createAuthRouter } = require("./routes/auth");
const { createUsersRouter } = require("./routes/users");
const { createAuditRouter } = require("./routes/audit");
const { createDashboardRouter } = require("./routes/dashboard");
const { createEmployeesRouter } = require("./routes/employees");
const { createAttendanceRouter } = require("./routes/attendance");
const { createKiosksRouter } = require("./routes/kiosks");
const { createScannerRouter } = require("./routes/scanner");
const { createStockRouter } = require("./routes/stock");
const { createTripsRouter } = require("./routes/trips");
const { createTripRequestsRouter } = require("./routes/tripRequests");
const { createCorrectionsRouter } = require("./routes/corrections");
const { createReportsRouter } = require("./routes/reports");
const { createPlanningRouter } = require("./routes/planning");
const { createScannerAdapter } = require("./services/scannerAdapter");

function createApp({ pool, config, rootDir, loginRateLimitOptions }) {
  const scannerAdapter = createScannerAdapter({
    mode: config.scannerMode || "none",
    isProduction: Boolean(config.isProduction)
  });

  const app = express();
  const projectRoot = rootDir || path.resolve(__dirname, "../..");

  app.disable("x-powered-by");
  if (config.trustProxy !== undefined && config.trustProxy !== false) {
    app.set("trust proxy", config.trustProxy);
  }

  app.use(securityHeaders({ isProduction: Boolean(config.isProduction) }));
  app.use(express.json({ limit: "256kb" }));
  app.use(cookieParser());

  app.get("/health", async (req, res) => {
    try {
      await pool.query("SELECT 1");
      return res.json({
        status: "ok",
        database: "connected",
        scannerMode: scannerAdapter.mode,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      return res.status(503).json({
        status: "error",
        database: "unavailable",
        timestamp: new Date().toISOString()
      });
    }
  });

  app.use("/assets", express.static(path.join(projectRoot, "assets")));

  app.use(
    attachSessionUser({
      pool,
      sessionSecret: config.sessionSecret,
      cookieName: config.cookieName
    })
  );

  app.use("/api", createCsrfProtection({ cookieName: config.csrfCookieName || "hpg_csrf" }));

  const loginRateLimiter = createLoginRateLimiter(loginRateLimitOptions);

  app.use("/api/auth", createAuthRouter({ pool, config, loginRateLimiter }));
  app.use("/api/users", createUsersRouter({ pool, config }));
  app.use("/api/scanner", createScannerRouter({ scannerAdapter }));
  app.use("/api/employees", createEmployeesRouter({ pool, config, scannerAdapter }));
  app.use("/api/attendance", createAttendanceRouter({ pool, config, scannerAdapter }));
  app.use("/api/kiosks", createKiosksRouter({ pool, config }));
  app.use("/api/stock", createStockRouter({ pool }));
  app.use("/api/trips", createTripsRouter({ pool, config, scannerAdapter }));
  app.use("/api/trip-requests", createTripRequestsRouter({ pool }));
  app.use("/api/corrections", createCorrectionsRouter({ pool }));
  app.use("/api/reports", createReportsRouter({ pool }));
  app.use("/api/planning", createPlanningRouter({ pool }));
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

  app.get("/pages/staff-profile.html", requireAuth, (req, res) => {
    const requestedId = req.query.id ? String(req.query.id).trim() : "";
    if (
      req.user.role !== "admin" &&
      requestedId &&
      requestedId.toLowerCase() !== req.user.employeeCode.toLowerCase() &&
      requestedId !== String(req.user.id)
    ) {
      return res.status(403).send(
        renderStatusHtml({
          title: "No access",
          heading: "No access",
          subtitle: "Profile restricted",
          message: "You may only view your own staff profile.",
          actionHref: "/pages/staff-profile.html",
          actionLabel: "View my profile"
        })
      );
    }
    return res.sendFile(path.join(projectRoot, "pages", "staff-profile.html"));
  });

  app.get("/pages/finger-enrollment.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "finger-enrollment.html"));
  });

  app.get("/pages/attendance-kiosk.html", requireRole("admin", "office"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "attendance-kiosk.html"));
  });

  app.get("/pages/attendance.html", requireAuth, (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "attendance.html"));
  });

  app.get("/pages/stock.html", requireRole("admin", "godown_manager", "godown", "office"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "stock.html"));
  });

  app.get("/pages/stock-ledger.html", requireRole("admin", "godown_manager", "godown", "office"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "stock-ledger.html"));
  });

  app.get("/pages/stock-count.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "stock-count.html"));
  });

  app.get("/pages/dispatch.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "dispatch.html"));
  });

  app.get("/pages/return.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "return.html"));
  });

  app.get("/pages/trips.html", requireRole("admin", "godown_manager", "godown", "office", "delivery"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "trips.html"));
  });

  app.get("/pages/trip-detail.html", requireRole("admin", "godown_manager", "godown", "office", "delivery"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "trip-detail.html"));
  });

  app.get(
    "/pages/corrections.html",
    requireRole("admin", "godown_manager", "godown", "office", "delivery"),
    (req, res) => {
      res.sendFile(path.join(projectRoot, "pages", "corrections.html"));
    }
  );

  app.get("/pages/audit-log.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "audit-log.html"));
  });

  app.get("/pages/daily-report.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "daily-report.html"));
  });

  app.get("/pages/agent-performance.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "agent-performance.html"));
  });

  app.get("/pages/planning.html", requireRole("admin"), (req, res) => {
    res.sendFile(path.join(projectRoot, "pages", "planning.html"));
  });

  // Global error handler (never expose stack traces, passwords, or tokens)
  app.use((err, req, res, next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
    if (err && err.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body is too large." });
    }
    console.error("Server error:", {
      method: req.method,
      path: req.path,
      code: err && err.code ? String(err.code) : "INTERNAL_ERROR",
      message: err && err.message ? String(err.message) : "Unexpected error"
    });
    if (req.path.startsWith("/api/")) {
      return res.status(500).json({ error: "Request could not be completed. Nothing was saved." });
    }
    return res.status(500).send("Internal server error.");
  });

  return app;
}

module.exports = {
  createApp
};
