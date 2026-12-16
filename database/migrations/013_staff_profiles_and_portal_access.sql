-- Staff Profiles (email, designation, encrypted login credential), Profile Change Requests, and Admin Portal Access

CREATE TABLE IF NOT EXISTS user_profile_details (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  designation TEXT NOT NULL DEFAULT '',
  credential_encrypted TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profile_change_requests (
  id SERIAL PRIMARY KEY,
  request_code TEXT UNIQUE NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  old_name TEXT NOT NULL DEFAULT '',
  old_designation TEXT NOT NULL DEFAULT '',
  old_phone TEXT NOT NULL DEFAULT '',
  old_email TEXT NOT NULL DEFAULT '',
  old_username TEXT NOT NULL DEFAULT '',
  new_name TEXT NOT NULL DEFAULT '',
  new_designation TEXT NOT NULL DEFAULT '',
  new_phone TEXT NOT NULL DEFAULT '',
  new_email TEXT NOT NULL DEFAULT '',
  new_username TEXT NOT NULL DEFAULT '',
  new_password_hash TEXT NOT NULL DEFAULT '',
  new_credential_encrypted TEXT NOT NULL DEFAULT '',
  has_password_change BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT NOT NULL DEFAULT '',
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_comment TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_profile_req_one_pending
  ON profile_change_requests(user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_profile_req_status_time
  ON profile_change_requests(status, requested_at DESC);

CREATE OR REPLACE FUNCTION set_profile_change_request_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.request_code IS NULL OR NEW.request_code = '' THEN
    NEW.request_code := 'PCR-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_profile_change_request_code ON profile_change_requests;
CREATE TRIGGER trg_profile_change_request_code
  BEFORE INSERT ON profile_change_requests
  FOR EACH ROW
  EXECUTE FUNCTION set_profile_change_request_code();

CREATE TABLE IF NOT EXISTS session_portal_switches (
  sid TEXT PRIMARY KEY REFERENCES sessions(sid) ON DELETE CASCADE,
  admin_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_portal_switches_admin ON session_portal_switches(admin_user_id);
