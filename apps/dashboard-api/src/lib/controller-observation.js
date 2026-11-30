import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { SCALING_WORKERS } from './scaling-workers.js'

// Only validate the read model here. The API image does not contain the
// manager-side controller/actuator toolchain and must not import it.
function validateObservationPolicy(config) {
  const p = config?.autoscale
  const positive = value => Number.isSafeInteger(value) && value > 0
  const decimal = value => typeof value === 'string' && /^(0|[1-9]\d{0,30})$/.test(value)
  if (!SCALING_WORKERS.includes(config?.service) || typeof config.stack !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,100}$/.test(config.stack) || !p ||
      p.project !== config.stack || p.service !== config.service ||
      !positive(config.cpuHeadroomNano) || !positive(config.memoryHeadroomBytes) ||
      !positive(p.minReplicas) || !positive(p.maxReplicas) || p.minReplicas > p.maxReplicas || p.maxReplicas > 32 ||
      !decimal(p.upLag) || !decimal(p.downLag) ||
      ![p.upWindowMs, p.downWindowMs, p.cooldownMs, p.maxSampleAgeMs].every(positive) ||
      [p.upMemoryPercent, p.downMemoryPercent].some(value => value !== undefined &&
        (!Number.isFinite(value) || value < 0 || value > 100))) throw Error('invalid_policy')
}

async function boundedJson(path, limit) {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(limit + 1)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    if (bytesRead > limit) throw Error('oversized')
    return JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
  } finally { await file.close() }
}
export async function readControllerObservation(env = process.env, now = Date.now(), service = 'canonical-normalizer', suppliedSnapshot) {
  const unavailable = { status: 'UNVERIFIED', reason: 'CONTROLLER_STATE_NOT_CONNECTED', policy: null, history: [], series: [] }
  const live = !!env.DASHBOARD_CONTROLLER_LIVE_SNAPSHOT_PATH
  if (!live && !env.DASHBOARD_CONTROLLER_OBSERVATION_DIR) return unavailable
  try {
    const directory = env.DASHBOARD_CONTROLLER_OBSERVATION_DIR
    const document = live ? suppliedSnapshot ?? await boundedJson(env.DASHBOARD_CONTROLLER_LIVE_SNAPSHOT_PATH, 4194304) : null
    if (!SCALING_WORKERS.includes(service)) throw Error('invalid_service')
    if (document?.version === 2 && (!Array.isArray(document.workers) || document.workers.length > 7 ||
      new Set(document.workers.map(w => w.config?.service)).size !== document.workers.length)) throw Error('invalid_fleet')
    const snapshot = document?.version === 2 ? document.workers.find(w => w.config?.service === service) : document
    const [config, state, completion] = live ? [snapshot.config, snapshot.state, snapshot.completion] : await Promise.all([
      boundedJson(join(directory, 'config.json'), 32768), boundedJson(join(directory, 'state.json'), 262144),
      boundedJson(join(directory, 'status.json'), 16384),
    ])
    validateObservationPolicy(config)
    if (config.service !== service) throw Error('service_scope_mismatch')
    const fingerprint = createHash('sha256').update(JSON.stringify(config)).digest('hex')
    if (config.stack !== env.DASHBOARD_SCALING_STACK || state.version !== 1 || state.fingerprint !== fingerprint ||
      (!live && state.pending !== null) || !Array.isArray(state.audit) || state.audit.length > 200 || !state.audit.length ||
      (!live && state.audit.some(event => event.result !== 'OBSERVE_ONLY')) ||
      completion.scope?.stack !== config.stack || completion.scope?.service !== config.service ||
      !Number.isFinite(Date.parse(completion.checkedAt)) || Date.parse(completion.checkedAt) > now + 5000) throw Error('invalid')
    const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 10000
    const decimal = value => typeof value === 'string' && /^(0|[1-9]\d{0,30})$/.test(value)
    const safeCode = value => typeof value === 'string' && /^[A-Z_]{1,100}$/.test(value) ? value : null
    if (live && (typeof completion.enabled !== 'boolean' || !count(completion.running_replicas) || typeof completion.image_matches !== 'boolean')) throw Error('invalid_runtime')
    const history = state.audit.filter(event => !live || event.signal === 'kafka_lag' || event.service === config.service && event.reason).map(event => {
      if (!Number.isSafeInteger(event.at) || event.at < 0 || event.at > now + 5000 || !safeCode(event.reason)) throw Error('invalid_event')
      return { at: new Date(event.at).toISOString(), kind: event.signal === 'kafka_lag' ? 'AUTOSCALE' : 'RECOVERY',
        task_id: typeof event.taskId === 'string' && /^[a-z0-9]{20,64}$/.test(event.taskId) ? event.taskId : null,
        replaced_task_id: typeof event.replacedTaskId === 'string' && /^[a-z0-9]{20,64}$/.test(event.replacedTaskId) ? event.replacedTaskId : null,
        reason: safeCode(event.reason), result: live ? safeCode(event.result) ?? 'UNVERIFIED' : 'OBSERVE_ONLY', action: safeCode(event.action) ?? (event.desiredReplicas > event.previousReplicas ? 'SCALE_UP' : event.desiredReplicas < event.previousReplicas ? 'SCALE_DOWN' : 'HOLD'),
        previous_replicas: count(event.previousReplicas) ? event.previousReplicas : null,
        desired_replicas: count(event.desiredReplicas) ? event.desiredReplicas : null,
        consumable_lag: decimal(event.observedValue) ? event.observedValue : null,
        raw_offset_lag: decimal(event.rawOffsetLag) ? event.rawOffsetLag : null,
        memory_percent: Number.isFinite(event.observedMemoryPercent) && event.observedMemoryPercent >= 0 && event.observedMemoryPercent <= 100 ? event.observedMemoryPercent : null }
    })
    const series = history.filter(row => row.kind === 'AUTOSCALE').sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    const last = series.at(-1)
    if (!last || Date.parse(completion.checkedAt) < Date.parse(last.at)) throw Error('missing_observations')
    const p = config.autoscale
    const stale = live ? now - Date.parse(completion.checkedAt) > 90000 || now - Date.parse(last.at) > 90000 : now - Date.parse(last.at) > p.maxSampleAgeMs
    const liveStatus = stale ? 'STALE' : state.pending || state.recovery?.circuitOpen ? 'NEEDS_REVIEW' : !completion.image_matches ? 'IMAGE_MISMATCH' : completion.enabled && completion.running_replicas === 1 ? 'ACTIVE' : 'STOPPED'
    const worker = completion.worker
    const workerRuntime = live && !stale && worker && count(worker.desired_replicas) && count(worker.running_replicas)
      ? { desired_replicas: worker.desired_replicas, running_replicas: worker.running_replicas } : null
    return { service, worker_runtime: workerRuntime, status: live ? liveStatus : 'COMPLETED_OBSERVATION', mode: live ? 'AUTO_SCALE' : 'OBSERVE_ONLY', reason: null,
      checked_at: completion.checkedAt, last_observed_at: last.at, stale,
      recovery_status: safeCode(completion.recovery?.persistedStatus),
      recovery_mode: !live ? 'OBSERVE_ONLY' : liveStatus !== 'ACTIVE' ? liveStatus :
        config.recovery?.enabled !== true ? 'DISABLED' : state.capabilities?.recoveryApply === true &&
          (config.recovery.targeted !== true || state.capabilities?.targetedRecovery === true) ? 'AUTO_RECOVERY' : 'UNVERIFIED',
      recovery_policy: config.recovery && config.recovery.service === service &&
        ['failureThreshold','cooldownMs','windowMs','maxAttempts','startupGraceMs','maxSampleAgeMs'].every(k => Number.isSafeInteger(config.recovery[k]) && config.recovery[k] >= 0)
        ? { failure_threshold: config.recovery.failureThreshold, cooldown_ms: config.recovery.cooldownMs,
          window_ms: config.recovery.windowMs, max_attempts: config.recovery.maxAttempts,
          startup_grace_ms: config.recovery.startupGraceMs, single_replica_only: config.recovery.targeted !== true,
          strategy: config.recovery.targeted === true ? 'TARGETED_TASK' : 'SERVICE_FORCE_UPDATE' } : null,
      recovery_attempts: Array.isArray(state.recovery?.attempts) ? state.recovery.attempts.filter(t => Number.isSafeInteger(t) && t <= now && now - t < config.recovery.windowMs).length : null,
      policy: { scope: live ? 'VPS_LIVE_CONTROLLER' : 'LOCAL_OBSERVATION_TEST', min_replicas: p.minReplicas, max_replicas: p.maxReplicas,
        up_lag: p.upLag, down_lag: p.downLag, up_memory_percent: p.upMemoryPercent ?? null,
        down_memory_percent: p.downMemoryPercent ?? null, up_window_ms: p.upWindowMs, down_window_ms: p.downWindowMs,
        cooldown_ms: p.cooldownMs, cpu_headroom_nano: config.cpuHeadroomNano, memory_headroom_bytes: config.memoryHeadroomBytes },
      last_decision: last, history: history.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), series }
  } catch { return { ...unavailable, reason: 'CONTROLLER_OBSERVATION_INVALID_OR_UNAVAILABLE' } }
}

export async function readControllerFleet(env = process.env, now = Date.now()) {
  let snapshot
  if (env.DASHBOARD_CONTROLLER_LIVE_SNAPSHOT_PATH) {
    try { snapshot = await boundedJson(env.DASHBOARD_CONTROLLER_LIVE_SNAPSHOT_PATH, 4194304) }
    catch { return SCALING_WORKERS.map(service => ({ service, status: 'UNVERIFIED', policy: null, history: [], series: [] })) }
  }
  return Promise.all(SCALING_WORKERS.map(async service => ({
    ...await readControllerObservation(env, now, service, snapshot), service,
  })))
}
