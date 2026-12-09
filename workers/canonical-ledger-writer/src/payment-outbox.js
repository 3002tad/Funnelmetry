export async function publishPaymentOutbox(pool, producer, topic) {
  const client = await pool.connect()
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
