import test from 'node:test';
import assert from 'node:assert/strict';
import { replicaIdentity } from './replica-identity.mjs';
import { transactionLockIds, lockTransactionKeys } from './transaction-locks.mjs';
import { partitionProducers } from './partition-producers.mjs';

test('replica identity preserves explicit mode and rejects ambiguous container hostnames', () => {
  const env = { TEST_INSTANCE_ID: 'worker' };
  assert.equal(replicaIdentity(env, 'TEST'), 'worker');
  env.TEST_INSTANCE_ID_MODE = 'container';
  assert.notEqual(replicaIdentity(env, 'TEST', 'a'.repeat(12)), replicaIdentity(env, 'TEST', 'b'.repeat(12)));
  assert.throws(() => replicaIdentity(env, 'TEST', 'custom-host'));
  env.TEST_INSTANCE_ID_MODE = 'invalid';
  assert.throws(() => replicaIdentity(env, 'TEST'));
});

test('all six added workers load independent container identities without changing group/topic bindings', async () => {
  const contracts = { 'canonical-ledger-writer': 'CANONICAL_LEDGER', 'ingress-telemetry-writer': 'INGRESS_TELEMETRY',
    'traffic-source-writer': 'TRAFFIC_SOURCE', 'journey-processor': 'JOURNEY_PROCESSOR',
    'funnel-processor': 'FUNNEL_PROCESSOR', 'kpi-projector': 'KPI_PROJECTOR' };
  for (const [worker, prefix] of Object.entries(contracts)) {
    const { loadConfig } = await import(`../${worker}/src/config.js`);
    const env = { KAFKA_BOOTSTRAP_SERVERS: 'test:9092', POSTGRES_HOST: 'test', POSTGRES_DB: 'test',
      POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'fixture', [`${prefix}_INSTANCE_ID`]: 'replica', [`${prefix}_INSTANCE_ID_MODE`]: 'container' };
    for (const topic of ['RAW', 'CANONICAL', 'CANONICAL_PERSISTED', 'JOURNEY_RESOLVED', 'FUNNEL_UPDATED',
      'KPI_UPDATED', 'INGRESS_RECEIPTS', 'CANONICALIZATION_OUTCOMES']) env[`KAFKA_TOPIC_${topic}`] = `test.${topic}`;
    const a = loadConfig(env, 'a'.repeat(12)).kafka, b = loadConfig(env, 'b'.repeat(12)).kafka;
    assert.notEqual(a.instanceId, b.instanceId);
    assert.deepEqual({ ...a, instanceId: null }, { ...b, instanceId: null });
  }
});

test('overlapping locks use a stable signed-bigint order independent of arrival order', async () => {
  const keys = [['journey', 'one'], ['journey', 'two'], ['journey', 'one']];
  assert.deepEqual(transactionLockIds(keys), transactionLockIds([...keys].reverse()));
  const calls = [];
  await lockTransactionKeys({ query: async (sql, args) => calls.push([sql, args]) }, keys);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(([sql]) => sql.includes('pg_advisory_xact_lock')));
});

test('partition producer IDs survive handoff, differ between partitions/groups and discard fenced owners', async () => {
  const created = [], disconnected = [];
  const client = { producer: config => {
    const p = { config, connect: async () => {}, disconnect: async () => disconnected.push(p),
      transaction: async () => ({ send: async () => {}, sendOffsets: async () => {}, commit: async () => {}, abort: async () => {} }) };
    created.push(p); return p;
  } };
  const make = consumerGroupId => partitionProducers(client, { consumerGroupId, transactionTimeoutMs: 30000 });
  const a = make('group-one'), b = make('group-one'), c = make('group-two');
  await a.transaction({ topic: 'input', partition: 0 });
  await b.transaction({ topic: 'input', partition: 0 });
  await c.transaction({ topic: 'input', partition: 0 });
  await a.transaction({ topic: 'input', partition: 1 });
  assert.equal(created[0].config.transactionalId, created[1].config.transactionalId);
  assert.notEqual(created[0].config.transactionalId, created[2].config.transactionalId);
  assert.notEqual(created[0].config.transactionalId, created[3].config.transactionalId);
  await a.retainAssigned({ input: [1] });
  assert.ok(disconnected.includes(created[0]));
  const t = await a.transaction({ topic: 'input', partition: 0 });
  assert.equal(created.at(-1).config.transactionalId, created[0].config.transactionalId);
  await t.abort(); assert.ok(disconnected.includes(created.at(-1)));
  const original = new Error('business failure');
  assert.equal(a.recover(original), original);
  assert.equal(a.recover({ cause: { type: 'INVALID_PRODUCER_EPOCH', code: 47 } }).retriable, true);
  assert.equal(a.recover({ cause: { cause: { type: 'INVALID_PRODUCER_ID_MAPPING', code: 49 } } }).retriable, true);
  await Promise.all([a.disconnect(), b.disconnect(), c.disconnect()]);
});
