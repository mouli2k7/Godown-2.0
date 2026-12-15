-- Phase 3 Schema: Append-only Cylinder Stock Ledger and Physical Stock Counts
-- Core Principle 2: Balances are derived strictly from stock_ledger_entries; never stored or overwritten.

CREATE TABLE IF NOT EXISTS physical_stock_counts (
  id SERIAL PRIMARY KEY,
  count_code TEXT UNIQUE NOT NULL,
  count_type TEXT NOT NULL CHECK (count_type IN ('opening', 'closing')),
  count_date DATE NOT NULL,
  counted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  counted_by INTEGER NOT NULL REFERENCES users(id),
  system_full INTEGER NOT NULL,
  system_empty INTEGER NOT NULL,
  system_damaged INTEGER NOT NULL,
  system_missing_disputed INTEGER NOT NULL DEFAULT 0,
  system_at_filling_plant INTEGER NOT NULL DEFAULT 0,
  system_with_agents INTEGER NOT NULL DEFAULT 0,
  physical_full INTEGER NOT NULL CHECK (physical_full >= 0),
  physical_empty INTEGER NOT NULL CHECK (physical_empty >= 0),
  physical_damaged INTEGER NOT NULL CHECK (physical_damaged >= 0),
  discrepancy_full INTEGER NOT NULL,
  discrepancy_empty INTEGER NOT NULL,
  discrepancy_damaged INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('matched', 'discrepancy_flagged', 'resolved')),
  notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_physical_counts_idempotency
  ON physical_stock_counts(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_physical_counts_date
  ON physical_stock_counts(count_date DESC, counted_at DESC);

CREATE OR REPLACE FUNCTION set_physical_count_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.count_code IS NULL OR NEW.count_code = '' THEN
    NEW.count_code := 'CNT-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_physical_counts_code ON physical_stock_counts;
CREATE TRIGGER trg_physical_counts_code
  BEFORE INSERT ON physical_stock_counts
  FOR EACH ROW
  EXECUTE FUNCTION set_physical_count_code();

CREATE OR REPLACE FUNCTION protect_physical_stock_counts()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'physical_stock_counts cannot be deleted; original count history must be preserved';
  END IF;

  IF OLD.status <> 'discrepancy_flagged' OR NEW.status <> 'resolved' THEN
    RAISE EXCEPTION 'physical_stock_counts original figures cannot be modified';
  END IF;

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

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_physical_counts_no_delete ON physical_stock_counts;
CREATE TRIGGER trg_physical_counts_no_delete
  BEFORE DELETE ON physical_stock_counts
  FOR EACH ROW
  EXECUTE FUNCTION protect_physical_stock_counts();

DROP TRIGGER IF EXISTS trg_physical_counts_immutable ON physical_stock_counts;
CREATE TRIGGER trg_physical_counts_immutable
  BEFORE UPDATE ON physical_stock_counts
  FOR EACH ROW
  EXECUTE FUNCTION protect_physical_stock_counts();

CREATE TABLE IF NOT EXISTS stock_ledger_entries (
  id SERIAL PRIMARY KEY,
  transaction_id TEXT UNIQUE NOT NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'opening_stock',
      'plant_full_receipt',
      'plant_empty_out',
      'plant_refill_return',
      'dispatch_out',
      'return_full_undelivered',
      'return_empty',
      'damaged_marked',
      'missing_disputed',
      'approved_adjustment'
    )
  ),
  cylinder_status TEXT NOT NULL CHECK (
    cylinder_status IN ('full', 'empty', 'damaged', 'missing_disputed', 'at_filling_plant', 'with_agents')
  ),
  from_category TEXT CHECK (
    from_category IS NULL OR from_category IN ('full', 'empty', 'damaged', 'missing_disputed', 'at_filling_plant', 'with_agents')
  ),
  to_category TEXT CHECK (
    to_category IS NULL OR to_category IN ('full', 'empty', 'damaged', 'missing_disputed', 'at_filling_plant', 'with_agents')
  ),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  related_employee_id INTEGER REFERENCES users(id),
  related_trip_id TEXT,
  confirmation_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (
    confirmation_status IN ('confirmed', 'pending', 'not_confirmed')
  ),
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  audit_ref TEXT NOT NULL DEFAULT '',
  count_id INTEGER REFERENCES physical_stock_counts(id),
  notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_category IS NOT NULL OR to_category IS NOT NULL),
  CHECK (from_category IS DISTINCT FROM to_category)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_ledger_idempotency
  ON stock_ledger_entries(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_ledger_occurred
  ON stock_ledger_entries(occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_movement_type
  ON stock_ledger_entries(movement_type);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_employee
  ON stock_ledger_entries(related_employee_id);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_status
  ON stock_ledger_entries(confirmation_status);

CREATE OR REPLACE FUNCTION set_stock_ledger_transaction_id()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.transaction_id IS NULL OR NEW.transaction_id = '' THEN
    NEW.transaction_id := 'L-' || LPAD(NEW.id::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_ledger_tx_id ON stock_ledger_entries;
CREATE TRIGGER trg_stock_ledger_tx_id
  BEFORE INSERT ON stock_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION set_stock_ledger_transaction_id();

-- Enforce append-only rule in the database: no UPDATE or DELETE is permitted on stock_ledger_entries.
CREATE OR REPLACE FUNCTION prevent_stock_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'stock_ledger_entries is append-only; % operations are not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_ledger_no_update ON stock_ledger_entries;
CREATE TRIGGER trg_stock_ledger_no_update
  BEFORE UPDATE ON stock_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION prevent_stock_ledger_mutation();

DROP TRIGGER IF EXISTS trg_stock_ledger_no_delete ON stock_ledger_entries;
CREATE TRIGGER trg_stock_ledger_no_delete
  BEFORE DELETE ON stock_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION prevent_stock_ledger_mutation();
