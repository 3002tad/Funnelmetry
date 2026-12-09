const columns = [
  'dataset', 'origin', 'source_id', 'event_id', 'occurred_at_utc', 'event_type',
  'event_class', 'journey_id', 'session_id', 'product_id', 'variant_id',
  'cart_id', 'order_id', 'quantity', 'search_keyword',
]
const vietnamTime = value => {
  const time = new Date(value).getTime()
  return new Date(time + 7 * 3600000).toISOString().replace(/Z$/, '+07:00')
}

const csvLine = values => values.map(value => {
  let text = value instanceof Date ? value.toISOString() : String(value ?? '')
  if (/^[\t\r\n]|^\s*[=+\-@]/u.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}).join(',') + '\r\n'

const fields = `
  left(e.data->>'product_id', 200) AS product_id,
  left(e.data->>'variant_id', 200) AS variant_id,
  left(e.data->>'cart_id', 200) AS cart_id,
  left(e.data->>'order_id', 200) AS order_id,
  CASE WHEN jsonb_typeof(e.data->'quantity')='number' THEN e.data->>'quantity' END AS quantity,
  CASE WHEN e.event_type='behavior.search_query_submitted'
    THEN left(e.data->>'query_normalized', 200) END AS search_keyword`

export function declareEventExport(scope, sql) {
  const demo = scope.dataset !== 'observed'
  const relation = demo ? 'funnelmetry_demo.browser_events' : 'canonical_events'
  const identifier = demo ? 'dataset_id' : 'source_id'
  const id = demo ? 'event_id' : 'canonical_event_id'
  const context = demo
    ? 'NULL AS event_class, NULL AS journey_id, e.session_id'
    : "e.event_class, j.journey_id, e.identity->>'session_id' AS session_id"
  const journey = demo ? '' : 'LEFT JOIN journey_events j USING (canonical_event_id)'

  return sql(`DECLARE analytics_event_export NO SCROLL CURSOR FOR
    SELECT e.${id} AS event_id, e.occurred_at AS occurred_at_utc, e.event_type, ${context}, ${fields}
      FROM ${relation} e ${journey}
     WHERE e.${identifier}=$1 AND e.occurred_at >= $2::timestamptz AND e.occurred_at < $3::timestamptz
     ORDER BY e.occurred_at, e.${id}`, [demo ? scope.dataset : scope.sourceId, scope.from, scope.to])
}

export const fetchEventExportBatch = sql => sql('FETCH FORWARD 1000 FROM analytics_event_export')

export async function* eventExportCsv(scope, firstBatch, sql) {
  const origin = scope.dataset === 'observed' ? 'OBSERVED_SOURCE' : 'SYNTHETIC_BACKFILL'
  yield '\uFEFF' + csvLine([...columns, 'occurred_at_vietnam'])
  let batch = firstBatch
  while (batch.length) {
    yield batch.map(row => csvLine([scope.dataset, origin, scope.sourceId,
      ...columns.slice(3).map(column => row[column]), vietnamTime(row.occurred_at_utc)])).join('')
    if (batch.length < 1000) return
    batch = await fetchEventExportBatch(sql)
  }
}
