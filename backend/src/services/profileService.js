const { getRoleLabel } = require("../permissions");
const { encryptAesGcm, decryptAesGcm } = require("../utils/cryptoBox");

const CREDENTIAL_PURPOSE = "hpg-portal-credential-v1";

function isMissingProfileSchemaOrMockErr(err) {
  return Boolean(
    err &&
      err.message &&
      /(unsupported query|unhandled.*sql|does not exist|relation .* does not exist)/i.test(err.message)
  );
}

function getProfileEncKey(config = {}) {
  const key = config.biometricKey || config.sessionSecret || "";
  if (!key) {
    throw new Error("Encryption secret (BIOMETRIC_ENCRYPTION_KEY or SESSION_SECRET) is required.");
  }
  return key;
}

function encryptPortalPassword(plainPassword, config) {
  const pwd = String(plainPassword || "");
  if (!pwd) return "";
  return encryptAesGcm(pwd, getProfileEncKey(config), CREDENTIAL_PURPOSE);
}

function decryptPortalPassword(encryptedEnvelope, config) {
  const raw = String(encryptedEnvelope || "").trim();
  if (!raw) return "";
  try {
    return decryptAesGcm(raw, getProfileEncKey(config), CREDENTIAL_PURPOSE).toString("utf8");
  } catch (err) {
    return "";
  }
}

async function safeProfileQuery(db, sql, params = []) {
  try {
    return await db.query(sql, params);
  } catch (err) {
    if (isMissingProfileSchemaOrMockErr(err)) {
      return { rows: [] };
    }
    throw err;
  }
}

async function loadUserProfileDetails(db, userId) {
  const res = await safeProfileQuery(
    db,
    `SELECT user_id, email, designation, credential_encrypted, updated_at
     FROM user_profile_details
     WHERE user_id = $1`,
    [Number(userId)]
  );
  const row = res.rows[0] || null;
  return {
    email: row ? row.email || "" : "",
    designation: row ? row.designation || "" : "",
    credentialEncrypted: row ? row.credential_encrypted || "" : "",
    updatedAt: row ? row.updated_at || null : null
  };
}

async function loadAllProfileDetails(db) {
  const res = await safeProfileQuery(
    db,
    `SELECT user_id, email, designation, credential_encrypted, updated_at
     FROM user_profile_details`
  );
  const map = new Map();
  for (const row of res.rows) {
    map.set(Number(row.user_id), {
      email: row.email || "",
      designation: row.designation || "",
      credentialEncrypted: row.credential_encrypted || "",
      updatedAt: row.updated_at || null
    });
  }
  return map;
}

async function upsertUserProfileDetails(db, userId, fields = {}, config = {}) {
  const existing = await loadUserProfileDetails(db, userId);
  const nextEmail = fields.email !== undefined ? String(fields.email || "").trim() : existing.email;
  const nextDesignation =
    fields.designation !== undefined ? String(fields.designation || "").trim() : existing.designation;
  const nextCredEnc = fields.plainPassword
    ? encryptPortalPassword(fields.plainPassword, config)
    : fields.credentialEncrypted !== undefined
      ? String(fields.credentialEncrypted || "")
      : existing.credentialEncrypted;

  await safeProfileQuery(
    db,
    `INSERT INTO user_profile_details (user_id, email, designation, credential_encrypted, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       email = EXCLUDED.email,
       designation = EXCLUDED.designation,
       credential_encrypted = CASE
         WHEN EXCLUDED.credential_encrypted <> '' THEN EXCLUDED.credential_encrypted
         ELSE user_profile_details.credential_encrypted
       END,
       updated_at = NOW()`,
    [Number(userId), nextEmail, nextDesignation, nextCredEnc]
  );

  return {
    email: nextEmail,
    designation: nextDesignation,
    credentialEncrypted: nextCredEnc
  };
}

async function ensureCredentialOnLogin(db, userRow, plainPassword, config) {
  if (!userRow || !userRow.id || !plainPassword) return;
  const existing = await loadUserProfileDetails(db, userRow.id);
  const existingPlain = decryptPortalPassword(existing.credentialEncrypted, config);
  if (existingPlain === plainPassword) {
    return;
  }
  const nextCredEnc = encryptPortalPassword(plainPassword, config);
  await safeProfileQuery(
    db,
    `INSERT INTO user_profile_details (user_id, email, designation, credential_encrypted, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       credential_encrypted = EXCLUDED.credential_encrypted,
       updated_at = NOW()`,
    [Number(userRow.id), existing.email || "", existing.designation || "", nextCredEnc]
  );
}

function buildEmployeeProfilePayload(userRow, details = {}, config = {}, { includePassword = false } = {}) {
  const { toSafeUser } = require("./userService");
  const safe = toSafeUser(userRow);
  const effectiveDesignation = details.designation || getRoleLabel(safe.role);
  const decryptedPassword = includePassword
    ? decryptPortalPassword(details.credentialEncrypted, config)
    : undefined;

  return {
    ...safe,
    email: details.email || "",
    designation: effectiveDesignation,
    rawDesignation: details.designation || "",
    hasStoredPassword: Boolean(details.credentialEncrypted),
    ...(includePassword ? { loginPassword: decryptedPassword || "" } : {})
  };
}

function formatProfileRequest(row) {
  return {
    id: row.id,
    requestCode: row.request_code || `PCR-${String(row.id).padStart(4, "0")}`,
    userId: row.user_id,
    employeeCode: row.employee_code || "",
    employeeName: row.employee_name || "",
    role: row.role || "",
    status: row.status,
    oldName: row.old_name || "",
    oldDesignation: row.old_designation || "",
    oldPhone: row.old_phone || "",
    oldEmail: row.old_email || "",
    oldUsername: row.old_username || "",
    newName: row.new_name || "",
    newDesignation: row.new_designation || "",
    newPhone: row.new_phone || "",
    newEmail: row.new_email || "",
    newUsername: row.new_username || "",
    hasPasswordChange: Boolean(row.has_password_change),
    reason: row.reason || "",
    requestedAt: row.requested_at,
    reviewedBy: row.reviewed_by || null,
    reviewedByName: row.reviewed_by_name || "",
    reviewedAt: row.reviewed_at || null,
    reviewComment: row.review_comment || ""
  };
}

module.exports = {
  isMissingProfileSchemaOrMockErr,
  encryptPortalPassword,
  decryptPortalPassword,
  safeProfileQuery,
  loadUserProfileDetails,
  loadAllProfileDetails,
  upsertUserProfileDetails,
  ensureCredentialOnLogin,
  buildEmployeeProfilePayload,
  formatProfileRequest
};
