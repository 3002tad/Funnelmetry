import pg from 'pg'
import { Kafka } from 'kafkajs'
import { setTimeout as delay } from 'node:timers/promises'
import { postgresConfig } from '../../shared/postgres-config.mjs'
import { authorizationEvent, authorizedOrders } from './medusa-payment-authorization.js'

const source = new pg.Pool({...postgresConfig({DATABASE_URL_FILE:process.env.MEDUSA_READ_URL_FILE}), max:1,
  options:'-c default_transaction_read_only=on', statement_timeout:15000})
const target = new pg.Pool({...postgresConfig(), max:2})
const topic = process.env.KAFKA_TOPIC_CANONICAL
if (!topic) throw Error('Missing canonical topic')
const producer = new Kafka({clientId:'medusa-payment-authorizations',
  brokers:process.env.KAFKA_BOOTSTRAP_SERVERS.split(',')}).producer({allowAutoTopicCreation:false})

async function collect() {
  let cursor = ''
  for (;;) {
    const {rows} = await source.query(authorizedOrders,[cursor])
    if (!rows.length) return
    const now = new Date().toISOString()
    const events = rows.map(row => authorizationEvent(row, now))
    await target.query(`INSERT INTO medusa_payment_authorization_outbox(order_id,canonical_event)
      SELECT e->'data'->>'order_id', e FROM jsonb_array_elements($1::jsonb) AS e
      ON CONFLICT(order_id) DO NOTHING`,[JSON.stringify(events)])
    cursor = rows.at(-1).order_id
  }
}

async function publish() {
  const client = await target.connect()
  try {
    for (;;) {
      await client.query('BEGIN')
      const {rows} = await client.query(`SELECT order_id,canonical_event FROM medusa_payment_authorization_outbox
        WHERE delivered_at IS NULL ORDER BY order_id LIMIT 100 FOR UPDATE SKIP LOCKED`)
      if (rows.length) {
        await producer.send({topic,messages:rows.map(({canonical_event:e}) => ({
          key:JSON.stringify([e.source_id,e.source_event_id]),value:JSON.stringify(e)
        }))})
        await client.query('UPDATE medusa_payment_authorization_outbox SET delivered_at=now() WHERE order_id=ANY($1::text[])',
          [rows.map(r => r.order_id)])
      }
      await client.query('COMMIT')
      if (rows.length < 100) return
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}

try {
  await producer.connect()
  for (;;) {
    await publish()
    await collect()
    await publish()
    await delay(30000)
  }
} finally {
  await Promise.allSettled([producer.disconnect(),source.end(),target.end()])
}
