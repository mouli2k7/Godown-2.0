-- Phase 4 Schema: Delivery Trips and Fingerprint-Confirmed Dispatches/Returns
-- Depends on Phase 2 (users, fingerprint_templates) and Phase 3 (stock_ledger_entries).

CREATE TABLE IF NOT EXISTS trips (
  id SERIAL PRIMARY KEY,
  trip_code TEXT UNIQUE NOT NULL,
  delivery_agent_id INTEGER NOT NULL REFERENCES users(id),
  dispatch_at TIMESTAMPTZ,
  full_dispatched INTEGER NOT NULL CHECK (full_dispatched > 0),
  dispatch_recorded_by INTEGER NOT NULL REFERENCES users(id),
  dispatch_confirmation_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    dispatch_confirmation_status IN ('pending', 'confirmed', 'cancelled', 'not_confirmed')
  ),
  dispatch_verification_method TEXT CHECK (
    dispatch_verification_method IS NULL OR dispatch_verification_method IN ('fingerprint', 'simulated_fingerprint', 'admin_manual')
  ),
  dispatch_manual_reason TEXT NOT NULL DEFAULT '',
  dispatch_confirmed_by INTEGER REFERENCES users(id),
  dispatch_confirmed_at TIMESTAMPTZ,
  dispatch_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  dispatch_idempotency_key TEXT,
  return_at TIMESTAMPTZ,
  empty_returned INTEGER CHECK (empty_returned IS NULL OR empty_returned >= 0),
  full_returned_undelivered INTEGER CHECK (full_returned_undelivered IS NULL OR full_returned_undelivered >= 0),
  delivered_count INTEGER CHECK (delivered_count IS NULL OR delivered_count >= 0),
  trip_duration_minutes INTEGER CHECK (trip_duration_minutes IS NULL OR trip_duration_minutes >= 0),
  return_recorded_by INTEGER REFERENCES users(id),
  return_confirmation_status TEXT CHECK (
    return_confirmation_status IS NULL OR return_confirmation_status IN ('pending', 'confirmed', 'not_confirmed')
  ),
  return_verification_method TEXT CHECK (
    return_verification_method IS NULL OR return_verification_method IN ('fingerprint', 'simulated_fingerprint', 'admin_manual')
  ),
  return_manual_reason TEXT NOT NULL DEFAULT '',
  return_confirmed_by INTEGER REFERENCES users(id),
  return_confirmed_at TIMESTAMPTZ,
  return_exception_note TEXT NOT NULL DEFAULT '',
  return_full_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  return_empty_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  return_idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'cancelled', 'open', 'returned', 'returned_with_exception')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Default rule (pending owner confirmation): one active (pending or open) trip per delivery agent at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_one_active_per_agent
  ON trips(delivery_agent_id)
  WHERE status IN ('pending', 'open');

CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_dispatch_idempotency
  ON trips(dispatch_idempotency_key)
  WHERE dispatch_idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_return_idempotency
  ON trips(return_idempotency_key)
  WHERE return_idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trips_status ON trips(status);
CREATE INDEX IF NOT EXISTS idx_trips_agent ON trips(delivery_agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trips_dispatch_at ON trips(dispatch_at DESC);

CREATE OR REPLACE FUNCTION set_trip_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.trip_code IS NULL OR NEW.trip_code = '' THEN
    NEW.trip_code := 'T-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_trips_code ON trips;
CREATE TRIGGER trg_trips_code
  BEFORE INSERT ON trips
  FOR EACH ROW
  EXECUTE FUNCTION set_trip_code();
