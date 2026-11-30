import { replicaIdentity } from '../../shared/replica-identity.mjs'

function required(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function positiveInteger(env, name, fallback) {
  const raw = env[name]
  if (raw === undefined || raw === "") return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`)
  return value
}

export function loadConfig(env = process.env, containerHostname) {
  const instanceId = replicaIdentity(env, 'JOURNEY_PROCESSOR', containerHostname)
  return Object.freeze({
    kafka: Object.freeze({
      brokers: Object.freeze(required(env, "KAFKA_BOOTSTRAP_SERVERS").split(",").map((value) => value.trim()).filter(Boolean)),
      clientId: env.JOURNEY_PROCESSOR_KAFKA_CLIENT_ID?.trim() || "funnelmetry-journey-processor",
      consumerGroupId: env.JOURNEY_PROCESSOR_CONSUMER_GROUP_ID?.trim() || "funnelmetry-journey-processor-v1",
      instanceId,
      persistedTopic: required(env, "KAFKA_TOPIC_CANONICAL_PERSISTED"),
      resolvedTopic: required(env, "KAFKA_TOPIC_JOURNEY_RESOLVED"),
      transactionTimeoutMs: positiveInteger(env, "JOURNEY_PROCESSOR_TRANSACTION_TIMEOUT_MS", 30_000),
    }),
    postgres: Object.freeze({
      host: required(env, "POSTGRES_HOST"),
      port: positiveInteger(env, "POSTGRES_PORT", 5432),
      database: required(env, "POSTGRES_DB"),
      user: required(env, "POSTGRES_USER"),
      password: required(env, "POSTGRES_PASSWORD"),
      max: positiveInteger(env, "JOURNEY_PROCESSOR_POSTGRES_POOL_SIZE", 5),
    }),
    shutdownTimeoutMs: positiveInteger(env, "JOURNEY_PROCESSOR_SHUTDOWN_TIMEOUT_MS", 10_000),
  })
}
