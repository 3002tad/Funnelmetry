# Targeted recovery with autoscaling — local review

This extends the single-replica implementation documented on 2026-11-27.
No GitHub push or VPS deployment has been performed.

## Behavior

With `recovery.enabled: true` and `recovery.targeted: true`, a service can
recover one unhealthy task while retaining healthy peers and its desired replica
count. This is implemented for the existing seven-worker allowlist.

The controller chooses a deterministic task with explicit readiness false and
live HTTP, observes the failure threshold, checks dependencies and reserves the
action in durable state. The broker repeats scope, image, task set, service
version, readiness, identity, replay and dependency checks. The Docker adapter
resolves the exact local container from the verified task ID and stops only that
container (`docker stop --time 10`). It does not force-update the service.
Swarm must have restart condition `any` with unlimited restart attempts, so a
graceful exit results in a replacement. A stop may reach its timeout and terminate
the process; release-specific replay tests remain mandatory.

Autoscaling is held while replacement is pending and during its confirming
observation. Confirmation requires the old task to be absent, one new task READY,
the expected replica count, stable full Kafka membership, verified identities
and healthy dependencies. Another unhealthy peer can then be recovered serially;
autoscaling still cannot resume until all tasks are ready and its workload window
has passed. The service-wide recovery attempt budget and cooldown are preserved.
Replacement timeout (max of 60 seconds and recovery cooldown) latches a circuit
for operator review instead of issuing repeated stops.

The dashboard exposes strategy `TARGETED_TASK` versus the legacy
`SERVICE_FORCE_UPDATE`, plus old/new task IDs in recovery history. Enabled status
requires a fresh controller snapshot confirming the targeted capability.

## Local evidence

- 97 controller/autoscaler tests passed. All seven workers exercised simulated
  autoscale 1 -> 2, targeted recovery, pause while missing/rebalancing, confirmation
  and autoscale 2 -> 1. Other cases cover dependency outage, stale targets,
  missing evidence, replacement timeout, two unhealthy peers recovered serially,
  and configuration migration preserving budgets/cooldown.
- Real Docker Desktop Swarm: journey-processor at 2 replicas; a fixture-only
  readiness fault selected one task. Its healthy peer task ID stayed unchanged,
  desired replicas stayed 2, the replacement became READY and recovery was
  confirmed. All 144 fixture events remained accounted for after replay.
- Real autoscale then observed nonzero backlog 37 (HOLD), zero backlog
  (OBSERVATION_WINDOW), and sustained zero backlog (SCALE_DOWN). It returned to
  one ready replica; data verification still passed.
- API suite: 229 passed, 6 existing DB-dependent skips. Production web build and
  both controller/broker image builds passed. Playwright against local fixture
  API verified policy/history, task IDs, mixed controller modes and desktop/mobile
  layouts without page errors or page overflow.

Artifacts: `D:/KLTN/.tooling/targeted-swarm-report.json`, `targeted-swarm.log`,
`targeted-unit.log`, `targeted-api.log`, `targeted-web.log`,
`targeted-broker-build.log`, `targeted-controller-build.log`, `targeted-ui/`.
Real fixture: `tools/swarm-controllers/fixtures/run-targeted-recovery-local.mjs`.
Worker fixture image:
`funnelmetry-recovery-test@sha256:4527f7cf6c192afaedf25aae5d76e75d661b6930f85398ff1028da5844c0ff6e`.

## Activation requirements — not executed

Add `recovery.targeted: true` and
`evidence.multiReplicaRecoveryTestRef` only after reviewing fault/replay evidence
for the exact worker image. Existing `recoveryTestRef`, replay, drain and worker
concurrency evidence still apply. Test references in local fixtures do not
certify a production release.

Use the existing offline `configure-recovery.mjs` migration with the runner
stopped. It permits the targeted flag/test reference change, verifies healthy
drained runtime and Swarm restart policy, preserves action history and refuses
pending actions or an open circuit. Broker, runner and snapshot reader must be
rolled out compatibly. Do not erase state/session locks to bypass these checks.
Legacy single-replica recovery remains available when targeted mode is absent.

## Limits

The real fault was a controlled readiness response failure with real workers,
Kafka and PostgreSQL, not an arbitrary production crash. Real multi-replica
replacement was tested for journey-processor; other worker policies were covered
by deterministic tests, not seven separate real fault runs. This is not detection
of every silent stall while READY. Current Docker discovery/control is local to
the Swarm manager; remote-node recovery and node/stateful HA are not established.
Dependency failure, unstable group or unknown health remain no-restart conditions.
