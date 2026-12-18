const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const express = require("express");
const cookieParser = require("cookie-parser");

const { attachSessionUser, requireAuth, requireRole, renderStatusHtml } = require("./middleware/auth");
const { createLoginRateLimiter, createAuthChallengeRateLimiter, createApiRateLimiter } = require("./middleware/rateLimit");
const { securityHeaders, createCsrfProtection, createCorsGuard } = require("./middleware/security");
const { createCompressionMiddleware } = require("./middleware/compression");
const { toSafeUser } = require("./services/userService");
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

function createApp({ pool, config, rootDir, loginRateLimitOptions, authChallengeRateLimitOptions, apiRateLimitOptions }) {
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
  app.use(createCompressionMiddleware());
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

  const textFileCache = new Map();

  function computeAssetVersionTag() {
    const hash = crypto.createHash("sha1");
    const assetsDir = path.join(projectRoot, "assets");
    try {
      const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) walk(full);
          else if (!ent.name.startsWith(".")) {
            const st = fs.statSync(full);
            hash.update(`${ent.name}:${st.size}:${Math.trunc(st.mtimeMs)};`);
          }
        }
      };
      walk(assetsDir);
    } catch (_) {
      hash.update("v1");
    }
    return hash.digest("hex").slice(0, 10);
  }

  const assetVersionTag = computeAssetVersionTag();

  function minifyCssText(css) {
    return css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*([{}:;,])\s*/g, "$1")
      .replace(/;}/g, "}")
      .trim();
  }

  function transformServedHtml(htmlText, isRootIndex) {
    const prefix = isRootIndex ? "" : "../";
    let out = htmlText
      // Server mode reads live PostgreSQL via /api/*; skip file://-only seed bundle.
      .replace(/<script\b[^>]*\bsrc="(?:\.\.\/)?assets\/js\/seed-data\.js(?:\?[^"]*)?"[^>]*>\s*<\/script>\s*/gi, "")
      // Version CSS/JS/image URLs so browsers cache immutable assets for 1 year.
      .replace(
        /((?:href|src)=")((?:\.\.\/)?assets\/(?:css|js|img)\/[^"?#]+)(\?[^"#]*)?(")/gi,
        (_, p1, p2, _q, p4) => `${p1}${p2}?v=${assetVersionTag}${p4}`
      );
    // Inject non-blocking font preloads and early theme init right before the first stylesheet.
    const themeBoot =
      `<script>window.__HPG_ASSET_V__="${assetVersionTag}";(function(){try{var t=localStorage.getItem("hpg_theme")||((window.matchMedia&&window.matchMedia("(prefers-color-scheme:dark)").matches)?"dark":"light");document.documentElement.setAttribute("data-theme",t==="dark"?"dark":"light");}catch(e){}})();</script>\n  `;
    const preloadBlock =
      themeBoot +
      `<link rel="preload" href="${prefix}assets/fonts/source-sans-3-400.woff2" as="font" type="font/woff2" crossorigin>\n  ` +
      `<link rel="preload" href="${prefix}assets/fonts/barlow-condensed-600.woff2" as="font" type="font/woff2" crossorigin>\n  `;
    out = out.replace(/<link\s+rel="stylesheet"/i, (m) => preloadBlock + m);
    return out;
  }

  function serializeSafeInlineJson(value) {
    return JSON.stringify(value)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .replace(/\//g, "\\u002f")
      .replace(/'/g, "\\u0027")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  function injectBootUserInHead(htmlText, bootScript) {
    if (/<\/head>/i.test(htmlText)) {
      return htmlText.replace(/<\/head>/i, (m) => bootScript + m);
    }
    return htmlText.replace(/<\/body>/i, (m) => bootScript + m);
  }

  function readCachedAsset(
    absPath,
    { minifyCss = false, transformHtml = false, isRootIndex = false, injectNullBootUser = false } = {}
  ) {
    const cacheKey = `${absPath}|${minifyCss ? "mincss" : ""}|${transformHtml ? "html" : ""}|${injectNullBootUser ? "anon" : ""}`;
    const stat = config.isProduction ? null : fs.statSync(absPath);
    const cached = textFileCache.get(cacheKey);
    if (cached && (config.isProduction || cached.mtimeMs === stat.mtimeMs)) {
      return cached;
    }
    let raw = fs.readFileSync(absPath);
    if (minifyCss) {
      raw = Buffer.from(minifyCssText(raw.toString("utf8")), "utf8");
    } else if (transformHtml) {
      let html = transformServedHtml(raw.toString("utf8"), isRootIndex);
      if (injectNullBootUser) {
        html = injectBootUserInHead(html, `<script>window.__HPG_BOOT_USER__=null;</script>\n`);
      }
      raw = Buffer.from(html, "utf8");
    }
    const gzip = zlib.gzipSync(raw, { level: 6 });
    const etag = `"${raw.length.toString(16)}-${(stat ? stat.mtimeMs : 1).toString(16)}"`;
    const entry = { raw, gzip, etag, mtimeMs: stat ? stat.mtimeMs : 1 };
    textFileCache.set(cacheKey, entry);
    return entry;
  }

  function sendOptimizedTextFile(
    req,
    res,
    absPath,
    { contentType, cacheControl, minifyCss, transformHtml, isRootIndex, injectNullBootUser, noStore, varyCookie }
  ) {
    const entry = readCachedAsset(absPath, { minifyCss, transformHtml, isRootIndex, injectNullBootUser });
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", cacheControl);
    if (varyCookie) {
      res.vary("Cookie");
    }
    if (!noStore) {
      res.setHeader("ETag", entry.etag);
      if (req.headers["if-none-match"] === entry.etag) {
        return res.status(304).end();
      }
    }
    const ae = String(req.headers["accept-encoding"] || "").toLowerCase();
    if (ae.includes("gzip") && entry.raw.length >= 512) {
      res.setHeader("Content-Encoding", "gzip");
      res.vary("Accept-Encoding");
      return noStore ? res.end(entry.gzip) : res.send(entry.gzip);
    }
    return noStore ? res.end(entry.raw) : res.send(entry.raw);
  }

  app.get("/assets/*", (req, res, next) => {
    const rel = String(req.path || "").replace(/^\/+/, "");
    if (!/\.(css|js|svg)$/i.test(rel) || rel.includes("..")) {
      return next();
    }
    const absPath = path.resolve(projectRoot, rel);
    const assetsRoot = path.resolve(projectRoot, "assets") + path.sep;
    if (!absPath.startsWith(assetsRoot) || !fs.existsSync(absPath)) {
      return next();
    }
    const isCss = /\.css$/i.test(absPath);
    const contentType = isCss
      ? "text/css; charset=utf-8"
      : /\.js$/i.test(absPath)
        ? "application/javascript; charset=utf-8"
        : "image/svg+xml; charset=utf-8";
    const cacheControl = req.query && req.query.v
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600";
    return sendOptimizedTextFile(req, res, absPath, { contentType, cacheControl, minifyCss: isCss });
  });

  app.use(
    "/assets",
    express.static(path.join(projectRoot, "assets"), {
      dotfiles: "ignore",
      etag: true,
      maxAge: "1h",
      setHeaders(res, filePath, _stat) {
        if (/\.(woff2|woff)$/i.test(filePath)) {
          res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
        } else if (/\.(png|svg|jpg|jpeg|webp)$/i.test(filePath)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "public, max-age=3600");
        }
      }
    })
  );

  app.use(
    attachSessionUser({
      pool,
      sessionSecret: config.sessionSecret,
      cookieName: config.cookieName
    })
  );

  app.use("/api", createCorsGuard());
  app.use("/api", createApiRateLimiter(apiRateLimitOptions));
  app.use("/api", createCsrfProtection({ cookieName: config.csrfCookieName || "hpg_csrf" }));

  const loginRateLimiter = createLoginRateLimiter(loginRateLimitOptions);
  const authChallengeRateLimiter = createAuthChallengeRateLimiter(authChallengeRateLimitOptions);

  app.use("/api/auth", createAuthRouter({ pool, config, loginRateLimiter, authChallengeRateLimiter }));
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

  function sendHtmlPage(req, res, ...segments) {
    const absPath = path.join(projectRoot, ...segments);
    const isRootIndex = segments.length === 1 && segments[0] === "index.html";

    if (!req.user) {
      return sendOptimizedTextFile(req, res, absPath, {
        contentType: "text/html; charset=utf-8",
        cacheControl: "private, no-store",
        transformHtml: true,
        isRootIndex,
        injectNullBootUser: true,
        noStore: true,
        varyCookie: true
      });
    }

    const entry = readCachedAsset(absPath, { transformHtml: true, isRootIndex });
    const bootPayload = { ...toSafeUser(req.user) };
    if (req.user.impersonatedBy) {
      bootPayload.impersonatedBy = req.user.impersonatedBy;
    }
    const safeJson = serializeSafeInlineJson(bootPayload);
    const bootScript = `<script>window.__HPG_BOOT_USER__=${safeJson};</script>\n`;
    const htmlWithUser = injectBootUserInHead(entry.raw.toString("utf8"), bootScript);
    const rawBuf = Buffer.from(htmlWithUser, "utf8");

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.vary("Cookie");
    const ae = String(req.headers["accept-encoding"] || "").toLowerCase();
    if (ae.includes("gzip") && rawBuf.length >= 512) {
      res.setHeader("Content-Encoding", "gzip");
      res.vary("Accept-Encoding");
      return res.end(zlib.gzipSync(rawBuf, { level: 6 }));
    }
    return res.end(rawBuf);
  }

  app.get("/index.html", (req, res) => {
    return sendHtmlPage(req, res, "index.html");
  });

  app.get("/pages/login.html", (req, res) => {
    return sendHtmlPage(req, res, "pages", "login.html");
  });

  app.get("/pages/style-guide.html", (req, res) => {
    return sendHtmlPage(req, res, "pages", "style-guide.html");
  });

  app.get("/pages/dashboard.html", requireAuth, (req, res) => {
    return sendHtmlPage(req, res, "pages", "dashboard.html");
  });

  app.get("/pages/staff.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "staff.html");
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
    return sendHtmlPage(req, res, "pages", "staff-profile.html");
  });

  app.get("/pages/finger-enrollment.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "finger-enrollment.html");
  });

  app.get("/pages/attendance-kiosk.html", requireRole("admin", "office"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "attendance-kiosk.html");
  });

  app.get("/pages/attendance.html", requireAuth, (req, res) => {
    return sendHtmlPage(req, res, "pages", "attendance.html");
  });

  app.get("/pages/stock.html", requireRole("admin", "godown_manager", "godown", "office"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "stock.html");
  });

  app.get("/pages/stock-ledger.html", requireRole("admin", "godown_manager", "godown", "office"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "stock-ledger.html");
  });

  app.get("/pages/stock-count.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "stock-count.html");
  });

  app.get("/pages/dispatch.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "dispatch.html");
  });

  app.get("/pages/return.html", requireRole("admin", "godown_manager", "godown"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "return.html");
  });

  app.get("/pages/trips.html", requireRole("admin", "godown_manager", "godown", "office", "delivery"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "trips.html");
  });

  app.get("/pages/trip-detail.html", requireRole("admin", "godown_manager", "godown", "office", "delivery"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "trip-detail.html");
  });

  app.get(
    "/pages/corrections.html",
    requireRole("admin", "godown_manager", "godown", "office", "delivery"),
    (req, res) => {
      return sendHtmlPage(req, res, "pages", "corrections.html");
    }
  );

  app.get("/pages/audit-log.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "audit-log.html");
  });

  app.get("/pages/daily-report.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "daily-report.html");
  });

  app.get("/pages/agent-performance.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "agent-performance.html");
  });

  app.get("/pages/planning.html", requireRole("admin"), (req, res) => {
    return sendHtmlPage(req, res, "pages", "planning.html");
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
    if ((req.originalUrl && req.originalUrl.startsWith("/api/")) || req.path.startsWith("/api/")) {
      return res.status(500).json({ error: "Request could not be completed. Nothing was saved." });
    }
    return res.status(500).send("Internal server error.");
  });

  return app;
}

module.exports = {
  createApp
};
