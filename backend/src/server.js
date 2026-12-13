const path = require("path");
const { getConfig, assertServerConfig } = require("./config");
const { createPool } = require("./db");
const { createApp } = require("./app");

async function startServer() {
  const config = getConfig();
  assertServerConfig(config);

  const pool = createPool(config.databaseUrl);
  await pool.query("SELECT 1");

  const app = createApp({
    pool,
    config,
    rootDir: path.resolve(__dirname, "../..")
  });

  const server = app.listen(config.port, () => {
    console.log(`HP Gas Operations server listening on http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err.message);
  process.exit(1);
});
