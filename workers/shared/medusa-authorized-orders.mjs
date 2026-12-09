// A session authorization and a completed order link can arrive in either order.
// Group before paging so split payments and repeated attempts yield one event.
export const authorizationTime = 'min(greatest(s.authorized_at, p.created_at, link.created_at, o.created_at))'
export const authorizedOrderRows = `
  SELECT o.id AS order_id,
         ${authorizationTime} AS occurred_at
    FROM payment_session s
    JOIN payment p ON p.payment_session_id=s.id AND p.payment_collection_id=s.payment_collection_id
    JOIN order_payment_collection link ON link.payment_collection_id=p.payment_collection_id
    JOIN "order" o ON o.id=link.order_id
   WHERE s.authorized_at IS NOT NULL AND p.provider_id='pp_system_default'
     AND s.provider_id=p.provider_id AND NOT o.is_draft_order
     AND o.deleted_at IS NULL AND link.deleted_at IS NULL
     AND p.deleted_at IS NULL AND s.deleted_at IS NULL`
export const authorizationMappings = ['medusa-order-authorization-v1', 'medusa-payment-authorization-cdc-v1']

