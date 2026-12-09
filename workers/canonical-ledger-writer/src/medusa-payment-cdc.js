import pg from 'pg'
import { Kafka, logLevel } from 'kafkajs'
import { setTimeout as delay } from 'node:timers/promises'
import { postgresConfig } from '../../shared/postgres-config.mjs'
import { decodePaymentChange, paymentCdcPrefix, paymentCdcTopics } from '../../shared/medusa-payment-cdc.mjs'
import { authorizationEvent } from './medusa-payment-authorization.js'
import { publishPaymentOutbox } from './payment-outbox.js'

const publish = process.env.PAYMENT_CDC_PUBLISH === 'true'
const canonicalTopic = process.env.KAFKA_TOPIC_CANONICAL
const brokers = process.env.KAFKA_BOOTSTRAP_SERVERS?.split(',').filter(Boolean)
if (!canonicalTopic || !brokers?.length) throw Error('invalid_payment_cdc_configuration')

const pool = new pg.Pool({...postgresConfig(),max:3,statement_timeout:15000,connectionTimeoutMillis:5000})
const kafka = new Kafka({brokers,clientId:'medusa-payment-cdc',logLevel:logLevel.ERROR})
const consumer = kafka.consumer({groupId:'medusa-payment-cdc-v1',readUncommitted:false})
const producer = publish ? kafka.producer({allowAutoTopicCreation:false,idempotent:true,maxInFlightRequests:1}) : undefined
const abort = new AbortController()
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => abort.abort())
let crash
const crashed = new Promise((_,reject) => {
  crash = consumer.on(consumer.events.CRASH, event => reject(event.payload.error))
})

async function stage({topic,partition,message}) {
  const read = value => value === null ? null : JSON.parse(value.toString('utf8'))
  const change = decodePaymentChange(topic,partition,read(message.key),read(message.value))
  if (change) await pool.query(
    `INSERT INTO medusa_payment_cdc_rows(table_name,row_id,kafka_offset,payload) VALUES($1,$2,$3,$4::jsonb)
      ON CONFLICT(table_name,row_id) DO UPDATE SET kafka_offset=EXCLUDED.kafka_offset,payload=EXCLUDED.payload
      WHERE EXCLUDED.kafka_offset > medusa_payment_cdc_rows.kafka_offset`,
    [change.table,change.id,message.offset,JSON.stringify(change.row)])
  await consumer.commitOffsets([{topic,partition,offset:String(BigInt(message.offset)+1n)}])
}

async function enqueue() {
  const {rows} = await pool.query(`
    SELECT c.order_id,c.occurred_at,c.offsets FROM medusa_payment_cdc_authorized_orders c
    WHERE NOT EXISTS (SELECT 1 FROM medusa_payment_authorization_outbox o WHERE o.order_id=c.order_id)
      AND NOT EXISTS (SELECT 1 FROM canonical_events e WHERE e.source_id='medusa-reference'
                      AND e.source_event_id='payment:authorized:' || c.order_id)
    ORDER BY c.order_id LIMIT 250`)
  if (!rows.length) return
  const now = new Date().toISOString()
  const events = rows.map(row => authorizationEvent(row, now, {
    topic_prefix:paymentCdcPrefix, partition:0, offsets:row.offsets,
  }))
  await pool.query(`INSERT INTO medusa_payment_authorization_outbox(order_id,canonical_event)
    SELECT e->'data'->>'order_id',e FROM jsonb_array_elements($1::jsonb) AS e ON CONFLICT(order_id) DO NOTHING`,
  [JSON.stringify(events)])
}

async function project() {
  while (!abort.signal.aborted) {
    if (producer) {
      await enqueue()
      await publishPaymentOutbox(pool,producer,canonicalTopic)
    }
    await delay(5000,undefined,{signal:abort.signal})
  }
}

try {
  if (producer) await producer.connect()
  await consumer.connect()
  await consumer.subscribe({topics:paymentCdcTopics,fromBeginning:true})
  await consumer.run({autoCommit:false,eachMessage:stage})
  console.log(JSON.stringify({service:'medusa-payment-cdc',publish}))
  await Promise.race([project(),crashed])
} catch (error) {
  if (error.name !== 'AbortError') {
    console.error('Payment CDC stopped',error.code ?? error.message)
    process.exitCode=1
  }
} finally {
  abort.abort()
  crash()
  await Promise.allSettled([consumer.disconnect(),producer?.disconnect()])
  await pool.end()
}
