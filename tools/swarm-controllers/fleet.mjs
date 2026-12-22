import { mkdir, rmdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { validateConfig, initialize, tick, status } from './controller.mjs';

export function fleetConfigs(config) {
  if (config?.version !== 2) { validateConfig(config); return [config]; }
  if (!Array.isArray(config.workers) || !config.workers.length || config.workers.length > 7) {
    throw Error('Invalid fleet workers');
  }
  const services = new Set(), groups = new Set();
  for (const c of config.workers) {
    validateConfig(c);
    if (services.has(c.service) || groups.has(c.groupId) ||
      c.stack !== config.workers[0].stack ||
      c.cpuHeadroomNano !== config.workers[0].cpuHeadroomNano ||
      c.memoryHeadroomBytes !== config.workers[0].memoryHeadroomBytes) {
      throw Error('Fleet requires unique services/groups and one shared capacity budget');
    }
    services.add(c.service); groups.add(c.groupId);
  }
  return config.workers;
}

export const fleetStatePath = (base, service) => `${base}.${service}.json`;

export async function fleetReviewHolds(config, base, now = Date.now()) {
  const held = [];
  for (const c of fleetConfigs(config)) {
    if ((await status(c, fleetStatePath(base, c.service), now)).pendingOperatorReview) {
      held.push(c.service);
    }
  }
  return held;
}

export async function initializeFleet(config, base) {
  for (const c of fleetConfigs(config)) await initialize(c, fleetStatePath(base, c.service));
}

// All members are leased before processing; never steal state or continue after
// an uncertain actuator outcome. One broker serializes capacity checks/actions.
export async function runFleet(config, base, adapterFor, {
  apply = false, recoveryApply = false, intervalMs = 30000, clock = Date.now, signal, report = console.log,
} = {}) {
  const configs = fleetConfigs(config);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 5000 || intervalMs > 600000) throw Error('Invalid runner interval');
  const leases = [];
  try {
    for (const c of configs) {
      const path = fleetStatePath(base, c.service);
      await status(c, path, clock()); // existing fingerprint/state must match
      await mkdir(`${path}.session`); leases.push(`${path}.session`);
    }
    while (!signal?.aborted) {
      const held = await fleetReviewHolds(config, base, clock());
      if (held.length) {
        report(JSON.stringify({ at: clock(), action: 'HOLD',
          reason: 'UNCERTAIN_ACTION_OPERATOR_REVIEW', services: held, scope: 'entire_fleet' }));
        try { await delay(intervalMs, undefined, { signal }); }
        catch (error) { if (error.name !== 'AbortError') throw error; }
        continue;
      }
      for (const c of configs) {
        if (signal?.aborted) break;
        const result = await tick(c, fleetStatePath(base, c.service), adapterFor(c),
          { apply, recoveryApply: recoveryApply && c.recovery.enabled === true, clock, session: true });
        report(JSON.stringify({ service: c.service, ...result }));
      }
      try { await delay(intervalMs, undefined, { signal }); }
      catch (error) { if (error.name !== 'AbortError') throw error; }
    }
  } finally { for (const path of leases.reverse()) await rmdir(path); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command, configPath, base] = process.argv.slice(2);
    if (process.argv.length !== 5 || !['init', 'status'].includes(command)) throw Error('Expected init|status config.json state-base');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    if (command === 'init') await initializeFleet(config, base);
    else for (const c of fleetConfigs(config)) console.log(JSON.stringify(await status(c, fleetStatePath(base, c.service))));
  } catch { console.error('Fleet state refused; inspect configuration and existing state, never reset silently.'); process.exitCode = 1; }
}
