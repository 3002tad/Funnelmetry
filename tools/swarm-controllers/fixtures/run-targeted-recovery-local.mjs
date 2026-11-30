// Windows-compatible host driver. Fixed disposable stack, no external registry push.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixtureStack } from './swarm-fleet-config.mjs';
import { collect, initialize, tick } from '../controller.mjs';
import { dockerClient } from '../docker.mjs';

import {dispatchBroker} from '../broker.mjs';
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
const workerImage = await image('funnelmetry-recovery-test:local');
const manifest = fixtureStack(workerImage, await image('apache/kafka:3.9.1'), await image('postgres:16-bookworm'));
for(const [name,service] of Object.entries(manifest.services)){
 if(!service.environment?.WORKER_HEALTH_PORT)continue;
 service.deploy.restart_policy={condition:'any',delay:'3s'};service.volumes=[{type:'tmpfs',target:'/tmp'}];service.environment.FLEET_FIXTURE_ACK='LOCAL_SYNTHETIC_ONLY';
 service.environment.RECOVERY_FIXTURE_WORKER=name;
 service.environment.NODE_OPTIONS='--import=/workspace/tools/swarm-controllers/fixtures/recovery-health-hook.mjs';
}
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
  await docker('service','scale',...fleet.workers.map(c=>stack+'_'+c.service+'=1'));
  await data('produce','48','0');await data('verify','48');
  const c=fleet.workers.find(c=>c.service==='journey-processor');
  c.evidence={image:workerImage,service:c.service,groupId:c.groupId,topics:c.topics,replayTestRef:'local-fixture-replay',drainTestRef:'local-fixture-drain',concurrencyTestRef:'local-fixture-concurrency',recoveryTestRef:'local-controlled-readiness-fault',multiReplicaRecoveryTestRef:'local-targeted-two-replica-fault'};
  c.recovery={...c.recovery,enabled:true,targeted:true,failureThreshold:2,startupGraceMs:0};
  Object.assign(c.autoscale,{upWindowMs:1000,downWindowMs:2000,cooldownMs:3000,minSamples:2});
  await docker('service','scale',stack+'_'+c.service+'=2');
  const adapter=dockerClient(c),state=join(dir,'recovery.json');await initialize(c,state);
  await until(async()=>{const s=await collect(c,adapter);return s.autoscale.ready&&s.autoscale.identityVerified&&s.recovery.dependenciesReady;},'dependency and identity probes');
  await data('produce','48','48');await data('verify','96');
  const original=await adapter.discover();const unhealthyId=original.targets[0].id;const healthyPeer=original.targets[1].taskId;const unhealthyTask=original.targets[0].taskId;
await docker('exec',unhealthyId,'node','-e',"require('fs').writeFileSync('/tmp/fixture-not-ready','1')");
  const guarded={...adapter,scale:desiredReplicas=>dispatchBroker(c,adapter,{method:'scale',desiredReplicas}),replaceTask:async expected=>{try{return await dispatchBroker(c,adapter,{method:'replaceTask',expected})}catch(e){console.log('Recovery broker refused: '+e.message);throw e}}};
  const first=await tick(c,state,guarded,{apply:true,recoveryApply:true});if(first.applied)throw Error('premature recovery');
  const second=await tick(c,state,guarded,{apply:true,recoveryApply:true});if(!second.applied||second.selected!=='RECOVERY')throw Error('no recovery');
  await until(async()=>{const sample=await collect(c,adapter);return sample.service.replicas===2&&!sample.targets.some(t=>t.taskId===unhealthyTask)&&sample.targets.some(t=>t.taskId===healthyPeer)&&sample.autoscale.ready&&sample.autoscale.groupStable;},'replacement ready after controller action');
  const confirmed=await tick(c,state,guarded,{apply:true,recoveryApply:true});if(!confirmed.events.some(e=>e.result==='RECOVERY_CONFIRMED'))throw Error('Recovery not confirmed');
  await data('produce','48','96');await data('verify','144');await data('produce','144','0');await data('verify','144');
  report.stages.push({case:'targeted-readiness-failure',healthyPeer,unhealthyTask,healthyPeerPreserved:true,replicasDuringRecovery:2,worker:c.service,decision:second,replaced:true,events:144,replayInflation:false,state:JSON.parse(await readFile(state,'utf8'))});console.log(JSON.stringify({case:'readiness-failure',replaced:true,events:144,replayInflation:false}));
  let down;
  await until(async()=>{down=await tick(c,state,guarded,{apply:true,recoveryApply:true});console.log(JSON.stringify({case:'autoscale-resume-observation',...down}));return down.applied&&down.selected==='AUTOSCALE';},'autoscale sustained drain after replay');
  await until(async()=>{const sample=await collect(c,adapter);return sample.service.replicas===1&&sample.autoscale.ready&&sample.autoscale.groupStable;},'autoscale down after recovery');
  await data('verify','144');report.stages.push({case:'autoscale-resumed',replicas:1,decision:down});
  if (process.env.FLEET_FIXTURE_REPORT) await writeFile(resolve(process.env.FLEET_FIXTURE_REPORT), JSON.stringify(report, null, 2));
  console.log('PASS: two replicas -> targeted replacement preserving healthy peer -> autoscale to one; 144 events without replay inflation');
} catch(error) {
  if(process.env.FLEET_FIXTURE_REPORT)await writeFile(resolve(process.env.FLEET_FIXTURE_REPORT),JSON.stringify({...report,error:error.message},null,2));
  throw error;
} finally {
  await docker('stack', 'rm', stack);
  await until(async () => !(await docker('service', 'ls', '--filter', `label=com.docker.stack.namespace=${stack}`, '-q')), 'fixture cleanup');
  if (createdSwarm && !(await docker('service', 'ls', '-q'))) await docker('swarm', 'leave', '--force');
  await rm(dir, { recursive: true, force: true });
}
