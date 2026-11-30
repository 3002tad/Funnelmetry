import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createKafkaNormalizerRuntime } from '../../../workers/canonical-normalizer/src/kafka-runtime.js';
import { createKafkaLedgerRuntime } from '../../../workers/canonical-ledger-writer/src/kafka-runtime.js';
import { createKafkaIngressTelemetryRuntime } from '../../../workers/ingress-telemetry-writer/src/kafka-runtime.js';
import { createKafkaTrafficSourceRuntime } from '../../../workers/traffic-source-writer/src/kafka-runtime.js';
import { createKafkaJourneyRuntime } from '../../../workers/journey-processor/src/kafka-runtime.js';
import { createKafkaFunnelRuntime } from '../../../workers/funnel-processor/src/kafka-runtime.js';
import { createKafkaKpiRuntime } from '../../../workers/kpi-projector/src/kafka-runtime.js';
import { createCanonicalLedgerRepository } from '../../../workers/canonical-ledger-writer/src/repository.js';
import { createIngressTelemetryRepository } from '../../../workers/ingress-telemetry-writer/src/repository.js';
import { createTrafficSourceRepository } from '../../../workers/traffic-source-writer/src/repository.js';
import { createJourneyRepository } from '../../../workers/journey-processor/src/repository.js';
import { createFunnelRepository, createFunnelProfileRepository } from '../../../workers/funnel-processor/src/repository.js';
import { createKpiRepository } from '../../../workers/kpi-projector/src/repository.js';

const require = createRequire(new URL('../../../workers/journey-processor/package.json', import.meta.url));
const { Kafka, logLevel } = require('kafkajs');
const { Pool } = require('pg');
const configured = process.env.TEST_DATABASE_URL && process.env.TEST_KAFKA_BROKERS;
async function until(check, label) {
  const end = Date.now() + 120000;
  while (Date.now() < end) { if (await check()) return; await delay(250); }
  throw Error(`Timeout: ${label}`);
}

test('seven real Kafka/PostgreSQL workers: 1 -> 2 -> 1, duplicate replay and concurrent journey/funnel/KPI writes',
  { skip: !configured, timeout: 360000 }, async () => {
  const id = randomUUID().replaceAll('-', '');
  const schema = `fleet_${id}`;
  const adminDb = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await adminDb.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${schema}`, max: 24 });
  const brokers = process.env.TEST_KAFKA_BROKERS.split(',');
  const kafka = new Kafka({ brokers, clientId: `fleet-test-${id}`, logLevel: logLevel.ERROR });
  const admin = kafka.admin(), producer = kafka.producer();
  const observer = kafka.consumer({ groupId: `fleet-observer-${id}`, readUncommitted: false });
  let outputCount = 0;
  const fields = ['rawTopic', 'canonicalTopic', 'persistedTopic', 'resolvedTopic', 'updatedTopic',
    'kpiUpdatedTopic', 'receiptTopic', 'outcomeTopic', 'quarantineTopic'];
  const topics = Object.fromEntries(fields.map(f => [f, `fleet-${id}-${f}`]));
  topics.funnelUpdatedTopic = topics.updatedTopic;
  const specs = [
    ['normalizer', createKafkaNormalizerRuntime, null],
    ['ledger', createKafkaLedgerRuntime, createCanonicalLedgerRepository({ pool })],
    ['ingress', createKafkaIngressTelemetryRuntime, createIngressTelemetryRepository({ pool })],
    ['traffic', createKafkaTrafficSourceRuntime, createTrafficSourceRepository({ pool })],
    ['journey', createKafkaJourneyRuntime, createJourneyRepository({ pool })],
    ['funnel', createKafkaFunnelRuntime, createFunnelRepository({ pool })],
    ['kpi', createKafkaKpiRuntime, createKpiRepository({ pool })],
  ];
  const active = [[], []];
  const errors = [];
  const start = async replica => {
    for (const [name, factory, repository] of specs) {
      const runtime = factory({ brokers, clientId: `fleet-${name}`, consumerGroupId: `fleet-${id}-${name}`,
        instanceId: `replica-${replica}`, ...topics, repository, onError: e => errors.push({ name, error: e.name }) });
      active[replica].push(runtime); await runtime.start();
    }
  };
  const stop = async replica => { await Promise.all(active[replica].map(r => r.stop())); active[replica] = []; };
  const counts = async () => {
    const result = {};
    for (const table of ['canonical_events', 'journey_events', 'journeys', 'funnel_instances',
      'funnel_kpi_instance_facts', 'ingress_accepted_receipts', 'canonicalization_outcomes', 'traffic_source_raw_events_v1']) {
      result[table] = Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
    }
    return result;
  };
  const caughtUp = async count => {
    const c = await counts();
    return Object.entries(c).every(([table, n]) => n === (table === 'journeys' ? count / 2 : count));
  };
  const raw = [], receipts = [];
  try {
    const migrations = new URL('../../../infra/postgres/v2/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(f => /^\d+.*\.sql$/.test(f) && (Number(f.slice(0, 3)) <= 18 || f === '032_funnel_handoff_evidence.sql')).sort()) {
      await pool.query(await readFile(new URL(file, migrations), 'utf8'));
    }
    const trafficMigration = await readFile(new URL('../../../infra/postgres/traffic/001_raw_utm_source.sql', import.meta.url), 'utf8');
    // Production migration verifies public; scope those assertions to this disposable schema.
    await pool.query(trafficMigration.replaceAll("table_schema = 'public'", `table_schema = '${schema}'`));
    await createFunnelProfileRepository({ pool }).publish({ sourceId: 'medusa-reference', profile: {
      funnel_profile_id: 'fleet-test', profile_version: '1.0.0', display_name: 'Local replica acceptance',
      subject_scope: 'JOURNEY', entry_event_type: 'behavior.product_viewed',
      conversion_horizon_seconds: null, late_arrival_grace_seconds: null,
      ordered_steps: [
        { step_id: 'view', event_type: 'behavior.product_viewed', event_class: 'BEHAVIOR_INTENT' },
        { step_id: 'cart', event_type: 'cart.item_added', event_class: 'BUSINESS_FACT' },
      ], negative_events: [],
    } });
    await admin.connect();
    await admin.createTopics({ waitForLeaders: true, topics: [...new Set(Object.values(topics))]
      .map(topic => ({ topic, numPartitions: 2, replicationFactor: 1 })) });
    await producer.connect();
    await observer.connect();
    await observer.subscribe({ topic: topics.kpiUpdatedTopic, fromBeginning: true });
    await observer.run({ eachMessage: async () => { outputCount++; } });
    await start(0);
    for (let wave = 0; wave < 3; wave++) {
      for (let index = wave * 48; index < (wave + 1) * 48; index++) {
        const at = new Date(Date.UTC(2026, 10, 22, 0, 0, index)).toISOString();
        const event = { specversion: 'ingress-event.v1', source_id: 'medusa-reference',
          event_id: `browser:${id}:${index}`, source_event_type: 'behavior.product_viewed',
          source_schema_version: '1.0', producer: 'browser_sdk', occurred_at: at,
          session_id: `session:${id}:${Math.floor(index / 2)}`, anonymous_id: `anon:${id}`,
          source_payload: { product_id: 'prod_fixture', page_instance_id: `page:${index}` },
          source_metadata: { synthetic: true, utm_source: 'local-fixture' } };
        const key = JSON.stringify([event.source_id, event.event_id]);
        const receipt = { status: 'accepted', source_id: event.source_id, event_id: event.event_id,
          ingestion_id: `ing-${id}-${index}`, ingestion_attempt_id: `attempt-${id}-${index}`, received_at: at };
        // Deliberately put the same session on different partitions.
        raw.push({ partition: index % 2, key, value: JSON.stringify({ ingestion_id: receipt.ingestion_id,
          received_at: at, raw_body: JSON.stringify(event) }) });
        receipts.push({ partition: index % 2, key, value: JSON.stringify(receipt) });
      }
      await producer.send({ topic: topics.receiptTopic, messages: receipts.slice(wave * 48) });
      await producer.send({ topic: topics.rawTopic, messages: raw.slice(wave * 48) });
      if (wave === 1) await start(1); // rebalance while records are in flight
      if (wave === 2) await stop(1); // graceful drain while records are in flight
      const expected = (wave + 1) * 48;
      try { await until(() => caughtUp(expected), `wave ${wave} complete`); }
      catch (error) { console.error(JSON.stringify({ counts: await counts(), errors })); throw error; }
      await until(() => active.flat().every(runtime => runtime.isHealthy()), `wave ${wave} readiness recovered`);
    }
    const before = await counts();
    await producer.send({ topic: topics.rawTopic, messages: raw });
    await producer.send({ topic: topics.receiptTopic, messages: receipts });
    // Wait for a terminal read_committed observer to see all replay handoffs.
    await until(async () => {
      const groups = await admin.fetchOffsets({ groupId: `fleet-${id}-normalizer`, topics: [topics.rawTopic] });
      const ends = await admin.fetchTopicOffsets(topics.rawTopic);
      return ends.every(e => groups[0].partitions.find(p => p.partition === e.partition)?.offset === e.high);
    }, 'normalizer replay committed');
    await until(() => outputCount >= raw.length * 2, 'all replay KPI handoffs observed');
    assert.deepEqual(await counts(), before);
    const journeyCounts = await pool.query('SELECT event_count FROM journeys');
    assert.ok(journeyCounts.rows.every(r => Number(r.event_count) === 2));
    // Exercise duplicate first-write races directly, beyond Kafka assignment.
    const events = (await pool.query('SELECT canonical_document FROM canonical_events LIMIT 1')).rows;
    const event = events[0].canonical_document;
    const journey = await specs[4][2].resolve(event);
    await Promise.all(Array.from({ length: 12 }, () => specs[4][2].resolve(event)));
    await Promise.all(Array.from({ length: 12 }, () => specs[5][2].project({ journeyId: journey.journey_id, canonicalEvent: event })));
    const instanceIds = (await pool.query('SELECT funnel_instance_id FROM funnel_instances WHERE journey_id=$1', [journey.journey_id]))
      .rows.map(r => r.funnel_instance_id);
    // Recreate the first-application race using a valid canonical FK in this fixture schema.
    await pool.query('DELETE FROM kpi_projection_applications WHERE trigger_event_id=$1', [event.canonical_event_id]);
    const results = await Promise.all(Array.from({ length: 12 }, () => specs[6][2].project({
      triggerEventId: event.canonical_event_id, sourceId: event.source_id, journeyId: journey.journey_id, instanceIds,
    })));
    assert.equal(results.filter(r => r.status === 'duplicate').length, 11);
    assert.deepEqual(await counts(), before);
    console.log(JSON.stringify({ acceptance: 'seven-worker-local', events: raw.length, replicaSequence: [1, 2, 1], counts: before, runtimeErrors: errors }));
  } catch (error) {
    console.error('FLEET_ACCEPTANCE_FAILURE', error);
    throw error;
  } finally {
    await stop(1); await stop(0);
    await producer.disconnect().catch(() => {});
    await observer.disconnect().catch(() => {});
    await admin.disconnect().catch(() => {});
    await pool.end();
    await adminDb.query(`DROP SCHEMA ${schema} CASCADE`); await adminDb.end();
  }
});
