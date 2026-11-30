import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initialize,tick,collect,validateConfig,configureRecoveryState} from './controller.mjs';
import {dispatchBroker} from './broker.mjs';
import {inputTopics} from './workers.mjs';
const fleet=JSON.parse(await readFile(new URL('./fleet.example.json',import.meta.url)));
function config(worker){
  const c=structuredClone(worker);
  c.evidence={image:c.image,service:c.service,topics:inputTopics(c),groupId:c.groupId,
    replayTestRef:'unit-fixture-only',drainTestRef:'unit-fixture-only',concurrencyTestRef:'unit-fixture-only',
    recoveryTestRef:'unit-fixture-only',multiReplicaRecoveryTestRef:'unit-fixture-only'};
  Object.assign(c.recovery,{enabled:true,targeted:true,failureThreshold:2,startupGraceMs:0,cooldownMs:100,maxSampleAgeMs:1000});
  Object.assign(c.autoscale,{upWindowMs:10,downWindowMs:30,cooldownMs:40,maxSampleAgeMs:1000,maxGapMs:1000,minSamples:2});
  return c;
}
function fixture(c){
  let version=1,replicas=1,next=1,lag='200',deps=true,stable=true;
  const make=()=>{const key=String(next++);return {id:key.repeat(64),taskId:key.repeat(25),running:true,startedAt:0,ready:true}};
  let tasks=[make()];const replaced=[],scales=[];
  const service=()=>({id:c.service,version,replicas,restartPolicy:{Condition:'any',MaxAttempts:0},reservation:{NanoCPUs:1e8,MemoryBytes:128*1024**2}});
  return {
    replaced,scales,get tasks(){return tasks},get replicas(){return replicas},setLag(x){lag=x},setDependencies(x){deps=x},setStable(x){stable=x},
    settle(){while(tasks.length<replicas)tasks.push(make())},
    async discover(){return {service:service(),targets:tasks.map(t=>({...t}))}},
    async health(t){const current=tasks.find(x=>x.taskId===t.taskId);return {liveness:'alive',readiness:current?.ready??null}},
    async dependencies(){return deps},async memory(){return 20},
    async identity(t){return {mode:'container',instanceId:t.id,clientId:c.service,groupId:c.groupId,topic:c.topic,topics:inputTopics(c)}},
    async kafka(){const probes=inputTopics(c).map(topic=>({topic,groupFingerprint:'stable',stable,memberCount:tasks.length,
      ends:[{partition:0,high:lag,low:'0'},{partition:1,high:'0',low:'0'}],commits:[{partition:0,offset:'0'},{partition:1,offset:'0'}],
      assignments:tasks.length===1?[[0,1]]:[[0],[1]]}));return probes.length===1?probes[0]:{topics:probes}},
    async capacity(){return {nodeCpu:8e9,nodeMem:16*1024**3,usedCpu:1e9,usedMem:1e9,cpuPerReplica:1e8,memPerReplica:128*1024**2,currentReplicas:replicas}},
    async scale(n){replicas=n;version++;scales.push(n);tasks=tasks.slice(0,n);this.settle()},
    async replaceTask(expected){replaced.push(expected.taskId);tasks=tasks.filter(t=>t.taskId!==expected.taskId)},
    async forceUpdate(){throw Error('Must never restart healthy peers')},
    async inspectService(){return {ID:c.service,Version:{Index:version},Spec:{Name:`${c.stack}_${c.service}`,Labels:{'com.docker.stack.namespace':c.stack},Mode:{Replicated:{Replicas:replicas}},TaskTemplate:{ContainerSpec:{Image:c.image}}}}},
  };
}
for(const worker of fleet.workers)test(`${worker.service}: scale up, replace only unhealthy task, hold scale until recovery, scale down`,async()=>{
  const c=config(worker),a=fixture(c),dir=await mkdtemp(join(tmpdir(),'targeted-')),path=join(dir,'state.json');
  const guarded={...a,scale:n=>a.scale(n),replaceTask:expected=>dispatchBroker(c,a,{method:'replaceTask',expected})};
  try{
    await initialize(c,path);
    await tick(c,path,guarded,{apply:true,clock:()=>100});await tick(c,path,guarded,{apply:true,clock:()=>120});assert.equal(a.replicas,2);
    const healthy=a.tasks[0].taskId,bad=a.tasks[1].taskId;a.tasks[1].ready=false;a.setLag('0');
    a.setDependencies(false);await tick(c,path,guarded,{apply:true,clock:()=>200});await tick(c,path,guarded,{apply:true,clock:()=>220});assert.equal(a.replaced.length,0);
    a.setDependencies(true);await tick(c,path,guarded,{apply:true,clock:()=>300});
    const action=await tick(c,path,guarded,{apply:true,clock:()=>320});assert.equal(action.selected,'RECOVERY');assert.deepEqual(a.replaced,[bad]);assert.equal(a.tasks[0].taskId,healthy);assert.equal(a.replicas,2);
    await tick(c,path,guarded,{apply:true,clock:()=>400});assert.deepEqual(a.scales,[2]);
    a.settle();a.setStable(false);await tick(c,path,guarded,{apply:true,clock:()=>420});assert.deepEqual(a.scales,[2]);
    a.setStable(true);const confirmed=await tick(c,path,guarded,{apply:true,clock:()=>440});assert.ok(confirmed.events.some(e=>e.result==='RECOVERY_CONFIRMED'));assert.deepEqual(a.scales,[2]);
    await tick(c,path,guarded,{apply:true,clock:()=>500});await tick(c,path,guarded,{apply:true,clock:()=>540});assert.deepEqual(a.scales,[2,1]);
    assert.equal(a.tasks[0].taskId,healthy);
  }finally{await rm(dir,{recursive:true,force:true})}
});
test('targeted recovery refuses missing evidence, healthy target, stale version and timeout retry',async()=>{
  const c=config(fleet.workers[0]);delete c.evidence.multiReplicaRecoveryTestRef;assert.throws(()=>validateConfig(c));
  const enabled=config(fleet.workers[0]),a=fixture(enabled);await a.scale(2);
  const sample=await collect(enabled,a);const expected={serviceId:enabled.service,serviceVersion:sample.service.version,replicas:2,taskId:a.tasks[1].taskId,taskIds:a.tasks.map(t=>t.taskId).sort()};
  await assert.rejects(dispatchBroker(enabled,a,{method:'replaceTask',expected}),/GUARD/);
  a.tasks[1].ready=false;await assert.rejects(dispatchBroker(enabled,a,{method:'replaceTask',expected:{...expected,serviceVersion:0}}),/GUARD/);
  assert.equal(a.replaced.length,0);
});

test('replacement timeout latches review and cannot trigger another stop or scale',async()=>{
  const c=config(fleet.workers[0]),a=fixture(c),dir=await mkdtemp(join(tmpdir(),'targeted-timeout-')),path=join(dir,'state.json');
  try{
    await a.scale(2);a.tasks[1].ready=false;await initialize(c,path);
    await tick(c,path,a,{apply:true,clock:()=>100});await tick(c,path,a,{apply:true,clock:()=>120});assert.equal(a.replaced.length,1);
    const result=await tick(c,path,a,{apply:true,clock:()=>70000});assert.ok(result.events.some(e=>e.reason==='REPLACEMENT_TIMEOUT_OPERATOR_REVIEW'));
    assert.equal(JSON.parse(await readFile(path)).recovery.circuitOpen,true);
    a.settle();await tick(c,path,a,{apply:true,clock:()=>70100});assert.equal(a.replaced.length,1);assert.deepEqual(a.scales,[2]);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('two unhealthy replicas recover serially without waiting forever for the other unhealthy peer',async()=>{
  const c=config(fleet.workers[0]),a=fixture(c),dir=await mkdtemp(join(tmpdir(),'targeted-two-')),path=join(dir,'state.json');
  try{
    await a.scale(2);a.tasks.forEach(t=>t.ready=false);const originals=a.tasks.map(t=>t.taskId);await initialize(c,path);
    await tick(c,path,a,{apply:true,clock:()=>100});await tick(c,path,a,{apply:true,clock:()=>120});assert.deepEqual(a.replaced,[originals[0]]);
    a.settle();const first=await tick(c,path,a,{apply:true,clock:()=>140});assert.ok(first.events.some(e=>e.result==='RECOVERY_CONFIRMED'));
    await tick(c,path,a,{apply:true,clock:()=>240});await tick(c,path,a,{apply:true,clock:()=>260});assert.deepEqual(a.replaced,originals);
    a.settle();const second=await tick(c,path,a,{apply:true,clock:()=>280});assert.ok(second.events.some(e=>e.result==='RECOVERY_CONFIRMED'));assert.deepEqual(a.scales,[2]);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('targeted configuration migration preserves budget and requires Swarm replacement policy at two replicas',async()=>{
  const next=config(fleet.workers[0]),old=structuredClone(next);old.recovery.targeted=false;delete old.evidence.multiReplicaRecoveryTestRef;
  const a=fixture(next),dir=await mkdtemp(join(tmpdir(),'targeted-config-')),path=join(dir,'state.json');
  try{
    await a.scale(2);a.setLag('0');await initialize(old,path);
    const state=JSON.parse(await readFile(path));state.recovery.attempts=[10];state.autoscale.lastDecisionAt=20;await writeFile(path,JSON.stringify(state));
    const discover=a.discover;a.discover=async()=>{const v=await discover();return {...v,service:{...v.service,restartPolicy:{Condition:'on-failure'}}}};
    await assert.rejects(configureRecoveryState(old,next,path,a,{clock:()=>100}),/SWARM_REPLACEMENT_POLICY/);
    a.discover=discover;await configureRecoveryState(old,next,path,a,{clock:()=>100});
    const migrated=JSON.parse(await readFile(path));assert.deepEqual(migrated.recovery.attempts,[10]);assert.equal(migrated.autoscale.lastDecisionAt,20);
    assert.equal(migrated.capabilities.recoveryApply,false);
  }finally{await rm(dir,{recursive:true,force:true})}
});
