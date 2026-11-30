// Windows-compatible host driver. Fixed disposable stack, no external registry push.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixtureStack } from './swarm-fleet-config.mjs';
import { collect } from '../controller.mjs';
import { dockerClient } from '../docker.mjs';

const exec = promisify(execFile), stack = 'funnelmetry-fleet-local';
const docker = async (...args) => (await exec('docker', args, { windowsHide: true, timeout: 180000, maxBuffer: 1048576 })).stdout.trim();
if (process.env.FLEET_FIXTURE_ACK !== 'LOCAL_SYNTHETIC_ONLY') throw Error('Set local fixture acknowledgement');
const info = JSON.parse(await docker('info', '--format', '{{json .}}'));
if (!/Docker Desktop/i.test(info.OperatingSystem)) throw Error('Docker Desktop local context required');
const existing = info.Swarm.LocalNodeState === 'active' ? await docker('service', 'ls', '-q') : '';
if (existing) throw Error('Local Swarm must have no preexisting services for this isolated fixture');
const createdSwarm = info.Swarm.LocalNodeState === 'inactive';
if (createdSwarm) await docker('swarm', 'init');
const dir = await mkdtemp(join(tmpdir(), 'funnelmetry-fleet-swarm-'));
const image = async tag => JSON.parse(await docker('image', 'inspect', tag, '--format', '{{json .RepoDigests}}'))[0];
const workerImage = await image('funnelmetry-fleet-test:local');
const manifest = fixtureStack(workerImage, await image('apache/kafka:3.9.1'), await image('postgres:16-bookworm'));
const fleet = JSON.parse(await readFile(new URL('../fleet.example.json', import.meta.url), 'utf8'));
const mapping = { 'funnelmetry.raw.v1': 'raw', 'funnelmetry.canonical.v1': 'canonical', 'funnelmetry.canonical.persisted.v1': 'persisted',
  'funnelmetry.journey.resolved.v1': 'resolved', 'funnelmetry.funnel.updated.v1': 'updated',
  'funnelmetry.ingress.receipts.v1': 'receipts', 'funnelmetry.canonicalization.outcomes.v1': 'outcomes' };
for (const c of fleet.workers) {
  c.stack = stack; c.image = workerImage; c.autoscale.project = stack;
  c.topics = c.topics.map(t => `swarm.fleet.${mapping[t]}.v1`); c.topic = c.topics[0];
  c.cpuHeadroomNano = 1e9; c.memoryHeadroomBytes = 512 * 1024 ** 2;
}
const data = (...args) => docker('run', '--rm', '--network', `${stack}_data`, '-e', 'FLEET_FIXTURE_ACK=LOCAL_SYNTHETIC_ONLY',
  workerImage, 'node', '/workspace/tools/swarm-controllers/fixtures/swarm-fleet-data.mjs', ...args);
const until = async (check, label) => {
  const end = Date.now() + 150000;
  let error;
  while (Date.now() < end) { try { if (await check()) return; } catch (e) { error = e; } await delay(2000); }
  throw Error(`Timeout: ${label}; ${error?.message ?? 'not converged'}`);
};
const container = async name => (await docker('ps', '--filter', `label=com.docker.swarm.service.name=${stack}_${name}`, '--format', '{{.ID}}')).split('\n')[0];
const report = { stack, image: workerImage, stages: [] };
try {
  const file = join(dir, 'stack.json'); await writeFile(file, JSON.stringify(manifest));
  await docker('stack', 'deploy', '--resolve-image', 'never', '-c', file, stack);
  await until(async () => { const id = await container('postgres'); return id && (await docker('exec', id, 'pg_isready', '-U', 'fleet_test', '-d', 'fleet_test')).includes('accepting'); }, 'PostgreSQL ready');
  await until(async () => { const id = await container('kafka'); if (!id) return false;
    await docker('exec', id, '/opt/kafka/bin/kafka-topics.sh', '--bootstrap-server', 'localhost:9092', '--list'); return true; }, 'Kafka ready');
  await data('setup');
  for (const [index, replicas] of [1, 2, 1].entries()) {
    await docker('service', 'scale', ...fleet.workers.map(c => `${stack}_${c.service}=${replicas}`));
    await data('produce', '48', String(index * 48));
    const verified = JSON.parse(await data('verify', String((index + 1) * 48)));
    const observations = [];
    for (const c of fleet.workers) {
      let sample;
      await until(async () => {
        sample = await collect(c, dockerClient(c));
        return sample.service.replicas === replicas && sample.autoscale.ready && sample.autoscale.groupStable &&
          sample.autoscale.identityVerified && sample.autoscale.memberCount === replicas && sample.autoscale.lag === '0';
      }, `${c.service} stable at ${replicas}`);
      observations.push({ service: c.service, replicas, ready: sample.autoscale.ready, lag: sample.autoscale.lag,
        partitions: sample.autoscale.partitions, identityVerified: sample.autoscale.identityVerified });
    }
    report.stages.push({ replicas, ...verified, observations });
    console.log(JSON.stringify(report.stages.at(-1)));
  }
  await data('produce', '144', '0');
  await data('verify', '144');
  if (process.env.FLEET_FIXTURE_REPORT) await writeFile(resolve(process.env.FLEET_FIXTURE_REPORT), JSON.stringify(report, null, 2));
  console.log('PASS: seven local Swarm services 1 -> 2 -> 1 with observed readiness, group ownership and zero backlog');
} finally {
  await docker('stack', 'rm', stack);
  await until(async () => !(await docker('service', 'ls', '--filter', `label=com.docker.stack.namespace=${stack}`, '-q')), 'fixture cleanup');
  if (createdSwarm && !(await docker('service', 'ls', '-q'))) await docker('swarm', 'leave', '--force');
  await rm(dir, { recursive: true, force: true });
}
