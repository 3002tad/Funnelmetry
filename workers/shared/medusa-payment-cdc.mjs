export const paymentCdcPrefix = 'cdc_medusa_payment_authorized_v1'
export const paymentCdcColumns = Object.freeze({
  order: ['id', 'created_at', 'deleted_at', 'is_draft_order'],
  order_payment_collection: ['id', 'order_id', 'payment_collection_id', 'created_at', 'deleted_at'],
  payment: ['id', 'payment_session_id', 'payment_collection_id', 'created_at', 'provider_id', 'deleted_at'],
  payment_session: ['id', 'payment_collection_id', 'provider_id', 'authorized_at', 'deleted_at'],
})
export const paymentCdcTopics = Object.keys(paymentCdcColumns).map(name => `${paymentCdcPrefix}.public.${name}`)

export function decodePaymentChange(topic, partition, key, value) {
  if (!paymentCdcTopics.includes(topic) || partition !== 0) throw Error('invalid_payment_cdc_key')
  const keyFields = topic.endsWith('.order_payment_collection') ? ['order_id','payment_collection_id'] : ['id']
  if (!key || Object.keys(key).length !== keyFields.length ||
      keyFields.some(field => typeof key[field] !== 'string' || !key[field])) throw Error('invalid_payment_cdc_key')
  if (value === null) return null
  const table = value?.source?.table
  if (value?.source?.name !== paymentCdcPrefix || value.source.db !== 'medusa' ||
      topic !== `${paymentCdcPrefix}.${value.source.schema}.${table}` ||
      !['r', 'c', 'u', 'd'].includes(value.op)) throw Error('invalid_payment_cdc_source')
  const row = value.op === 'd' ? value.before : value.after
  if (keyFields.some(field => row?.[field] !== key[field])) throw Error('invalid_payment_cdc_row')
  const id = keyFields.length === 1 ? key.id : JSON.stringify(keyFields.map(field => key[field]))
  if (value.op === 'd') return {table, id, row:null}
  const columns = paymentCdcColumns[table]
  if (Object.keys(row).length !== columns.length || columns.some(col => !Object.hasOwn(row, col)) ||
      columns.some(col => col.endsWith('_at') && row[col] !== null &&
        (typeof row[col] !== 'string' || !Number.isFinite(Date.parse(row[col])))) ||
      (table === 'order' && typeof row.is_draft_order !== 'boolean')) throw Error('invalid_payment_cdc_payload')
  return {table, id, row}
}
