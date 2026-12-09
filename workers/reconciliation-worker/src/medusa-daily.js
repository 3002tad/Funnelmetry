import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import { postgresConfig } from '../../shared/postgres-config.mjs'
import { createReconciliationRepository } from './repository.js'
import { authorizationMappings, authorizationTime, authorizedOrderRows } from '../../shared/medusa-authorized-orders.mjs'

const sourceId = 'medusa-reference'
const entityType = 'MEDUSA_AUTHORIZED_ORDER'
const timeZone = 'Asia/Ho_Chi_Minh'
const dayMs = 86400000
const offsetMs = 7 * 3600000
const settleMs = 4 * 3600000
const iso = value => new Date(value).toISOString()

// Same eligibility and timestamp as the publisher, with a date filter after grouping.
const sourceOrders = `${authorizedOrderRows} GROUP BY o.id
  HAVING ${authorizationTime} >= $1::timestamptz AND ${authorizationTime} < $2::timestamptz
  ORDER BY o.id`

function latestWindow(now) {
  const end = Math.floor((now + offsetMs - settleMs) / dayMs) * dayMs - offsetMs
  return {
    day: iso(end - dayMs + offsetMs).slice(0, 10),
    start: iso(end - dayMs),
    end: iso(end),
    nextRun: end + dayMs + settleMs,
  }
}

const toRecords = rows => rows.map(row => ({
  entity_id: row.order_id,
  current_status: 'AUTHORIZED',
  updated_at: row.occurred_at.toISOString(),
}))

async function reconcile({ source, target, repository, window }) {
  const connection = await target.connect()
  const snapshotId = `medusa-authorized-orders-${window.day}`
  const comparisonId = `${snapshotId}:comparison`
  try {
    const lock = 'daily-reconciliation:' + snapshotId
    await connection.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lock])
    const { rowCount } = await connection.query(
      'SELECT 1 FROM reconciliation_comparisons WHERE comparison_id=$1', [comparisonId])
    if (rowCount) return
    const existing = await connection.query(
      'SELECT as_of FROM reconciliation_snapshots WHERE source_id=$1 AND snapshot_id=$2', [sourceId, snapshotId])
    const coverage = {start_at:window.start, end_at:window.end, timezone:timeZone,
      scope:{event_type:'payment.authorized', provider:'pp_system_default'}}
    if (!existing.rowCount) {
      const {rows} = await source.query(sourceOrders, [window.start, window.end])
      const records = toRecords(rows)
      const asOf = iso(Date.now())
      await repository.recordSnapshot({
        reconciliation_schema_version:'reconciliation-manifest.v1', snapshot_id:snapshotId,
        source_id:sourceId, entity_type:entityType, mode:'RECORD_LEVEL', as_of:asOf, coverage,
        complete:true, closed:true, closed_at:asOf,
        watermark:{at:window.end, grace_period_seconds:settleMs/1000},
        source_schema_version:'medusa-order-authorization-v1', semantic_version:'daily-authorized-order-v1',
        records, control_totals:{record_count:records.length, amounts:[]},
      })
    }
    const {rows} = await target.query(`
      SELECT data->>'order_id' AS order_id, min(occurred_at) AS occurred_at
      FROM canonical_events
      WHERE source_id=$1 AND event_type='payment.authorized'
        AND mapping_version=ANY($4::text[])
        AND occurred_at >= $2 AND occurred_at < $3
        AND nullif(data->>'order_id', '') IS NOT NULL
      GROUP BY 1 ORDER BY 1`, [sourceId, window.start, window.end, authorizationMappings])
    const records = toRecords(rows)
    const asOf = iso(Date.now())
    const result = await repository.recordComparison({
      comparison_id:comparisonId, source_id:sourceId, snapshot_id:snapshotId, observed_at:asOf,
      analytics_projection:{source_id:sourceId, entity_type:entityType, as_of:asOf, coverage,
        records, control_totals:{record_count:records.length, amounts:[]}},
    })
    console.log(JSON.stringify({day:window.day, state:result.window_state, missing:result.missing_count, unexpected:result.phantom_count}))
  } finally {
    // Closing this connection also releases its session advisory lock.
    connection.release(true)
  }
}

const source = new pg.Pool({
  ...postgresConfig({DATABASE_URL_FILE:process.env.MEDUSA_READ_URL_FILE}),
  max:1, connectionTimeoutMillis:5000, statement_timeout:15000, options:'-c default_transaction_read_only=on',
})
const target = new pg.Pool({...postgresConfig(), max:2, connectionTimeoutMillis:5000, statement_timeout:15000})
const repository = createReconciliationRepository({pool:target})
const abort = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => abort.abort())
try {
  while (!abort.signal.aborted) {
    const window = latestWindow(Date.now())
    let next = window.nextRun
    try {
      await reconcile({source, target, repository, window})
    } catch (error) {
      console.error('Daily reconciliation failed', {day:window.day, code:error.code ?? 'RECONCILIATION_FAILED'})
      next = Math.min(next, Date.now() + 600000)
    }
    await delay(Math.max(0, next - Date.now()), undefined, {signal:abort.signal}).catch(error => {
      if (error.name !== 'AbortError') throw error
    })
  }
} finally {
  await Promise.allSettled([source.end(),target.end()])
}
