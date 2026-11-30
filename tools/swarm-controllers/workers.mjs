// Fixed executable contracts: configuration never supplies a module path or code.
export const WORKERS = Object.freeze({
  'canonical-normalizer': { prefix: 'CANONICAL_NORMALIZER', fields: ['rawTopic'] },
  'canonical-ledger-writer': { prefix: 'CANONICAL_LEDGER', fields: ['canonicalTopic'] },
  'ingress-telemetry-writer': { prefix: 'INGRESS_TELEMETRY', fields: ['receiptTopic', 'outcomeTopic'] },
  'traffic-source-writer': { prefix: 'TRAFFIC_SOURCE', fields: ['rawTopic'] },
  'journey-processor': { prefix: 'JOURNEY_PROCESSOR', fields: ['persistedTopic'] },
  'funnel-processor': { prefix: 'FUNNEL_PROCESSOR', fields: ['resolvedTopic'] },
  'kpi-projector': { prefix: 'KPI_PROJECTOR', fields: ['funnelUpdatedTopic'] },
});
export function workerContract(service) {
  if (!Object.hasOwn(WORKERS, service)) throw Error('Unsupported autoscale worker');
  return WORKERS[service];
}
export function inputTopics(config) {
  const contract = workerContract(config.service);
  const topics = config.topics ?? [config.topic];
  if (!Array.isArray(topics) || topics.length !== contract.fields.length ||
    new Set(topics).size !== topics.length || topics[0] !== config.topic ||
    topics.some(t => typeof t !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]+$/.test(t))) {
    throw Error('Complete ordered worker input topics required');
  }
  return topics;
}
export function identityProbe(service) {
  const { prefix, fields } = workerContract(service);
  return `import {loadConfig} from '/workspace/workers/${service}/src/config.js';
import {resolveSecretFiles} from '/workspace/infra/docker/swarm-entrypoint.mjs';
const loaded=loadConfig(await resolveSecretFiles(process.env));const c=loaded.kafka||loaded;
console.log(JSON.stringify({instanceId:c.instanceId,clientId:c.clientId,groupId:c.consumerGroupId,
topic:c[${JSON.stringify(fields[0])}],topics:${JSON.stringify(fields)}.map(f=>c[f]),
mode:process.env.${prefix}_INSTANCE_ID_MODE||'explicit'}));`;
}

export function dependencyProbe(service) {
  workerContract(service);
  if (service === 'canonical-normalizer') return 'console.log(JSON.stringify({ready:true}))';
  return `import pg from '/workspace/workers/${service}/node_modules/pg/lib/index.js';
import {loadConfig} from '/workspace/workers/${service}/src/config.js';
import {resolveSecretFiles} from '/workspace/infra/docker/swarm-entrypoint.mjs';
const client=new pg.Client({...loadConfig(await resolveSecretFiles(process.env)).postgres,connectionTimeoutMillis:2500,query_timeout:2500});
let ready=false;try{await client.connect();await client.query('SELECT 1');ready=true}catch{}finally{await client.end().catch(()=>{})}
console.log(JSON.stringify({ready}));`;
}
