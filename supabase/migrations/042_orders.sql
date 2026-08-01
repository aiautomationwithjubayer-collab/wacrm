-- ============================================================
-- 042_orders.sql — orders for the e-commerce AI agent
--
-- Deliberately separate from `deals` (migration 002): deals track
-- sales-pipeline stage, orders track fulfillment (delivery address,
-- courier tracking, stock decrement). An order does not require a deal
-- and vice versa.
--
-- `fields` (jsonb) holds the free-form dashboard-editable order form —
-- keys match `ai_configs.order_fields` (migration 040), default
-- ["Name","Phone","Address","Product","Quantity"] — so a business can
-- rename/add fields without a schema migration. `delivery_address`/
-- `phone` are pulled out as first-class columns too since courier
-- booking (migration 043) needs them directly.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS orders (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id               uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id          uuid REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id               uuid REFERENCES contacts(id) ON DELETE SET NULL,
  -- Set only on the single-product 1-click path; multi-product orders
  -- live entirely in order_items instead.
  product_id               uuid REFERENCES products(id) ON DELETE SET NULL,
  fields                   jsonb NOT NULL DEFAULT '{}'::jsonb,
  quantity                 integer NOT NULL DEFAULT 1,
  unit_price               numeric(10,2),
  status                   text NOT NULL DEFAULT 'awaiting_info'
                             CHECK (status IN ('awaiting_info', 'confirmed', 'cancelled')),
  confirmed_at             timestamptz,
  delivery_address         text,
  phone                    text,
  courier_consignment_id   text,
  courier_tracking_code    text,
  courier_status           text,
  delivery_fee             numeric(10,2),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_account_id_idx ON orders (account_id);
CREATE INDEX IF NOT EXISTS orders_contact_id_idx ON orders (account_id, contact_id);
CREATE INDEX IF NOT EXISTS orders_conversation_id_idx ON orders (conversation_id);
CREATE INDEX IF NOT EXISTS orders_courier_status_idx ON orders (courier_status);

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orders_select ON orders;
CREATE POLICY orders_select ON orders FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS orders_insert ON orders;
CREATE POLICY orders_insert ON orders FOR INSERT
  WITH CHECK (is_account_member(account_id));

DROP POLICY IF EXISTS orders_update ON orders;
CREATE POLICY orders_update ON orders FOR UPDATE
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS orders_delete ON orders;
CREATE POLICY orders_delete ON orders FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_orders_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_updated_at ON orders;
CREATE TRIGGER orders_updated_at
  BEFORE UPDATE ON orders
  FOR EACH ROW
  EXECUTE FUNCTION public.update_orders_updated_at();

-- ============================================================
-- order_items — multi-product orders. product_id nullable (a line item
-- for a product that's since been deleted still keeps its title/price).
-- ============================================================
CREATE TABLE IF NOT EXISTS order_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  uuid REFERENCES products(id) ON DELETE SET NULL,
  title       text NOT NULL,
  quantity    integer NOT NULL DEFAULT 1,
  unit_price  numeric(10,2) NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON order_items (order_id);

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_items_select ON order_items;
CREATE POLICY order_items_select ON order_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_account_member(o.account_id)));

DROP POLICY IF EXISTS order_items_insert ON order_items;
CREATE POLICY order_items_insert ON order_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_account_member(o.account_id)));

DROP POLICY IF EXISTS order_items_update ON order_items;
CREATE POLICY order_items_update ON order_items FOR UPDATE
  USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_account_member(o.account_id)));

DROP POLICY IF EXISTS order_items_delete ON order_items;
CREATE POLICY order_items_delete ON order_items FOR DELETE
  USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_account_member(o.account_id, 'admin')));

-- ============================================================
-- complaint_logs — log_complaint tool calls.
-- ============================================================
CREATE TABLE IF NOT EXISTS complaint_logs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_id         uuid REFERENCES orders(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  complaint_type   text NOT NULL
                     CHECK (complaint_type IN ('wrong_product', 'damaged_product', 'missing_item', 'delivery_issue', 'other')),
  description      text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS complaint_logs_account_id_idx ON complaint_logs (account_id);

ALTER TABLE complaint_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS complaint_logs_select ON complaint_logs;
CREATE POLICY complaint_logs_select ON complaint_logs FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS complaint_logs_update ON complaint_logs;
CREATE POLICY complaint_logs_update ON complaint_logs FOR UPDATE
  USING (is_account_member(account_id));

-- Insert-only from the service-role tool executor — no dashboard write path
-- for creation, only status updates once a human resolves it.

-- ============================================================
-- payment_verification_logs — flag_payment_mention tool calls. The AI
-- NEVER confirms a payment itself; this is only a flag for a human.
-- ============================================================
CREATE TABLE IF NOT EXISTS payment_verification_logs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_id         uuid REFERENCES orders(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  amount_type      text NOT NULL CHECK (amount_type IN ('full', 'advance', 'half')),
  note             text,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_verification_logs_account_id_idx ON payment_verification_logs (account_id);

ALTER TABLE payment_verification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_verification_logs_select ON payment_verification_logs;
CREATE POLICY payment_verification_logs_select ON payment_verification_logs FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS payment_verification_logs_update ON payment_verification_logs;
CREATE POLICY payment_verification_logs_update ON payment_verification_logs FOR UPDATE
  USING (is_account_member(account_id, 'admin'));
