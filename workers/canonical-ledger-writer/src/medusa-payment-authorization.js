import { createHash } from 'node:crypto'
import { CANONICAL_EVENT_SPEC_VERSION, validateCanonicalEvent } from '@funnelmetry/canonical-contract'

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

export const authorizedOrders = `${authorizedOrderRows} AND o.id > $1 GROUP BY o.id ORDER BY o.id LIMIT 250`

export function authorizationEvent({order_id, occurred_at}, now) {
  const source = 'medusa-reference'
  const id = 'payment:authorized:' + order_id
  const time = new Date(occurred_at).toISOString()
  const evidence = JSON.stringify({order_id, occurred_at:time, provider:'pp_system_default'})
  const hash = text => createHash('sha256').update(text).digest('hex')
  return validateCanonicalEvent({
    canonical_event_id:'can_' + hash(JSON.stringify([source,id])), source_event_id:id, source_id:source,
    event_type:'payment.authorized', event_class:'BUSINESS_FACT',
    canonical_schema_version:CANONICAL_EVENT_SPEC_VERSION, mapping_version:'medusa-order-authorization-v1',
    occurred_at:time, ingested_at:now, normalized_at:now,
    aggregate:{type:'order',id:order_id}, relations:{order_id}, data:{order_id},
    quality:{time_basis:'source_occurred',authoritative_event_time:true},
    source_reference:{raw_record_id:id,content_hash:hash(evidence),byte_size:Buffer.byteLength(evidence)}
  })
}
