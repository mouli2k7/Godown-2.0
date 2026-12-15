-- Phase 4 enhancement: optional reason when full cylinders are returned undelivered.

ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS undelivered_reason TEXT NOT NULL DEFAULT '';
