-- Phase 2 Schema: godown_manager role, joined_date on users,
-- protected fingerprint_templates, and attendance_records.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS joined_date DATE NOT NULL DEFAULT CURRENT_DATE;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin', 'office', 'godown', 'godown_manager', 'delivery', 'driver'));

CREATE TABLE IF NOT EXISTS fingerprint_templates (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  finger_position TEXT NOT NULL CHECK (finger_position IN ('thumb', 'index', 'middle')),
  template_hash TEXT NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  enrolled_by INTEGER REFERENCES users(id),
  UNIQUE (user_id, finger_position)
);

CREATE INDEX IF NOT EXISTS idx_fingerprint_templates_user_id ON fingerprint_templates(user_id);

CREATE TABLE IF NOT EXISTS attendance_records (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  check_in_at TIMESTAMPTZ,
  check_out_at TIMESTAMPTZ,
  duration_minutes INTEGER,
  method TEXT NOT NULL CHECK (method IN ('scanner', 'manual')),
  check_out_method TEXT CHECK (check_out_method IN ('scanner', 'manual')),
  verification_result TEXT NOT NULL DEFAULT 'matched',
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('approved', 'pending', 'rejected')),
  status TEXT NOT NULL DEFAULT 'incomplete' CHECK (status IN ('present', 'incomplete', 'pending', 'rejected')),
  entered_by INTEGER REFERENCES users(id),
  entered_at TIMESTAMPTZ,
  entry_reason TEXT NOT NULL DEFAULT '',
  entered_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
  check_out_entered_by INTEGER REFERENCES users(id),
  check_out_entered_at TIMESTAMPTZ,
  check_out_reason TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT NOT NULL DEFAULT '',
  last_scan_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_records(attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_records(user_id, attendance_date DESC);
