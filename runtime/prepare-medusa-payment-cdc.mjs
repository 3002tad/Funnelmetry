import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { paymentCdcColumns, paymentCdcPrefix, paymentCdcTopics } from '../workers/shared/medusa-payment-cdc.mjs'

const publication = 'funnelmetry_payment_authorized_v1'
const connector = 'medusa-cdc-payment-authorized-v1'
const role = 'funnelmetry_payment_cdc'
const docker = (args, input) => execFileSync('docker', args, {
  input, encoding:'utf8',timeout:60000,stdio:['pipe','pipe','pipe'],
}).trim()
const container = name => {
  const id = docker(['ps','-q','--filter',`name=${name}`])
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw Error(`Expected one container for ${name}`)
  return id
}
const connect = container('funnelmetry_cdc_connect.')
const kafka = container('funnelmetry_vps_live_kafka.')
const endpoint = 'http://127.0.0.1:8083/connectors'
const curl = (args, input) => docker(['exec','-i',connect,'curl','-fsS',...args],input)
const tables = Object.entries(paymentCdcColumns)
const topicDefaults = {
  'topic.creation.default.replication.factor':'1',
  'topic.creation.default.partitions':'1',
}

for (const topic of paymentCdcTopics) {
  docker(['exec',kafka,'/opt/kafka/bin/kafka-topics.sh','--bootstrap-server','localhost:9092',
    '--create','--if-not-exists','--partitions','1','--replication-factor','1','--config','cleanup.policy=delete','--topic',topic])
}
if (!JSON.parse(curl([endpoint])).includes(connector)) {
  const password = randomBytes(32).toString('hex')
  const sql = `BEGIN;
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${role}') THEN
      CREATE ROLE ${role} LOGIN REPLICATION;
    END IF; END $$;
    ALTER ROLE ${role} PASSWORD '${password}';
    GRANT CONNECT ON DATABASE medusa TO ${role};
    GRANT USAGE ON SCHEMA public TO ${role};
    ${tables.map(([t,columns])=>`GRANT SELECT (${columns.join(',')}) ON public."${t}" TO ${role};`).join('\n')}
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='${publication}') THEN
      CREATE PUBLICATION ${publication} FOR TABLE
        ${tables.map(([t,columns])=>`public."${t}" (${columns.join(',')})`).join(',')};
    END IF; END $$;
    COMMIT;`
  try {
    docker(['exec','-i','medusa_reference-postgres-1','sh','-c',
      'psql -Xq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],sql)
    curl(['-X','POST','-H','Content-Type: application/json','--data-binary','@-',endpoint],JSON.stringify({
      name:connector, config:{
        'connector.class':'io.debezium.connector.postgresql.PostgresConnector',
        'database.hostname':'medusa-cdc-postgres','database.port':'5432','database.dbname':'medusa',
        'database.user':role,'database.password':password,'plugin.name':'pgoutput',
        'slot.name':publication,'slot.drop.on.stop':'false','publication.name':publication,
        'publication.autocreate.mode':'disabled','topic.prefix':paymentCdcPrefix,
        'table.include.list':tables.map(([t])=>`public.${t}`).join(','),
        'column.include.list':tables.flatMap(([t,cols])=>cols.map(c=>`public.${t}.${c}`)).join(','),
        'snapshot.mode':'initial','snapshot.locking.mode':'none','tasks.max':'1',
        'key.converter':'org.apache.kafka.connect.json.JsonConverter','key.converter.schemas.enable':'false',
        'value.converter':'org.apache.kafka.connect.json.JsonConverter','value.converter.schemas.enable':'false',
        ...topicDefaults,
      },
    }))
  } catch {
    throw Error('Could not provision the restricted Medusa payment connector. Check Docker and Connect status.')
  }
} else {
  const path = `${endpoint}/${connector}/config`
  const config = JSON.parse(curl([path]))
  if (Object.entries(topicDefaults).some(([key,value])=>config[key]!==value)) {
    try {
      curl(['-X','PUT','-H','Content-Type: application/json','--data-binary','@-',path],
        JSON.stringify({...config,...topicDefaults}))
    } catch { throw Error('Could not update payment connector topic defaults') }
  }
}
for (let attempt=0; attempt<20; attempt++) {
  const status = (() => {
    try { return JSON.parse(curl([`${endpoint}/${connector}/status`])) }
    catch { return null }
  })()
  if (status?.connector.state==='RUNNING' && status.tasks.length && status.tasks.every(t=>t.state==='RUNNING')) {
    console.log(JSON.stringify({connector:status.connector.state,tasks:status.tasks.map(t=>t.state)}))
    process.exit(0)
  }
  await delay(1000)
}
throw Error('Payment connector and task did not become RUNNING')
