-- Phase 5 Schema: Correction Requests, Trip Revision History, Ledger Reversal Links, and Confirmed Record Locks
-- Scope: Confirmed trips (dispatches/returns) and stock ledger entries. Attendance corrections remain TBD.

ALTER TABLE stock_ledger_entries
  ADD COLUMN IF NOT EXISTS entry_kind TEXT NOT NULL DEFAULT 'normal'
    CHECK (entry_kind IN ('normal', 'reversal', 'replacement')),
  ADD COLUMN IF NOT EXISTS reverses_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  ADD COLUMN IF NOT EXISTS correction_request_id INTEGER;

ALTER TABLE physical_stock_counts
  ADD COLUMN IF NOT EXISTS corrected_after_close BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_corrected_after_close_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION protect_physical_stock_counts()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'physical_stock_counts cannot be deleted; original count history must be preserved';
  END IF;

  -- Preserve all original count snapshots and discrepancies forever.
  IF NEW.id <> OLD.id
     OR NEW.count_code <> OLD.count_code
     OR NEW.count_type <> OLD.count_type
     OR NEW.count_date <> OLD.count_date
     OR NEW.counted_at <> OLD.counted_at
     OR NEW.counted_by <> OLD.counted_by
     OR NEW.system_full <> OLD.system_full
     OR NEW.system_empty <> OLD.system_empty
     OR NEW.system_damaged <> OLD.system_damaged
     OR NEW.physical_full <> OLD.physical_full
     OR NEW.physical_empty <> OLD.physical_empty
     OR NEW.physical_damaged <> OLD.physical_damaged
     OR NEW.discrepancy_full <> OLD.discrepancy_full
     OR NEW.discrepancy_empty <> OLD.discrepancy_empty
     OR NEW.discrepancy_damaged <> OLD.discrepancy_damaged THEN
    RAISE EXCEPTION 'physical_stock_counts original figures cannot be modified';
  END IF;

  -- Allow marking corrected_after_close without altering count values, or resolving discrepancy_flagged -> resolved.
  IF NEW.status <> OLD.status AND NOT (OLD.status = 'discrepancy_flagged' AND NEW.status = 'resolved') THEN
    RAISE EXCEPTION 'physical_stock_counts status transition not permitted';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS is_corrected BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS correction_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_corrected_at TIMESTAMPTZ;

-- Database-level lock on confirmed trips: once a trip is open or returned, confirmed quantities
-- cannot be altered except inside an approved correction transaction setting app.allow_trip_correction = 'on'.
CREATE OR REPLACE FUNCTION protect_confirmed_trips()
RETURNS TRIGGER AS $$
DECLARE
  allow_correction TEXT := COALESCE(current_setting('app.allow_trip_correction', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trips cannot be deleted; confirmed trip history must be preserved';
  END IF;

  IF allow_correction = 'on' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'open' THEN
    IF NEW.full_dispatched <> OLD.full_dispatched
       OR NEW.delivery_agent_id <> OLD.delivery_agent_id
       OR NEW.dispatch_at IS DISTINCT FROM OLD.dispatch_at
       OR NEW.dispatch_ledger_entry_id IS DISTINCT FROM OLD.dispatch_ledger_entry_id THEN
      RAISE EXCEPTION 'Confirmed dispatch fields cannot be edited directly; submit a correction request';
    END IF;
  ELSIF OLD.status IN ('returned', 'returned_with_exception') THEN
    IF NEW.full_dispatched <> OLD.full_dispatched
       OR NEW.full_returned_undelivered IS DISTINCT FROM OLD.full_returned_undelivered
       OR NEW.empty_returned IS DISTINCT FROM OLD.empty_returned
       OR NEW.delivered_count IS DISTINCT FROM OLD.delivered_count
       OR NEW.delivery_agent_id <> OLD.delivery_agent_id
       OR NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'Confirmed trip records cannot be edited directly; submit a correction request';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trips_protect_confirmed ON trips;
CREATE TRIGGER trg_trips_protect_confirmed
  BEFORE UPDATE OR DELETE ON trips
  FOR EACH ROW
  EXECUTE FUNCTION protect_confirmed_trips();

CREATE TABLE IF NOT EXISTS correction_requests (
  id SERIAL PRIMARY KEY,
  request_code TEXT UNIQUE NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('trip', 'stock_ledger')),
  target_id INTEGER NOT NULL,
  target_code TEXT NOT NULL,
  field_name TEXT NOT NULL CHECK (
    field_name IN ('full_dispatched', 'full_returned_undelivered', 'empty_returned', 'quantity')
  ),
  original_value INTEGER NOT NULL,
  proposed_value INTEGER NOT NULL,
  reason TEXT NOT NULL,
  requested_by INTEGER NOT NULL REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_comment TEXT NOT NULL DEFAULT '',
  reversing_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  replacement_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id)
);

-- Enforce only one pending correction request per target record.
CREATE UNIQUE INDEX IF NOT EXISTS idx_corrections_one_pending_per_record
  ON correction_requests(target_type, target_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_corrections_status ON correction_requests(status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_corrections_requester ON correction_requests(requested_by, requested_at DESC);

CREATE OR REPLACE FUNCTION set_correction_request_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.request_code IS NULL OR NEW.request_code = '' THEN
    NEW.request_code := 'COR-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_correction_request_code ON correction_requests;
CREATE TRIGGER trg_correction_request_code
  BEFORE INSERT ON correction_requests
  FOR EACH ROW
  EXECUTE FUNCTION set_correction_request_code();

CREATE TABLE IF NOT EXISTS trip_revisions (
  id SERIAL PRIMARY KEY,
  trip_id INTEGER NOT NULL REFERENCES trips(id),
  correction_request_id INTEGER NOT NULL REFERENCES correction_requests(id),
  field_name TEXT NOT NULL,
  old_value INTEGER NOT NULL,
  new_value INTEGER NOT NULL,
  old_delivered_count INTEGER,
  new_delivered_count INTEGER,
  old_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  reversing_transaction_id TEXT NOT NULL DEFAULT '',
  replacement_transaction_id TEXT NOT NULL DEFAULT '',
  requested_by INTEGER NOT NULL REFERENCES users(id),
  approved_by INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  review_comment TEXT NOT NULL DEFAULT '',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_revisions_trip ON trip_revisions(trip_id, applied_at DESC);
