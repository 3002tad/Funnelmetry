import { createHash } from 'node:crypto'
import { CANONICAL_EVENT_SPEC_VERSION, validateCanonicalEvent } from '@funnelmetry/canonical-contract'

import { authorizationMappings, authorizedOrderRows } from '../../shared/medusa-authorized-orders.mjs'

export const authorizedOrders = `${authorizedOrderRows} AND o.id > $1 GROUP BY o.id ORDER BY o.id LIMIT 250`

export function authorizationEvent({order_id, occurred_at}, now, cdc) {
  const source = 'medusa-reference'
  const id = 'payment:authorized:' + order_id
  const time = new Date(occurred_at).toISOString()
  const evidence = JSON.stringify({order_id, occurred_at:time, provider:'pp_system_default', ...(cdc && {cdc})})
  const hash = text => createHash('sha256').update(text).digest('hex')
  return validateCanonicalEvent({
    canonical_event_id:'can_' + hash(JSON.stringify([source,id])), source_event_id:id, source_id:source,
    event_type:'payment.authorized', event_class:'BUSINESS_FACT',
    canonical_schema_version:CANONICAL_EVENT_SPEC_VERSION, mapping_version:authorizationMappings[cdc ? 1 : 0],
    occurred_at:time, ingested_at:now, normalized_at:now,
    aggregate:{type:'order',id:order_id}, relations:{order_id}, data:{order_id},
    quality:{time_basis:'source_occurred',authoritative_event_time:true, ...(cdc && {cdc_evidence:cdc})},
    source_reference:{raw_record_id:id,content_hash:hash(evidence),byte_size:Buffer.byteLength(evidence)}
  })
}
