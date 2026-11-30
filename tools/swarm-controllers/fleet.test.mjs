import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { fleetConfigs, initializeFleet, fleetStatePath } from './fleet.mjs';
import { initialize, tick, validateConfig } from './controller.mjs';
import { createBrokerServer } from './broker.mjs';
import { brokerClient } from './broker-client.mjs';
import { kafkaSummary } from './docker.mjs';
import { identityProbe, inputTopics } from './workers.mjs';
import { planPartitions } from './partition-plan.mjs';

const fleet = JSON.parse(await readFile(new URL('./fleet.example.json', import.meta.url)));

test('parallel per-replica probes are serialized before the single-flight broker', async () => {
  let active = 0, peak = 0;
  const client = brokerClient(fleet.workers[0], 'http://swarm-scale-broker:32130/', 'fixture-token'.repeat(4), async () => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5)); active--;
    return { ok: true, json: async () => ({ value: { liveness: 'alive', readiness: true } }) };
  });
  await Promise.all([client.health({ id: 'a'.repeat(64) }), client.health({ id: 'b'.repeat(64) })]);
  assert.equal(peak, 1);
});

test('partition migration is plan-only and counts ingress topics together', () => {
  const inventory = Object.fromEntries(fleet.workers.flatMap(c => inputTopics(c).map(t => [t, 1])));
  inventory['funnelmetry.raw.v1'] = 2;
  const plan = planPartitions(fleet, inventory);
  assert.equal(plan.mode, 'PLAN_ONLY'); assert.equal(plan.changes.length, 4);
  assert.ok(plan.changes.every(c => c.previousPartitions === 1 && c.proposedPartitions === 2));
  assert.equal(plan.services.find(s => s.service === 'ingress-telemetry-writer').currentPartitionCeiling, 2);
  assert.throws(() => planPartitions(fleet, {}));
});
function reviewed(c) {
  c = structuredClone(c);
  c.evidence = { image: c.image, service: c.service, topics: inputTopics(c), groupId: c.groupId,
    replayTestRef: 'unit-fixture-only', drainTestRef: 'unit-fixture-only', concurrencyTestRef: 'unit-fixture-only' };
  Object.assign(c.autoscale, { upWindowMs: 10, downWindowMs: 30, cooldownMs: 40,
    maxSampleAgeMs: 100, maxGapMs: 200 });
  return c;
}
function topicProbe(topic, replicas, lag = '200') {
  return { topic, groupFingerprint: `stable-${replicas}`, memberCount: replicas, stable: true,
    ends: [{ partition: 0, high: lag, low: '0' }, { partition: 1, high: '0', low: '0' }],
    commits: [{ partition: 0, offset: '0' }, { partition: 1, offset: '0' }],
    assignments: replicas === 1 ? [[0, 1]] : [[0], [1]] };
}
function adapter(c) {
  let replicas = 1, version = 1, lag = '200';
  const service = () => ({ id: c.service, name: `${c.stack}_${c.service}`, version, replicas,
    reservation: { NanoCPUs: 1e8, MemoryBytes: 128 * 1024 ** 2 } });
  return {
    get replicas() { return replicas; }, setLag(value) { lag = value; },
    async discover() { return { service: service(), targets: Array.from({ length: replicas }, (_, i) =>
      ({ id: `${i}`.repeat(64), taskId: `${i}`.repeat(25), running: true, startedAt: 0 })) }; },
    async health() { return { liveness: 'alive', readiness: true }; },
    async memory() { return 20; },
    async identity(t) { return { instanceId: t.id, clientId: c.service, mode: 'container',
      groupId: c.groupId, topic: c.topic, topics: inputTopics(c) }; },
    async kafka() { const probes = inputTopics(c).map(t => topicProbe(t, replicas, lag));
      return probes.length === 1 ? probes[0] : { topics: probes }; },
    async capacity() { return { nodeCpu: 8e9, nodeMem: 16 * 1024 ** 3, usedCpu: 1e9, usedMem: 1e9,
      cpuPerReplica: 1e8, memPerReplica: 128 * 1024 ** 2, currentReplicas: replicas }; },
    async scale(n) { replicas = n; version++; },
    async inspectService() { return { ID: c.service, Version: { Index: version }, Spec: {
      Name: `${c.stack}_${c.service}`, Labels: { 'com.docker.stack.namespace': c.stack },
      Mode: { Replicated: { Replicas: replicas } }, TaskTemplate: { ContainerSpec: { Image: c.image } },
    } }; },
  };
}

for (const worker of fleet.workers) test(`${worker.service}: enabled recovery holds during dependency outage and preserves attempts`, async()=>{
  const c=reviewed(worker); c.recovery={...c.recovery,enabled:true,failureThreshold:2,startupGraceMs:0};
  c.evidence.recoveryTestRef='local-fixture-fault-test';
  const dir=await mkdtemp(join(tmpdir(),'recovery-worker-')),path=join(dir,'state.json');
  try {
    await initialize(c,path);const a=adapter(c);a.health=async()=>({liveness:'alive',readiness:false});
    a.dependencies=async()=>false;let updates=0;a.forceUpdate=async()=>{updates++;await a.scale(1)};
    await tick(c,path,a,{apply:true,clock:()=>100});await tick(c,path,a,{apply:true,clock:()=>200});assert.equal(updates,0);
    a.dependencies=async()=>true;
    await tick(c,path,a,{apply:true,clock:()=>300});assert.equal(updates,0);
    assert.equal((await tick(c,path,a,{apply:true,clock:()=>400})).selected,'RECOVERY');assert.equal(updates,1);
    await tick(c,path,a,{apply:true,clock:()=>500});await tick(c,path,a,{apply:true,clock:()=>600});assert.equal(updates,1);
    const state=JSON.parse(await readFile(path));assert.deepEqual(state.recovery.attempts,[400]);
    assert.equal(state.capabilities.recoveryApply,true);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('exact seven contracts, no stateful/foreign workers or incomplete topic scope', () => {
  assert.equal(fleetConfigs(fleet).length, 7);
  for (const c of fleet.workers) assert.ok(identityProbe(c.service).includes(`/workers/${c.service}/src/config.js`));
  assert.throws(() => identityProbe('../../evil'));
  const c = structuredClone(fleet.workers[2]); delete c.topics;
  assert.throws(() => validateConfig(c), /topics/);
  const duplicate = structuredClone(fleet); duplicate.workers[1] = duplicate.workers[0];
  assert.throws(() => fleetConfigs(duplicate));
  const budget = structuredClone(fleet); budget.workers[1].cpuHeadroomNano++;
  assert.throws(() => fleetConfigs(budget));
  const bad = reviewed(fleet.workers[1]); bad.evidence.service = 'canonical-normalizer';
  assert.throws(() => validateConfig(bad), /binding/);
});

test('ingress sums both topics, detects rebalance and unknown offsets; two single partitions can serve two members', () => {
  const topics = ['receipts.v1', 'outcomes.v1'];
  const probes = topics.map(t => topicProbe(t, 1, '7'));
  assert.equal(kafkaSummary({ topics: probes }, topics).lag, '14');
  for (const p of probes) { p.ends.pop(); p.commits.pop(); p.assignments = [[0]]; }
  assert.equal(kafkaSummary({ topics: probes }, topics).partitions, 2);
  probes[1].groupFingerprint = 'rebalance';
  assert.equal(kafkaSummary({ topics: probes }, topics), null);
  probes[1].groupFingerprint = probes[0].groupFingerprint;
  probes[1].commits[0].offset = '-1';
  assert.equal(kafkaSummary({ topics: probes }, topics), null);
});

for (const original of fleet.workers) test(`${original.service}: isolated 1 -> 2 -> 1 and unreviewed release holds`, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-policy-'));
  try {
    const c = reviewed(original), a = adapter(c), path = join(dir, 'state.json');
    await initialize(c, path);
    await tick(c, path, a, { apply: true, recoveryApply: false, clock: () => 100 });
    await tick(c, path, a, { apply: true, recoveryApply: false, clock: () => 120 });
    assert.equal(a.replicas, 2);
    a.setLag('0');
    await tick(c, path, a, { apply: true, recoveryApply: false, clock: () => 200 });
    await tick(c, path, a, { apply: true, recoveryApply: false, clock: () => 240 });
    assert.equal(a.replicas, 1);
    const unsafe = structuredClone(c); delete unsafe.evidence;
    await initialize(unsafe, join(dir, 'unreviewed.json'));
    a.setLag('1000');
    for (const at of [300, 320]) await tick(unsafe, join(dir, 'unreviewed.json'), a,
      { apply: true, recoveryApply: false, clock: () => at });
    assert.equal(a.replicas, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('fleet state remains distinct; broker requires exact service and serializes all worker actions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-routing-'));
  const token = 'test-only-token'.repeat(4);
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  let entered;
  const began = new Promise(resolve => { entered = resolve; });
  const server = createBrokerServer(fleet, c => ({ discover: async () => {
    entered(); await slow; return { service: c.service };
  } }), token);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const rpc = payload => fetch(`http://127.0.0.1:${server.address().port}/v1/rpc`, {
    method: 'POST', headers: { 'x-funnelmetry-broker-token': token }, body: JSON.stringify(payload),
  });
  try {
    await initializeFleet(fleet, join(dir, 'fleet'));
    const states = await Promise.all(fleet.workers.map(c => readFile(fleetStatePath(join(dir, 'fleet'), c.service), 'utf8')));
    assert.equal(new Set(states.map(s => JSON.parse(s).fingerprint)).size, 7);
    assert.equal((await rpc({ method: 'discover', service: 'postgres' })).status, 403);
    assert.equal((await rpc({ method: 'discover' })).status, 403);
    const first = rpc({ method: 'discover', service: fleet.workers[0].service });
    await began;
    assert.equal((await rpc({ method: 'discover', service: fleet.workers[1].service })).status, 429);
    release(); assert.equal((await first).status, 200);
  } finally { release(); server.close(); await once(server, 'close'); await rm(dir, { recursive: true, force: true }); }
});
