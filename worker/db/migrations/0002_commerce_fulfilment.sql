-- Existing deployments used sandbox keys. Keep their rows in the sandbox.
ALTER TABLE donations ADD COLUMN livemode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE supporters ADD COLUMN livemode INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_donations_mode_currency
  ON donations (livemode, currency, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_supporters_mode_currency
  ON supporters (livemode, currency, subscription_status);

-- The immutable catalog details are recorded before opening Stripe Checkout.
-- The snapshot contains no customer information.
CREATE TABLE IF NOT EXISTS store_checkout_snapshots (
  id TEXT PRIMARY KEY,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_store_checkout_snapshots_created
  ON store_checkout_snapshots (created_at);

-- Older sandbox tokens keep their URL; new digital orders use a private object.
ALTER TABLE store_downloads ADD COLUMN object_key TEXT;

CREATE TABLE IF NOT EXISTS store_printful_orders (
  session_id TEXT PRIMARY KEY REFERENCES store_orders(session_id),
  external_id TEXT NOT NULL UNIQUE,
  items_json TEXT NOT NULL,
  printful_id INTEGER,
  status TEXT NOT NULL DEFAULT 'queued',
  tracking_json TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_store_printful_orders_due
  ON store_printful_orders (next_attempt_at);
