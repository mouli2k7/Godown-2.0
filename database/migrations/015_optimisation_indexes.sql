-- Phase 8 (Optimisation): Composite, covering, and partial indexes for high-frequency
-- paginated listings, balance aggregations, and IST day-window reports.

CREATE INDEX IF NOT EXISTS idx_audit_log_time_id
  ON audit_log(time DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_confirmed_occurred_cov
  ON stock_ledger_entries(occurred_at DESC, id DESC)
  INCLUDE (from_category, to_category, quantity, movement_type, related_employee_id)
  WHERE confirmation_status = 'confirmed';

CREATE INDEX IF NOT EXISTS idx_stock_ledger_related_trip
  ON stock_ledger_entries(related_trip_id, occurred_at DESC, id DESC)
  WHERE related_trip_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trips_status_activity_desc
  ON trips(status, COALESCE(dispatch_at, created_at) DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_trips_recent_order
  ON trips(COALESCE(dispatch_at, created_at) DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_corrections_pending_time
  ON correction_requests(requested_at DESC, id DESC)
  WHERE status = 'pending';
