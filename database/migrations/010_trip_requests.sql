-- Delivery staff trip requests (self-entered trip start / turnaround, approved/edited/declined by godown_manager or admin)

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'trips'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%dispatch_verification_method%'
        OR pg_get_constraintdef(oid) ILIKE '%return_verification_method%'
      )
  LOOP
    EXECUTE format('ALTER TABLE trips DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE trips
  ADD CONSTRAINT trips_dispatch_verification_method_check CHECK (
    dispatch_verification_method IS NULL OR dispatch_verification_method IN ('fingerprint', 'simulated_fingerprint', 'admin_manual', 'agent_request_approved')
  ),
  ADD CONSTRAINT trips_return_verification_method_check CHECK (
    return_verification_method IS NULL OR return_verification_method IN ('fingerprint', 'simulated_fingerprint', 'admin_manual', 'agent_request_approved')
  );

CREATE TABLE IF NOT EXISTS trip_requests (
  id SERIAL PRIMARY KEY,
  request_code TEXT NOT NULL DEFAULT '',
  delivery_agent_id INTEGER NOT NULL REFERENCES users(id),
  request_date DATE NOT NULL,
  trip_sequence_for_day INTEGER NOT NULL CHECK (trip_sequence_for_day >= 1),
  closes_trip_id INTEGER REFERENCES trips(id),
  requested_next_full INTEGER NOT NULL CHECK (requested_next_full > 0),
  requested_prev_empty_returned INTEGER CHECK (requested_prev_empty_returned IS NULL OR requested_prev_empty_returned >= 0),
  requested_prev_full_undelivered INTEGER CHECK (requested_prev_full_undelivered IS NULL OR requested_prev_full_undelivered >= 0),
  agent_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  approved_next_full INTEGER CHECK (approved_next_full IS NULL OR approved_next_full > 0),
  approved_prev_empty_returned INTEGER CHECK (approved_prev_empty_returned IS NULL OR approved_prev_empty_returned >= 0),
  approved_prev_full_undelivered INTEGER CHECK (approved_prev_full_undelivered IS NULL OR approved_prev_full_undelivered >= 0),
  was_edited BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT NOT NULL DEFAULT '',
  closed_trip_id INTEGER REFERENCES trips(id),
  created_trip_id INTEGER REFERENCES trips(id),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_requests_one_pending_per_agent
  ON trip_requests(delivery_agent_id)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_requests_idempotency
  ON trip_requests(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trip_requests_status_created
  ON trip_requests(status, created_at DESC);

CREATE OR REPLACE FUNCTION generate_trip_request_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.request_code IS NULL OR NEW.request_code = '' THEN
    NEW.request_code := 'TRQ-' || LPAD(NEW.id::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_trip_request_code ON trip_requests;
CREATE TRIGGER trg_set_trip_request_code
BEFORE INSERT ON trip_requests
FOR EACH ROW
EXECUTE FUNCTION generate_trip_request_code();
