// Read-only API contract; never import manager-side actuator modules here.
export const SCALING_WORKERS = Object.freeze([
  'canonical-normalizer', 'canonical-ledger-writer', 'ingress-telemetry-writer',
  'traffic-source-writer', 'journey-processor', 'funnel-processor', 'kpi-projector',
])
