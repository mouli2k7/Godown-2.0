-- Phase 7a: Composite performance indexes for multi-year scale queries

CREATE INDEX IF NOT EXISTS idx_stock_ledger_status_occurred
  ON stock_ledger_entries(confirmation_status, occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_type_occurred
  ON stock_ledger_entries(movement_type, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_trips_dispatch_agent_status
  ON trips(dispatch_at DESC, delivery_agent_id, status);

CREATE INDEX IF NOT EXISTS idx_trips_return_at
  ON trips(return_at DESC)
  WHERE return_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_date_approval
  ON attendance_records(attendance_date DESC, approval_status);

CREATE INDEX IF NOT EXISTS idx_audit_log_action_time
  ON audit_log(action, time DESC);

CREATE INDEX IF NOT EXISTS idx_physical_counts_status_date
  ON physical_stock_counts(status, count_date DESC);
