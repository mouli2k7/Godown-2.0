const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { getConfig } = require("../src/config");
const { encryptAesGcm } = require("../src/utils/cryptoBox");

function resolvePgBin(toolName) {
  const candidates = [
    `/opt/homebrew/opt/postgresql@16/bin/${toolName}`,
    `/usr/local/opt/postgresql@16/bin/${toolName}`,
    toolName
  ];
  for (const bin of candidates) {
    if (bin === toolName || fs.existsSync(bin)) {
      return bin;
    }
  }
  return toolName;
}

function pruneOldBackups(backupDir, retentionDays) {
  const days = Number(retentionDays);
  if (!Number.isFinite(days) || days <= 0 || !fs.existsSync(backupDir)) {
    return [];
  }
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const name of fs.readdirSync(backupDir)) {
    if (!name.endsWith(".sql.enc") && !name.endsWith(".sha256")) continue;
    const full = path.join(backupDir, name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(full);
      removed.push(name);
    }
  }
  return removed;
}

function createEncryptedBackup({
  databaseUrl,
  backupDir,
  encryptionKey,
  retentionDays = 30
}) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to create a backup.");
  }
  if (!encryptionKey || String(encryptionKey).trim().length < 16) {
    throw new Error("BACKUP_ENCRYPTION_KEY (at least 16 characters) is required to encrypt backups.");
  }

  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const baseName = `hp_gas_backup_${stamp}`;
  const outPath = path.join(backupDir, `${baseName}.sql.enc`);
  const hashPath = path.join(backupDir, `${baseName}.sha256`);

  const pgDump = resolvePgBin("pg_dump");
  const dumpSql = execFileSync(
    pgDump,
    ["--clean", "--if-exists", "--no-owner", "--no-privileges", databaseUrl],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
  );

  const encrypted = encryptAesGcm(dumpSql, encryptionKey, "hpg-db-backup-v1");
  fs.writeFileSync(outPath, encrypted, { encoding: "utf8", mode: 0o600 });

  const sha256 = crypto.createHash("sha256").update(encrypted, "utf8").digest("hex");
  fs.writeFileSync(
    hashPath,
    JSON.stringify(
      {
        file: path.basename(outPath),
        sha256,
        createdAt: new Date().toISOString(),
        format: "enc-v1:aes-256-gcm:pg_dump"
      },
      null,
      2
    ) + "\n",
    { encoding: "utf8", mode: 0o600 }
  );

  const pruned = pruneOldBackups(backupDir, retentionDays);
  return {
    backupFile: outPath,
    checksumFile: hashPath,
    sha256,
    bytes: Buffer.byteLength(encrypted, "utf8"),
    pruned
  };
}

function main() {
  const cfg = getConfig();
  const backupDir = path.resolve(
    process.cwd(),
    process.env.BACKUP_DIR || "./backups"
  );
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 30);
  const key = cfg.backupEncryptionKey || process.env.BACKUP_ENCRYPTION_KEY;

  const res = createEncryptedBackup({
    databaseUrl: cfg.databaseUrl,
    backupDir,
    encryptionKey: key,
    retentionDays
  });

  console.log(`Encrypted backup written: ${res.backupFile} (${res.bytes} bytes, sha256=${res.sha256.slice(0, 12)}...)`);
  if (res.pruned.length > 0) {
    console.log(`Pruned ${res.pruned.length} expired backup artifact(s) older than ${retentionDays} days.`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error("Backup failed:", err.message);
    process.exit(1);
  }
}

module.exports = {
  resolvePgBin,
  pruneOldBackups,
  createEncryptedBackup
};
