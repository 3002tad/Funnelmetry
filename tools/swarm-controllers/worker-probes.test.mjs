import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {WORKERS,identityProbe,dependencyProbe} from './workers.mjs';

test('worker probes resolve mounted secret files without returning their values',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'worker-probe-'));
 const secret='synthetic-probe-only';
 const entry= new URL('../../infra/docker/swarm-entrypoint.mjs',import.meta.url).href;
 try{
  await writeFile(join(dir,'secrets.mjs'),`import {resolveSecretFiles as resolve} from ${JSON.stringify(entry)};
export const resolveSecretFiles=env=>resolve(env,async path=>{if(path!=='/run/secrets/db_password')throw Error('Unexpected path');return '${secret}';});`);
  await writeFile(join(dir,'config.mjs'),`export function loadConfig(env){if(env?.POSTGRES_PASSWORD!=='${secret}'||env.POSTGRES_PASSWORD_FILE)throw Error('Secret not resolved');return {kafka:{instanceId:'instance',clientId:'client',consumerGroupId:'group',rawTopic:'raw',canonicalTopic:'canonical',receiptTopic:'receipt',outcomeTopic:'outcome',persistedTopic:'persisted',resolvedTopic:'resolved',funnelUpdatedTopic:'updated'},postgres:{password:env.POSTGRES_PASSWORD}};}`);
  await writeFile(join(dir,'pg.mjs'),`export default {Client:class{constructor(c){if(c.password!=='${secret}')throw Error('Missing database secret')}async connect(){}async query(){}async end(){}}};`);
  for(const [service,{prefix}] of Object.entries(WORKERS)){
   for(const kind of ['identity','dependency']){
    const code=(kind==='identity'?identityProbe(service):dependencyProbe(service))
     .replace(`/workspace/workers/${service}/src/config.js`,pathToFileURL(join(dir,'config.mjs')).href)
     .replace('/workspace/infra/docker/swarm-entrypoint.mjs',pathToFileURL(join(dir,'secrets.mjs')).href)
     .replace(`/workspace/workers/${service}/node_modules/pg/lib/index.js`,pathToFileURL(join(dir,'pg.mjs')).href);
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',code],{windowsHide:true,env:{POSTGRES_PASSWORD_FILE:'/run/secrets/db_password',[`${prefix}_INSTANCE_ID_MODE`]:'container'}});
    assert.ok(!stdout.includes(secret));
    const result=JSON.parse(stdout);
    if(kind==='identity'){assert.equal(result.groupId,'group');assert.equal(result.mode,'container');}
    else assert.equal(result.ready,true);
   }
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
