-- Read-only oracle for descriptive session counts in the synthetic demo.
-- Check historical and gap readiness separately. ON denotes current reference state.
WITH search_events AS (
  SELECT dataset_id, session_id, occurred_at
  FROM funnelmetry_demo.browser_events
  WHERE event_type = 'behavior.search_query_submitted'
),
cart_bindings AS (
  SELECT dataset_id, cart_id, MIN(session_id) AS session_id
  FROM funnelmetry_demo.cart_links
  WHERE session_id IS NOT NULL
  GROUP BY dataset_id, cart_id
  HAVING COUNT(DISTINCT session_id) = 1
),
ordered_adds AS (
  SELECT DISTINCT binding.dataset_id, binding.session_id, binding.cart_id, change.change_at
  FROM cart_bindings AS binding
  JOIN funnelmetry_demo.cart_changes AS change
    ON change.dataset_id = binding.dataset_id AND change.cart_id = binding.cart_id
  WHERE change.change_type = 'ADD'
    AND change.before_quantity = 0
    AND change.after_quantity > 0
    AND EXISTS (
      SELECT 1
      FROM search_events AS search
      WHERE search.dataset_id = binding.dataset_id
        AND search.session_id = binding.session_id
        AND search.occurred_at < change.change_at
    )
),
ordered_on_orders AS (
  SELECT DISTINCT addition.dataset_id, addition.session_id
  FROM ordered_adds AS addition
  JOIN funnelmetry_demo.orders AS orders
    ON orders.dataset_id = addition.dataset_id AND orders.cart_id = addition.cart_id
    AND addition.change_at < orders.created_at
  WHERE orders.reference_state = 'ON'
)
SELECT
  (SELECT COUNT(*) FROM (SELECT DISTINCT dataset_id, session_id FROM search_events) AS sessions)
    AS search_sessions,
  (SELECT COUNT(*) FROM (SELECT DISTINCT dataset_id, session_id FROM ordered_adds) AS sessions)
    AS search_then_add_sessions,
  (SELECT COUNT(*) FROM ordered_on_orders) AS search_then_add_then_on_sessions;
