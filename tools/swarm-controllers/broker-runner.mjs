import { fleetConfigs, runFleet } from './fleet.mjs';
// Controller has no Docker socket; all actions pass through the scoped broker.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brokerClient } from './broker-client.mjs';
import { run, validateConfig } from './controller.mjs';

export function runnerOptions(env) {
  if (env.SWARM_CONTROLLER_APPLY !== 'reviewed-live-autoscale') {
    throw Error('REVIEWED_LIVE_AUTOSCALE_ACK_REQUIRED');
  }
  return { endpoint: env.SWARM_BROKER_ENDPOINT || 'http://swarm-scale-broker:32130/',
    intervalMs: 30000 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [configPath, statePath, tokenPath] = process.argv.slice(2);
    if (!configPath || !statePath || !tokenPath || process.argv.length !== 5) throw Error('Invalid paths');
    const { endpoint, intervalMs } = runnerOptions(process.env);
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    fleetConfigs(config);
    const token = (await readFile(tokenPath, 'utf8')).trim();
    const abort = new AbortController();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => abort.abort());
    const execute = config.version === 2 ? runFleet : run;
    const adapter = config.version === 2 ? c => brokerClient(c, endpoint, token) : brokerClient(config, endpoint, token);
    await execute(config, statePath, adapter, {
      apply: true, recoveryApply: config.version === 2 || config.recovery.enabled === true, intervalMs, signal: abort.signal,
    });
  } catch (error) {
    const known = new Set(['STATE_CONFIG_MISMATCH', 'UNCERTAIN_ACTION_OPERATOR_REVIEW',
      'RUNNER_ACTIVE', 'BROKER_REQUEST_DENIED_OR_FAILED', 'ACTUATOR_UNCONFIRMED']);
    console.error(JSON.stringify({ event: 'CONTROLLER_STOPPED',
      code: known.has(error?.message) ? error.message : 'CONTROLLER_FAILURE',
      review: 'Inspect release evidence, persisted state and broker.' }));
    process.exitCode = 1;
  }
}
