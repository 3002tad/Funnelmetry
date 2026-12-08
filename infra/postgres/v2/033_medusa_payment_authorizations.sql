CREATE TABLE IF NOT EXISTS medusa_payment_authorization_outbox (
  order_id text PRIMARY KEY,
  canonical_event jsonb NOT NULL,
  delivered_at timestamptz
);
