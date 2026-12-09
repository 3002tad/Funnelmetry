import assert from 'node:assert/strict'
import test from 'node:test'
import { decodePaymentChange, paymentCdcPrefix } from '../../shared/medusa-payment-cdc.mjs'
import { authorizationEvent } from '../src/medusa-payment-authorization.js'

const source = {name:paymentCdcPrefix,db:'medusa',schema:'public',table:'payment_session'}
const at = '2026-12-10T03:00:00.000Z'
const after = {id:'payses_1',payment_collection_id:'paycol_1',provider_id:'pp_system_default',authorized_at:at,deleted_at:null}
const topic = `${paymentCdcPrefix}.public.payment_session`
const key = {id:after.id}

test('payment CDC only accepts the bounded projection and handles removal', () => {
  assert.deepEqual(decodePaymentChange(topic,0,key,{op:'r',source,after}), {table:'payment_session',id:key.id,row:after})
  assert.deepEqual(decodePaymentChange(topic,0,key,{op:'d',source,before:{id:key.id}}), {table:'payment_session',id:key.id,row:null})
  assert.throws(()=>decodePaymentChange(topic,0,key,{op:'c',source,after:{...after,data:{private:true}}}), /invalid_payment_cdc_payload/)
  assert.throws(()=>decodePaymentChange(topic,1,key,{op:'c',source,after}), /invalid_payment_cdc_key/)
})

test('CDC authorization preserves the order-derived identity and records CDC evidence', () => {
  const input = {order_id:'order_1',occurred_at:at}
  const legacy = authorizationEvent(input,at)
  const cdc = {topic_prefix:paymentCdcPrefix,partition:0,offsets:{payment:'3'}}
  const next = authorizationEvent(input,at,cdc)
  assert.equal(next.canonical_event_id,legacy.canonical_event_id)
  assert.equal(next.source_event_id,legacy.source_event_id)
  assert.equal(next.event_type,'payment.authorized')
  assert.equal(next.mapping_version,'medusa-payment-authorization-cdc-v1')
  assert.deepEqual(next.quality.cdc_evidence,cdc)
})

test('order-payment links use the composite primary key, including deletes', () => {
  const table = 'order_payment_collection'
  const t = `${paymentCdcPrefix}.public.${table}`
  const key = {order_id:'order_1',payment_collection_id:'paycol_1'}
  const envelope = {source:{...source,table}}
  const row = {...key,id:'link_1',created_at:at,deleted_at:null}
  const id = '["order_1","paycol_1"]'
  assert.deepEqual(decodePaymentChange(t,0,key,{...envelope,op:'r',after:row}),{table,id,row})
  assert.deepEqual(decodePaymentChange(t,0,key,{...envelope,op:'d',before:key}),{table,id,row:null})
})
