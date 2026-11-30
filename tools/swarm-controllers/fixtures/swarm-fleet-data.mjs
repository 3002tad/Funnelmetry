// Only for the disposable local Swarm fixture. No production configuration read.
import { createRequire } from 'node:module';
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createFunnelProfileRepository } from '../../../workers/funnel-processor/src/repository.js';
const require = createRequire(new URL('../../../workers/journey-processor/package.json', import.meta.url));
const { Kafka, logLevel } = require('kafkajs'), { Pool } = require('pg');
const [command, countArg, startArg = '0'] = process.argv.slice(2);
if (process.env.FLEET_FIXTURE_ACK !== 'LOCAL_SYNTHETIC_ONLY' ||
  !['setup', 'produce', 'verify'].includes(command)) throw Error('Local fixture acknowledgement required');
const pool = new Pool({ host: 'postgres', user: 'fleet_test', password: 'local-fixture-only', database: 'fleet_test' });
const kafka = new Kafka({ brokers: ['kafka:9092'], clientId: 'local-fleet-data', logLevel: logLevel.ERROR });
const names = ['raw', 'canonical', 'persisted', 'resolved', 'updated', 'kpi', 'receipts', 'outcomes', 'quarantine'];
const topic = name => `swarm.fleet.${name}.v1`;
try {
  if (command === 'setup') {
    const migrations = new URL('../../../infra/postgres/v2/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(f => /^\d+.*\.sql$/.test(f) && (Number(f.slice(0, 3)) <= 18 || f === '032_funnel_handoff_evidence.sql')).sort()) {
      await pool.query(await readFile(new URL(file, migrations), 'utf8'));
    }
    await pool.query(await readFile(new URL('../../../infra/postgres/traffic/001_raw_utm_source.sql', import.meta.url), 'utf8'));
    await createFunnelProfileRepository({ pool }).publish({ sourceId: 'medusa-reference', profile: {
      funnel_profile_id: 'fleet-swarm-test', profile_version: '1.0.0', display_name: 'Local Swarm acceptance', subject_scope: 'JOURNEY',
      entry_event_type: 'behavior.product_viewed', conversion_horizon_seconds: null, late_arrival_grace_seconds: null,
      ordered_steps: [{ step_id: 'view', event_type: 'behavior.product_viewed', event_class: 'BEHAVIOR_INTENT' },
        { step_id: 'cart', event_type: 'cart.item_added', event_class: 'BUSINESS_FACT' }], negative_events: [],
    }, publishedAt: '2026-11-01T00:00:00.000Z' });
    const admin = kafka.admin();
    try { await admin.connect(); await admin.createTopics({ waitForLeaders: true,
      topics: names.map(name => ({ topic: topic(name), numPartitions: 2, replicationFactor: 1 })) }); }
    finally { await admin.disconnect(); }
  } else {
    const count = Number(countArg), start = Number(startArg);
    if (!Number.isSafeInteger(count) || count < 2 || count > 10000 || count % 2 ||
      !Number.isSafeInteger(start) || start < 0 || start % 2) throw Error('Invalid fixture bounds');
    if (command === 'produce') {
      const producer = kafka.producer(), raw = [], receipts = [];
      try {
        await producer.connect();
        for (let index = start; index < start + count; index++) {
          const at = new Date(Date.UTC(2026, 10, 22, 0, 0, index)).toISOString();
          const event = { specversion: 'ingress-event.v1', source_id: 'medusa-reference', event_id: `browser:swarm-fleet:${index}`,
            source_event_type: 'behavior.product_viewed', source_schema_version: '1.0', producer: 'browser_sdk', occurred_at: at,
            session_id: `fleet-session:${Math.floor(index / 2)}`, anonymous_id: 'fleet-anon',
            source_payload: { product_id: 'prod_fixture', page_instance_id: `page:${index}` }, source_metadata: { synthetic: true } };
          const key = JSON.stringify([event.source_id, event.event_id]);
          const receipt = { status: 'accepted', source_id: event.source_id, event_id: event.event_id,
            ingestion_id: `fleet-ing-${index}`, ingestion_attempt_id: `fleet-attempt-${index}`, received_at: at };
          raw.push({ partition: index % 2, key, value: JSON.stringify({ ingestion_id: receipt.ingestion_id, received_at: at, raw_body: JSON.stringify(event) }) });
          receipts.push({ partition: index % 2, key, value: JSON.stringify(receipt) });
        }
        await producer.send({ topic: topic('receipts'), messages: receipts });
        await producer.send({ topic: topic('raw'), messages: raw });
      } finally { await producer.disconnect(); }
    } else {
      const tables = ['canonical_events', 'journey_events', 'journeys', 'funnel_instances', 'funnel_kpi_instance_facts',
        'ingress_accepted_receipts', 'canonicalization_outcomes', 'traffic_source_raw_events_v1'];
      const deadline = Date.now() + 120000;
      let counts;
      while (true) {
        counts = Object.fromEntries(await Promise.all(tables.map(async name => [name, Number((await pool.query(`SELECT count(*) FROM ${name}`)).rows[0].count)])));
        if (tables.every(name => counts[name] === (name === 'journeys' ? count / 2 : count))) break;
        if (Date.now() >= deadline) throw Error(`Fixture did not catch up: ${JSON.stringify(counts)}`);
        await delay(500);
      }
      console.log(JSON.stringify({ verified: true, counts }));
    }
  }
} finally { await pool.end(); }
