-- Phase 7b Schema: Trusted Kiosk Devices, Admin TOTP 2FA, Recovery Codes, MFA Challenges, and Session Activity Timeout

CREATE TABLE IF NOT EXISTS trusted_kiosk_devices (
  id SERIAL PRIMARY KEY,
  device_code TEXT UNIQUE NOT NULL DEFAULT '',
  device_name TEXT NOT NULL,
  device_scope TEXT NOT NULL DEFAULT 'both' CHECK (device_scope IN ('attendance', 'godown', 'both')),
  token_hash TEXT UNIQUE NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  registered_by INTEGER NOT NULL REFERENCES users(id),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ,
  revoked_by INTEGER REFERENCES users(id),
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_trusted_kiosk_active ON trusted_kiosk_devices(active, device_scope);

CREATE OR REPLACE FUNCTION set_trusted_kiosk_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.device_code IS NULL OR NEW.device_code = '' THEN
    NEW.device_code := 'KIOSK-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trusted_kiosk_code ON trusted_kiosk_devices;
CREATE TRIGGER trg_trusted_kiosk_code
BEFORE INSERT ON trusted_kiosk_devices
FOR EACH ROW
EXECUTE FUNCTION set_trusted_kiosk_code();

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS totp_pending_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS totp_failed_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS totp_locked_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS totp_last_used_step BIGINT,
  ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS totp_recovery_codes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery_codes(user_id, used_at);

CREATE TABLE IF NOT EXISTS mfa_challenges (
  challenge_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mfa_challenges_expires ON mfa_challenges(expires_at);

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS max_idle_minutes INTEGER;
