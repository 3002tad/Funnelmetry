CREATE TABLE IF NOT EXISTS medusa_payment_cdc_rows (
  table_name text NOT NULL,
  row_id text NOT NULL,
  kafka_offset bigint NOT NULL CHECK (kafka_offset >= 0),
  payload jsonb,
  PRIMARY KEY (table_name, row_id)
);

CREATE OR REPLACE VIEW medusa_payment_cdc_authorized_orders AS
SELECT DISTINCT ON (o.row_id) o.row_id AS order_id,
       greatest((ps.payload->>'authorized_at')::timestamptz,
                (p.payload->>'created_at')::timestamptz,
                (op.payload->>'created_at')::timestamptz,
                (o.payload->>'created_at')::timestamptz) AS occurred_at,
       jsonb_build_object('payment_session', ps.kafka_offset::text, 'payment', p.kafka_offset::text,
                          'order_payment_collection', op.kafka_offset::text, 'order', o.kafka_offset::text) AS offsets
FROM medusa_payment_cdc_rows ps
JOIN medusa_payment_cdc_rows p ON p.table_name='payment'
  AND p.payload->>'payment_session_id'=ps.row_id
  AND p.payload->>'payment_collection_id'=ps.payload->>'payment_collection_id'
JOIN medusa_payment_cdc_rows op ON op.table_name='order_payment_collection'
  AND op.payload->>'payment_collection_id'=p.payload->>'payment_collection_id'
JOIN medusa_payment_cdc_rows o ON o.table_name='order' AND o.row_id=op.payload->>'order_id'
WHERE ps.table_name='payment_session' AND ps.payload->>'authorized_at' IS NOT NULL
  AND p.payload->>'provider_id'='pp_system_default'
  AND ps.payload->>'provider_id'=p.payload->>'provider_id'
  AND (o.payload->>'is_draft_order')::boolean=false
  AND o.payload->>'deleted_at' IS NULL AND op.payload->>'deleted_at' IS NULL
  AND p.payload->>'deleted_at' IS NULL AND ps.payload->>'deleted_at' IS NULL
ORDER BY o.row_id, occurred_at, ps.row_id, p.row_id, op.row_id;
