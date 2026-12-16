const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { getConfig } = require("../src/config");
const { decryptAesGcm } = require("../src/utils/cryptoBox");
const { resolvePgBin } = require("./backup");

function restoreEncryptedBackup({
  backupFile,
  targetDatabaseUrl,
  encryptionKey
}) {
  if (!backupFile || !fs.existsSync(backupFile)) {
    throw new Error(`Backup file not found: ${backupFile}`);
  }
  if (!targetDatabaseUrl) {
    throw new Error("Target database URL is required for restore.");
  }
  if (!encryptionKey || String(encryptionKey).trim().length < 16) {
    throw new Error("BACKUP_ENCRYPTION_KEY (at least 16 characters) is required to decrypt backup.");
  }

  const encrypted = fs.readFileSync(backupFile, "utf8");
  const hashFile = backupFile.replace(/\.sql\.enc$/, ".sha256");
  if (fs.existsSync(hashFile)) {
    const manifest = JSON.parse(fs.readFileSync(hashFile, "utf8"));
    const actualHash = crypto.createHash("sha256").update(encrypted, "utf8").digest("hex");
    if (manifest.sha256 !== actualHash) {
      throw new Error("Backup checksum mismatch: encrypted file may be corrupted or tampered.");
    }
  }

  const sqlBuffer = decryptAesGcm(encrypted, encryptionKey, "hpg-db-backup-v1");
  const psql = resolvePgBin("psql");
  execFileSync(
    psql,
    ["-v", "ON_ERROR_STOP=1", targetDatabaseUrl],
    {
      input: sqlBuffer,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024
    }
  );

  return {
    restoredFrom: path.resolve(backupFile),
    bytesSql: sqlBuffer.length
  };
}

function main() {
  const args = process.argv.slice(2);
  let backupFile = "";
  let targetUrl = process.env.TARGET_DATABASE_URL || "";

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--file" && args[i + 1]) {
      backupFile = args[++i];
    } else if (args[i] === "--target-url" && args[i + 1]) {
      targetUrl = args[++i];
    } else if (!backupFile && !args[i].startsWith("--")) {
      backupFile = args[i];
    }
  }

  const cfg = getConfig();
  if (!targetUrl) {
    targetUrl = cfg.databaseUrl;
  }
  const key = cfg.backupEncryptionKey || process.env.BACKUP_ENCRYPTION_KEY;

  const res = restoreEncryptedBackup({
    backupFile,
    targetDatabaseUrl: targetUrl,
    encryptionKey: key
  });
  console.log(`Database restore completed from ${res.restoredFrom} (${res.bytesSql} bytes SQL).`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error("Restore failed:", err.message);
    process.exit(1);
  }
}

module.exports = {
  restoreEncryptedBackup
};
