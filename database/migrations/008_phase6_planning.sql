-- Phase 6 Schema: Pending Orders, Incoming Plant Stock, and Next-Day Planning Settings

CREATE TABLE IF NOT EXISTS pending_orders (
  id SERIAL PRIMARY KEY,
  order_code TEXT NOT NULL DEFAULT '',
  target_date DATE NOT NULL,
  full_quantity INTEGER NOT NULL CHECK (full_quantity > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by INTEGER REFERENCES users(id),
  updated_at TIMESTAMPTZ,
  idempotency_key TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_orders_idempotency
  ON pending_orders(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pending_orders_status
  ON pending_orders(status, target_date);

CREATE OR REPLACE FUNCTION generate_pending_order_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.order_code IS NULL OR NEW.order_code = '' THEN
    NEW.order_code := 'ORD-' || LPAD(NEW.id::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_pending_order_code ON pending_orders;
CREATE TRIGGER trg_set_pending_order_code
BEFORE INSERT ON pending_orders
FOR EACH ROW
EXECUTE FUNCTION generate_pending_order_code();

CREATE TABLE IF NOT EXISTS incoming_stock (
  id SERIAL PRIMARY KEY,
  incoming_code TEXT NOT NULL DEFAULT '',
  expected_date DATE NOT NULL,
  full_quantity INTEGER NOT NULL CHECK (full_quantity > 0),
  status TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected', 'confirmed', 'received', 'cancelled')),
  movement_type TEXT NOT NULL DEFAULT 'plant_full_receipt' CHECK (movement_type IN ('plant_full_receipt', 'plant_refill_return')),
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_by INTEGER REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  received_ledger_entry_id INTEGER REFERENCES stock_ledger_entries(id),
  received_by INTEGER REFERENCES users(id),
  received_at TIMESTAMPTZ,
  idempotency_key TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_incoming_stock_idempotency
  ON incoming_stock(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_incoming_stock_status
  ON incoming_stock(status, expected_date);

CREATE OR REPLACE FUNCTION generate_incoming_stock_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.incoming_code IS NULL OR NEW.incoming_code = '' THEN
    NEW.incoming_code := 'INC-' || LPAD(NEW.id::TEXT, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_incoming_stock_code ON incoming_stock;
CREATE TRIGGER trg_set_incoming_stock_code
BEFORE INSERT ON incoming_stock
FOR EACH ROW
EXECUTE FUNCTION generate_incoming_stock_code();

CREATE TABLE IF NOT EXISTS planning_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  safety_buffer_full INTEGER NOT NULL DEFAULT 0 CHECK (safety_buffer_full >= 0),
  updated_by INTEGER REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO planning_settings (id, safety_buffer_full)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;
