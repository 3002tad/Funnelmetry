import { WORKERS } from '../workers.mjs';
export function fixtureStack(image, kafkaImage, postgresImage) {
  for (const value of [image, kafkaImage, postgresImage]) if (!/@sha256:[a-f0-9]{64}$/.test(value)) throw Error('Pinned local fixture images required');
  const environment = { KAFKA_BOOTSTRAP_SERVERS: 'kafka:9092', POSTGRES_HOST: 'postgres', POSTGRES_DB: 'fleet_test',
    POSTGRES_USER: 'fleet_test', POSTGRES_PASSWORD: 'local-fixture-only', WORKER_HEALTH_PORT: '32110' };
  for (const [key, name] of Object.entries({ RAW: 'raw', CANONICAL: 'canonical', CANONICAL_PERSISTED: 'persisted',
    JOURNEY_RESOLVED: 'resolved', FUNNEL_UPDATED: 'updated', KPI_UPDATED: 'kpi', INGRESS_RECEIPTS: 'receipts',
    CANONICALIZATION_OUTCOMES: 'outcomes', QUARANTINE: 'quarantine' })) environment[`KAFKA_TOPIC_${key}`] = `swarm.fleet.${name}.v1`;
  const services = {
    kafka: { image: kafkaImage, networks: ['data'], environment: {
      KAFKA_NODE_ID: '1', KAFKA_PROCESS_ROLES: 'broker,controller', KAFKA_LISTENERS: 'PLAINTEXT://:9092,CONTROLLER://:9093',
      KAFKA_ADVERTISED_LISTENERS: 'PLAINTEXT://kafka:9092', KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT', KAFKA_CONTROLLER_QUORUM_VOTERS: '1@127.0.0.1:9093',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1', KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1', KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0', KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
    }, deploy: { replicas: 1, resources: { reservations: { cpus: '0.25', memory: '256M' }, limits: { cpus: '2', memory: '1500M' } } } },
    postgres: { image: postgresImage, networks: ['data'], environment: { POSTGRES_DB: 'fleet_test', POSTGRES_USER: 'fleet_test', POSTGRES_PASSWORD: 'local-fixture-only' },
      deploy: { replicas: 1, resources: { reservations: { cpus: '0.10', memory: '128M' }, limits: { cpus: '1', memory: '512M' } } } },
  };
  for (const [service, { prefix }] of Object.entries(WORKERS)) {
    services[service] = { image, networks: ['data'], command: ['node', `/workspace/workers/${service}/src/main.js`],
      environment: { ...environment, [`${prefix}_INSTANCE_ID`]: 'fleet-fixture', [`${prefix}_INSTANCE_ID_MODE`]: 'container' },
      read_only: true, stop_grace_period: '45s',
      deploy: { replicas: 0, restart_policy: { condition: 'on-failure', delay: '3s' },
        resources: { reservations: { cpus: '0.10', memory: '128M' }, limits: { cpus: '0.5', memory: '384M' } } },
    };
  }
  return { version: '3.8', services, networks: { data: { driver: 'overlay', attachable: true, internal: true } } };
}
