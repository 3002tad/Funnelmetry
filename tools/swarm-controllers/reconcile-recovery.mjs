// Operator command on the manager. Stops short of any Docker mutation.
import { readFile } from 'node:fs/promises';
import { fleetConfigs } from './fleet.mjs';
import { dockerClient } from './docker.mjs';
import { reconcileRecovery } from './controller.mjs';

const [configPath, service, statePath, expectedPendingPath, reviewRef] = process.argv.slice(2);
if (process.argv.length !== 7) throw Error('Expected config service state expected-pending review-reference');
const config = JSON.parse(await readFile(configPath, 'utf8'));
const selected = fleetConfigs(config).find(c => c.service === service);
if (!selected) throw Error('SERVICE_SCOPE_DENIED');
const expected = JSON.parse(await readFile(expectedPendingPath, 'utf8'));
console.log(JSON.stringify(await reconcileRecovery(selected, statePath, dockerClient(selected), expected, { reviewRef })));
