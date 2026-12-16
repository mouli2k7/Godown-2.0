const crypto = require("crypto");

const ENVELOPE_PREFIX = "enc-v1";

function deriveAes256Key(keyMaterial, purpose = "hpg-data") {
  const secret = String(keyMaterial || "");
  if (!secret) {
    throw new Error("Encryption key material is required.");
  }
  return crypto.createHash("sha256").update(`${purpose}:${secret}`).digest();
}

function encryptAesGcm(plaintext, keyMaterial, purpose = "hpg-data") {
  const key = deriveAes256Key(keyMaterial, purpose);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const input = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext), "utf8");
  const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptAesGcm(envelope, keyMaterial, purpose = "hpg-data") {
  const parts = String(envelope || "").split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_PREFIX) {
    throw new Error("Invalid encrypted payload format.");
  }
  const key = deriveAes256Key(keyMaterial, purpose);
  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const ciphertext = Buffer.from(parts[3], "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

module.exports = {
  ENVELOPE_PREFIX,
  deriveAes256Key,
  encryptAesGcm,
  decryptAesGcm
};
