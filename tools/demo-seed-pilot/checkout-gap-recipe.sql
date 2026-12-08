-- Read-only exploratory recipe, not a published conversion/abandonment metric.
-- psql variables: dataset_id, cohort_start, cohort_end, observed_through,
-- observation_hours. All timestamps have an explicit timezone.
-- Any recorded order counts as the outcome, including reference OFF records;
-- use a separately defined state filter if the question asks for current ON.
WITH params AS (
  SELECT :'dataset_id'::text AS dataset_id,
         :'cohort_start'::timestamptz AS cohort_start,
         :'cohort_end'::timestamptz AS cohort_end,
         :'observed_through'::timestamptz AS observed_through,
         :'observation_hours'::numeric * INTERVAL '1 hour' AS observation_window
), starts AS (
  SELECT be.dataset_id, be.session_id, MIN(be.occurred_at) AS checkout_at
  FROM funnelmetry_demo.browser_events be CROSS JOIN params p
  WHERE be.dataset_id = p.dataset_id AND be.event_type = 'checkout.started'
    AND be.occurred_at >= p.cohort_start AND be.occurred_at < p.cohort_end
  GROUP BY be.dataset_id, be.session_id
), linked AS (
  SELECT cs.*, se.utm_source,
    p.observed_through >= cs.checkout_at + p.observation_window AS mature,
    EXISTS (
      SELECT 1 FROM funnelmetry_demo.cart_links cl
      WHERE cl.dataset_id = cs.dataset_id AND cl.session_id = cs.session_id
        AND cl.occurred_at <= LEAST(cs.checkout_at + p.observation_window, p.observed_through)
    ) AS has_cart_link,
    EXISTS (
      SELECT 1 FROM funnelmetry_demo.cart_links cl
      JOIN funnelmetry_demo.orders o ON o.dataset_id = cl.dataset_id AND o.cart_id = cl.cart_id
      WHERE cl.dataset_id = cs.dataset_id AND cl.session_id = cs.session_id
        AND cl.occurred_at <= LEAST(cs.checkout_at + p.observation_window, p.observed_through)
        AND o.created_at >= cs.checkout_at
        AND o.created_at < cs.checkout_at + p.observation_window
        AND o.created_at <= p.observed_through
    ) AS has_order
  FROM starts cs CROSS JOIN params p
  LEFT JOIN funnelmetry_demo.sessions se ON se.dataset_id = cs.dataset_id AND se.session_id = cs.session_id
), grouped AS (
  SELECT utm_source, COUNT(*) AS checkout_sessions,
    COUNT(*) FILTER (WHERE NOT mature) AS awaiting_horizon_sessions,
    COUNT(*) FILTER (WHERE mature AND NOT has_cart_link) AS missing_cart_link_sessions,
    COUNT(*) FILTER (WHERE mature AND has_cart_link AND NOT has_order) AS linked_no_order_sessions,
    COUNT(*) FILTER (WHERE mature AND has_order) AS with_order_sessions,
    COUNT(*) FILTER (WHERE mature AND has_cart_link) AS rate_denominator_sessions,
    100.0 * COUNT(*) FILTER (WHERE mature AND has_cart_link AND NOT has_order)
      / NULLIF(COUNT(*) FILTER (WHERE mature AND has_cart_link), 0) AS linked_no_order_rate
  FROM linked GROUP BY utm_source
)
SELECT utm_source, checkout_sessions, awaiting_horizon_sessions,
  missing_cart_link_sessions, linked_no_order_sessions, with_order_sessions,
  rate_denominator_sessions, ROUND(linked_no_order_rate, 2) AS linked_no_order_pct,
  CASE WHEN linked_no_order_rate IS NOT NULL THEN
    DENSE_RANK() OVER (ORDER BY linked_no_order_rate DESC NULLS LAST) END AS rank_by_rate,
  DENSE_RANK() OVER (ORDER BY linked_no_order_sessions DESC) AS rank_by_no_order_count,
  DENSE_RANK() OVER (ORDER BY checkout_sessions DESC) AS rank_by_checkout_count
FROM grouped
ORDER BY rank_by_rate NULLS LAST, rank_by_no_order_count;
