# Recovery implementation — local review, 2026-11-27

Follow-up: [targeted multi-replica recovery, 2026-11-29](TARGETED_RECOVERY_LOCAL_REVIEW_2026-11-29.md)
extends the single-replica mode described here. This document records the earlier validation scope.

The deployed broker runner explicitly disables application recovery. Swarm
restart policy and worker liveness probes already exist. This local change adds
opt-in application recovery through the same scoped broker and persistent state
used for autoscaling; it does not change the VPS.

## Behavior

- Each of the seven allowlisted workers can set `recovery.enabled: true`.
  Enabling requires `evidence.recoveryTestRef` bound to the exact worker image,
  in addition to existing replay/drain/concurrency release evidence.
- Running task, alive HTTP endpoint, explicit readiness false for consecutive
  samples, stable Kafka group/offset observation, and a successful PostgreSQL
  `SELECT 1` for database workers are required. Unknown readiness/dependencies
  do not trigger a restart. Swarm remains responsible for dead tasks/liveness.
- Policy enforces startup grace, failure threshold, cooldown, attempt budget
  and latched circuit breaker. Actions reserve durable state before execution;
  an uncertain outcome stops the runner for review instead of retrying blindly.
- Broker rechecks current service/image/task/version, health, dependencies and
  identity before allowing a narrowly scoped force update. No arbitrary Docker
  RPC is exposed. API/UI/AI have no actuator or Docker access.
- Application recovery currently supports exactly one desired/running replica.
  Multiple replicas are observed but never force-updated as a group. Their dead
  tasks remain under Swarm restart policy. This is not general stall detection:
  a worker that continues claiming READY without processing needs separate
  progress/checkpoint evidence before it is safe to restart automatically.
- Acceptance of a Swarm update is distinct from recovery. Updating is allowed
  only in post-action acceptance checks; the next observation must see a
  different ready task with healthy dependencies for `RECOVERY_CONFIRMED`.

## Dashboard

Health/Recovery reads the per-worker controller snapshots, refreshes every 15s,
and displays disabled/enabled/unknown/stale/stopped/review states separately.
Policy thresholds and recovery-only history come from the read model. The old
completed-observation-only condition is removed. Ready workers are not counted
as proof that a recovery action succeeded.

## Activation and rollback (not executed)

Keep recovery disabled until the exact release image has its own reviewed fault
and replay evidence. Local fixture references must not certify a VPS image.
For an existing state file, stop the controller cleanly and preserve a backup.
Use `configureRecoveryState` or the host CLI:

    node tools/swarm-controllers/configure-recovery.mjs old.json new.json state.json

This migration only accepts a recovery enabled flag / recovery test reference
change, checks idle state and healthy drained runtime for enablement, preserves
attempt history/cooldown/audit, and resets consecutive failure observations.
It refuses active session locks, pending actions, unconfirmed replacement and
open circuit. Do not delete state or locks to bypass review. Fleet state files
must be migrated independently with their respective per-worker configs.
Disable through the same explicit migration; unresolved actions require review.
Image rollout and earlier seven-worker migration/partition requirements remain
separate. No new database migration is added by this recovery change.

## Verification scope

- Controller/autoscaler suite: 86 passing tests, including all seven worker
  policies, dependency refusal, cooldown, unknown readiness, broker guards,
  changed-task confirmation, and recovery configuration migration.
- Dashboard API: 229 passed, 6 existing DB-dependent tests skipped.
- Dashboard production build passed. Local Playwright fixture API exercised
  seven workers, policy/history tabs, details, enabled/disabled/stale rendering,
  desktop/mobile layouts with no JS errors or page overflow.
- Broker and controller Docker images built locally.
- Real local Swarm fault run passed; results reviewed on 2026-11-29 in
  `D:/KLTN/.tooling/recovery-swarm-report.json` and `recovery-swarm.log`.
  Swarm replaced the killed normalizer and processing reached 96 events.
  The controller replaced the journey worker after sustained readiness failure;
  a later probe of a different task recorded `RECOVERY_CONFIRMED`, with no
  pending action and recovery status HEALTHY. Processing reached 144 events;
  replaying all 144 did not inflate counts across the pipeline.
  Tested image: `funnelmetry-recovery-test@sha256:4527f7cf6c192afaedf25aae5d76e75d661b6930f85398ff1028da5844c0ff6e`.
  The readiness failure is a fixture-only HTTP override with real Kafka/PG,
  not a reproduced production consumer defect. No fault switch is introduced
  into production worker health code.

No GitHub push, VPS deployment, production fault injection, AI change, or claim
of node/stateful HA is included.
