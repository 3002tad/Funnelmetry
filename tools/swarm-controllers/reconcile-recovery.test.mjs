import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initialize, reconcileRecovery } from './controller.mjs';
import { initializeFleet, runFleet, fleetStatePath } from './fleet.mjs';

const config = JSON.parse(await readFile(new URL('./config.example.json', import.meta.url)));
const fleet = JSON.parse(await readFile(new URL('./fleet.example.json', import.meta.url)));
const pending = { kind: 'RECOVERY', at: 100, serviceId: 'fixture-service', serviceVersion: 2, taskIds: ['old-task'] };
function adapter() {
  const service = { id: pending.serviceId, version: 2, replicas: 1 };
  const targets = [{ id: 'container', taskId: 'new-task', startedAt: 200, running: true }];
  return {
    discover: async () => ({ service, targets }),
    inspectService: async () => ({ ID: service.id, Version: { Index: service.version }, Spec: {
      Name: `${config.stack}_${config.service}`, Labels: { 'com.docker.stack.namespace': config.stack },
      Mode: { Replicated: { Replicas: 1 } }, TaskTemplate: { ContainerSpec: { Image: config.image } },
    } }),
    health: async () => ({ liveness: 'alive', readiness: true }),
    identity: async () => ({ mode: 'container', groupId: config.groupId, topic: config.topic, instanceId: 'one', clientId: 'one' }),
    dependencies: async () => true,
  };
}

test('operator reconciliation preserves history/circuit/cooldown and never calls actuator', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reconcile-')), path = join(dir, 'state.json');
  try {
    await initialize(config, path);
    const state = JSON.parse(await readFile(path));
    state.pending = pending; state.recovery.attempts = [100]; state.recovery.circuitOpen = true;
    state.autoscale.lastDecisionAt = 100; state.audit.push({ reason: 'OLD_AUDIT' });
    await writeFile(path, JSON.stringify(state));
    await reconcileRecovery(config, path, adapter(), pending, { clock: () => 300, reviewRef: 'operator-test-20261222' });
    const saved = JSON.parse(await readFile(path));
    assert.equal(saved.pending, null); assert.deepEqual(saved.recovery.attempts, [100]);
    assert.equal(saved.recovery.circuitOpen, true); assert.equal(saved.autoscale.lastDecisionAt, 100);
    assert.equal(saved.audit[0].reason, 'OLD_AUDIT');
    assert.deepEqual(saved.audit.at(-1).previousPending, pending);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

for (const failure of ['changed-pending', 'unready', 'wrong-image', 'old-task', 'topology-change', 'dependencies']) {
  test(`rejects ${failure} without modifying state`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reconcile-')), path = join(dir, 'state.json');
    try {
      await initialize(config, path); const state = JSON.parse(await readFile(path)); state.pending = pending;
      const bytes = JSON.stringify(state); await writeFile(path, bytes); const a = adapter();
      if (failure === 'unready') a.health = async () => ({ liveness: 'alive', readiness: false });
      if (failure === 'dependencies') a.dependencies = async () => false;
      if (failure === 'wrong-image') { const inspect = a.inspectService; a.inspectService = async () => { const s = await inspect(); s.Spec.TaskTemplate.ContainerSpec.Image = 'wrong'; return s; }; }
      if (failure === 'old-task') { const discover = a.discover; a.discover = async () => { const s = structuredClone(await discover()); s.targets[0].taskId = 'old-task'; return s; }; }
      if (failure === 'topology-change') { let n = 0; const discover = a.discover; a.discover = async () => { const s = structuredClone(await discover()); s.service.version += n++; return s; }; }
      await assert.rejects(reconcileRecovery(config, path, a, failure === 'changed-pending' ? { ...pending, at: 99 } : pending,
        { clock: () => 300, reviewRef: 'operator-test-20261222' }));
      assert.equal(await readFile(path, 'utf8'), bytes);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}

test('fleet with pending action waits without actuation or restart and releases leases on shutdown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-hold-')), base = join(dir, 'state.json');
  try {
    await initializeFleet(fleet, base); const path = fleetStatePath(base, fleet.workers.at(-1).service);
    const state = JSON.parse(await readFile(path)); state.pending = pending; await writeFile(path, JSON.stringify(state));
    const signal = new AbortController(); const reports = [];
    await runFleet(fleet, base, () => { throw Error('NO_PROBES_OR_ACTUATORS_ALLOWED'); }, {
      apply: true, signal: signal.signal, report: value => { reports.push(JSON.parse(value)); signal.abort(); },
    });
    assert.deepEqual(reports[0].services, [fleet.workers.at(-1).service]);
    assert.equal(reports[0].scope, 'entire_fleet');
    assert.deepEqual(JSON.parse(await readFile(path)).pending, pending);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
