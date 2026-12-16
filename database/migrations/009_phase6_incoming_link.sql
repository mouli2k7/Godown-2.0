-- Phase 6 Fix: Track actual received quantity on incoming_stock when linked to a ledger receipt

ALTER TABLE incoming_stock
  ADD COLUMN IF NOT EXISTS received_quantity INTEGER CHECK (received_quantity IS NULL OR received_quantity > 0);

UPDATE incoming_stock
   SET received_quantity = full_quantity
 WHERE status = 'received'
   AND received_quantity IS NULL;
