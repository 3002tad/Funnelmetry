# Seven-worker autoscaling — local review

Status: implemented locally; **not committed/pushed or deployed to VPS**.
GitHub was fetched before implementation and local `main` fast-forwarded from
`04201bb` to `2aa002c` (two upstream knowledge/documentation commits).
Authority: DEC-129 and Master Specification §24.3.4; thresholds remain experimental.

## Implementation

The exact allowlist is canonical-normalizer, canonical-ledger-writer,
ingress-telemetry-writer, traffic-source-writer, journey-processor,
funnel-processor and kpi-projector. Kafka/PostgreSQL, Source Connector, CDC
workers and maturity scheduler are outside this change.

- `tools/swarm-controllers/fleet.example.json` contains seven separate policies.
  The existing single-worker config remains supported. Examples contain no
  release attestations and therefore cannot authorize scaling by themselves.
- One broker serializes requests and rechecks live capacity before each action.
  Fleet workers share one stack/headroom budget. Controller-side RPCs are queued
  so concurrent task probes do not conflict with the broker's single-flight rule.
- Each worker has its own fingerprint, audit, cooldown, pending-action latch and
  state file: `<state-base>.<service>.json`. The scale-only fleet runner never
  force-restarts a worker and stops on uncertain state instead of resetting it.
- Kafka input bindings and executable identity probes are fixed by worker
  contract. Ingress telemetry observes both receipts and outcomes, sums their
  lag/partition space, and rejects snapshots spanning a group rebalance.
- The six added workers support explicit or container-derived instance IDs.
  Swarm ID modes remain explicit by default; activation requires setting their
  reviewed `SWARM_*_ID_MODE` variables to `container`.
- Transactional workers use stable group/topic/partition producer IDs, discard
  producers after ownership loss/fencing, and recover through KafkaJS's retry
  loop. Shutdown disables automatic consumer restart. Readiness follows recovery.
- Journey locks cover not-yet-created evidence rows. Funnel serializes a
  journey's projection. KPI serializes first application of a trigger and locks
  overlapping instance sets in stable order. Locks are transaction-scoped;
  they do not merge identities or change the metric grain.
- Dashboard collector/API expose separate verified policy/audit/runtime data for
  each worker. The new seven-worker table and detail dialogs preserve unknown,
  stale and image-mismatch states. Existing long-range telemetry charts still
  describe canonical-normalizer; per-worker dialogs show their own recent audit.

## Required additive migration

Apply `infra/postgres/v2/032_funnel_handoff_evidence.sql` before starting the new
funnel image. Fresh bootstrap includes it. It adds two nullable JSONB columns to
`funnel_event_applications`, storing the exact update and late-conversion handoff
in the same transaction as the funnel effects.

This fixes a reproduced failure: PostgreSQL commits a funnel projection, Kafka
handoff is interrupted during rebalance, and replay previously returned an empty
update list. A downstream KPI could then miss an instance even at zero Kafka lag.
Replay now returns the persisted handoff, without applying the funnel twice.

Historical rows remain NULL; this change does not fabricate old handoff evidence
or rewrite historical facts. A replay that encounters such a row stops with an
explicit unavailable-evidence error. Rebuilding that historical range requires
a separately reviewed replay/rebuild plan. Keep the new columns when rolling
back code. Do not resume old funnel code with an undelivered new-version handoff.

## Local verification

Tests ran on Windows with Docker Desktop Linux containers. All data was synthetic,
inside disposable local Kafka/PostgreSQL/Swarm fixtures. No source Medusa writes,
GitHub push, GHCR publish or VPS changes were made in this task.

| Check | Result |
|---|---|
| Controller, autoscaler, shared safety, bootstrap tests | 88 passed |
| Swarm environment rendering and preflight | 38 passed |
| Seven worker suites and real Kafka/PostgreSQL integration | 126 passed, 0 skipped |
| Dashboard API suite | 227 passed, 6 existing database-dependent tests skipped |
| Dashboard production build | Passed |
| Broker/controller Docker images | Both built locally; module imports passed with network disabled |
| Playwright on local UI with API fixtures | Seven dialogs passed; no JS errors or horizontal overflow at 1440px/390px |
| Real local Swarm services | All seven explicitly scaled 1 → 2 → 1; readiness, group membership, unique identity and zero consumable lag verified at each stage |

Swarm data checks: 48 → 96 → 144 canonical events, journey events, funnel
instances, KPI facts, receipts, outcomes and traffic observations; 24 → 48 → 72
journeys. Replaying the same 144 raw events did not inflate database counts.
The separate in-process Kafka integration also checked concurrent writes and
replay. KPI fault injection killed the process after PostgreSQL commit and
verified replay retained revision=1, occurrence=1 and committed input offset=1.

Kafka rebalances emitted transient connection/fencing logs. The final acceptance
checks required catch-up and recovered readiness; these tests are correctness
checks, not a throughput benchmark or a claim of zero transient errors.

The Swarm fixture uses explicit service scaling to test real handoff/drain;
automatic policy decisions and broker guards are covered by controller tests.
It does not certify the eventual production image digests or VPS thresholds.
Test image: `funnelmetry-fleet-test@sha256:31f1b819b32f37d1382865b06012a420b5523391bfdeefc7c59293a61d43474f`.

Local evidence files (outside Git):

- `D:/KLTN/.tooling/fleet-swarm-report.json`
- `D:/KLTN/.tooling/fleet-integration-final.log`
- `D:/KLTN/.tooling/fleet-unit.log`
- `D:/KLTN/.tooling/fleet-api-final.log`
- `D:/KLTN/.tooling/fleet-ui/report.json` and `1440.png`, `390.png`

## Reproduce locally

From the repository root in PowerShell:

```powershell
docker compose -p funnelmetry-autoscale-local -f tools/swarm-controllers/fixtures/fleet-local.yml up -d --wait postgres kafka
docker compose -p funnelmetry-autoscale-local -f tools/swarm-controllers/fixtures/fleet-local.yml build tests
docker compose -p funnelmetry-autoscale-local -f tools/swarm-controllers/fixtures/fleet-local.yml run --rm tests node --test --test-force-exit tools/swarm-controllers/fixtures/fleet-pipeline.integration.test.mjs
$env:FLEET_FIXTURE_ACK = 'LOCAL_SYNTHETIC_ONLY'
$env:FLEET_FIXTURE_REPORT = 'D:/KLTN/.tooling/fleet-swarm-report.json'
node tools/swarm-controllers/fixtures/run-swarm-local.mjs
```

The Swarm driver requires Docker Desktop and no pre-existing Swarm services,
uses the fixed disposable stack `funnelmetry-fleet-local`, and removes its stack
after the test. If it initialized Swarm, it leaves that empty local Swarm again.
The Compose fixture remains available until explicitly stopped/removed.

## Rollout after user approval

1. Review and approve the local changes before commit/push or any VPS mutation.
   Build pinned release images through the normal pipeline. Local fixture
   evidence must not be relabeled as certification of different image digests.
2. Stop the old controller before a fleet-state handoff. Back up its config,
   state and audit. Preserve its exact normalizer config and matching state when
   copying to `state.json.canonical-normalizer.json`; do not initialize over it.
   A release/config change must use the existing reviewed migration/attestation
   workflow. Initialize only the six genuinely new state files. Existing locks,
   pending actions or circuit state require inspection, never blind deletion.
3. Apply migration 032, deploy compatible worker images and set container identity
   modes. Review replay/drain/concurrency evidence for each worker's exact image,
   service, group and input topics. The six new workers require these bindings
   in `evidence`; no attestation is prefilled in the example.
4. Re-measure Kafka partitions and VPS capacity. `partition-plan.mjs` produces a
   plan only. Based on the previously observed 2-partition raw topic and
   1-partition downstream topics, a max of 2 needs four increases: canonical,
   canonical.persisted, journey.resolved and funnel.updated. Ingress's two
   one-partition inputs already provide two assignment slots. Verify the actual
   inventory again; this task did not alter live partitions.
5. Before an approved partition change, pause acquisition, drain the entire
   affected chain, confirm no in-flight transactions, record offsets/backups and
   review ordering across old/new key partition assignments. Kafka partitions
   cannot be shrunk for rollback; a restore requires a reviewed versioned-topic
   replay strategy. Do not run topic expansion on an active pipeline silently.
6. Deploy the broker/controller fleet config with the existing private network,
   secret and socket boundaries. Review each worker's live preflight and keep
   controller replicas at zero until activation is approved. Broker alone has
   Docker access; dashboard/API/Agent do not.
7. Use the updated collector with `DASHBOARD_CONTROLLER_LIVE_SNAPSHOT_PATH`.
   Confirm all seven scopes/freshness states and policies after activation.

Replica limits, lag windows and cooldowns are configurable and remain
experimental until measured under the intended workload. The resource guard is
currently conservative single-node only; this does not claim multi-node HA.
