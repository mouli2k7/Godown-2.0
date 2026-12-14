-- Phase 2 Fix: Track whether fingerprint templates and scanner attendance
-- records came from the simulator so fake simulator data is clearly marked
-- and can be cleaned up safely.

ALTER TABLE fingerprint_templates
  ADD COLUMN IF NOT EXISTS is_simulated BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS is_simulated BOOLEAN NOT NULL DEFAULT FALSE;

-- Pre-migration rows in fingerprint_templates and scanner-based attendance_records
-- were created before real scanner hardware was integrated.
UPDATE fingerprint_templates
SET is_simulated = TRUE
WHERE is_simulated = FALSE;

UPDATE attendance_records
SET is_simulated = TRUE
WHERE method = 'scanner' AND is_simulated = FALSE;
