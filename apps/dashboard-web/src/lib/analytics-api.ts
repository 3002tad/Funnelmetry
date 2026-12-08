import { dateWindow, VIETNAM_OFFSET_MINUTES } from "./date-range"
import { analyticsSourceId, apiRequest, ApiError } from "./api"

export type QualityStatus = "PROVISIONAL" | "RECONCILING" | "RECONCILED" | "DEGRADED"
export type OutcomeStatus = "IN_PROGRESS" | "CONVERTED" | "DROPPED" | "TERMINATED" | "INVALID"

export type ProfileTotal = {
  funnel_profile_id: string
  profile_version: string
  display_name: string
  entrants: number
  observed_converted: number
  pending: number
  dropped: number
  terminated: number
  invalid: number
  eligible_matured: number
  matured_converted: number
  finalized_dropped: number
  late_conversions: number
  too_late_for_final_cohort: number
  after_horizon: number
  late_conversion_rate: number | null
  final_end_to_end_rate: number | null
  final_dropoff_rate: number | null
  provisional: number
  reconciling: number
  reconciled: number
  degraded: number
  observed_end_to_end_rate: number | null
  first_entry_at: string | null
  last_entry_at: string | null
}

export type LateConversionSummary = {
  late_conversion_id: string
  conversion_event_id: string
  arrival_class: "TOO_LATE_FOR_FINAL_COHORT" | "AFTER_HORIZON"
  conversion_occurred_at: string
  conversion_ingested_at: string
  link_method: string
  link_confidence: "STRONG"
  matched_entity_type: "CART" | "CHECKOUT" | "ORDER" | "PAYMENT"
  detected_at: string
}

export type OverviewResponse = {
  source_id: string
  cohort: { basis: "entry_at"; from: string | null; to: string | null }
  metric_state: "OBSERVED"
  profiles: ProfileTotal[]
}

export type FunnelResponse = {
  source_id: string
  cohort: OverviewResponse["cohort"]
  metric_state: "OBSERVED"
  profile: {
    funnel_profile_id: string
    profile_version: string
    display_name: string
    subject_scope: string
    entry_event_type: string
    conversion_horizon_seconds: number | null
    late_arrival_grace_seconds: number | null
    published_at: string
    // Optional while older API deployments do not expose activation state.
    disabled_at?: string | null
  }
  totals: ProfileTotal
  steps: Array<{
    step_index: number
    step_id: string
    event_type: string
    event_class: string
    entrants: number
    reached: number
    observed_reach_rate: number | null
  }>
}

export type ReferenceCdcFunnelCandidateResponse = {
  status: 'SHADOW_CURRENT_STATE' | 'CURRENT_STATE_READY'
  contract_id: 'reference.medusa.order_recorded_state.v2'
  source_id: string
  coverage_epoch_id: string
  historical_gap_status: 'INCOMPLETE'
  profile_status: 'UNPUBLISHED' | 'ACTIVE'
  profile_id?: string
  profile_version?: string
  metric_id?: string
  metric_version?: string
  unit?: 'journeys'
  terminal_mode?: 'RETRACTABLE_CURRENT_STATE'
  linkage?: {contract_id:string;linked_entry_journeys:number;ambiguous_carts:number;entries_without_cart_context:number;grain:string[];note:string}
  cohort: { basis: 'entry_at'; activation_at: string; from: string | null; to: string | null }
  quality_valid_until: string
  totals: {
    entrants: number
    item_added: number
    checkout_started: number
    currently_recorded_journeys: number
    current_state_reach_rate: number | null
  }
}

export type JourneyListItem = {
  journey_id: string
  status: string
  first_event_at: string
  last_event_at: string
  event_count: number
  entity_type_count: number
  funnel_instances: Array<{
    funnel_instance_id: string
    funnel_profile_id: string
    profile_version: string
    outcome_status: OutcomeStatus
    quality_status: QualityStatus
    entry_at: string
    converted_at: string | null
    has_late_conversion: boolean
  }>
}

export type JourneyDetail = {
  journey_id: string
  source_id: string
  status: string
  first_event_at: string
  last_event_at: string
  event_count: number
  events: Array<{
    canonical_event_id: string
    event_type: string
    event_class: string
    occurred_at: string
    quality: { time_basis?: string; authoritative_event_time?: boolean }
    link_method: string
    link_confidence: string
  }>
  evidence_summary: Array<{
    entity_type: string
    link_method: string
    link_confidence: string
    evidence_count: number
  }>
  funnel_instances: Array<{
    funnel_instance_id: string
    funnel_profile_id: string
    profile_version: string
    outcome_status: OutcomeStatus
    quality_status: QualityStatus
    entry_at: string
    converted_at: string | null
    late_conversion: LateConversionSummary | null
    steps: Array<{ step_index: number; step_id: string; event_type: string; sequence_status: string }>
  }>
}

export type CanonicalEventItem = {
  business_details?: {
    query_normalized?: string
    product_reference?: { title: string; snapshot_id: string; observed_at: string; provider: string } | null
    total_amount?: string; amount_unit?: 'major'; amount_semantics?: string
    product_id?: string; variant_id?: string; cart_id?: string; order_id?: string; line_item_id?: string
    quantity?: number; unit_price_minor?: number; total_minor?: number; currency_code?: string
    items?: Array<{ product_id?: string; variant_id?: string; quantity?: number; unit_price_minor?: number; unit_price_amount?: string; product_reference?: { title: string; snapshot_id: string; observed_at: string; provider: string } | null }>
    items_truncated?: boolean
  } | null
  canonical_event_id: string
  event_type: string
  event_class: "BEHAVIOR_INTENT" | "CLIENT_OBSERVATION" | "BUSINESS_FACT"
  occurred_at: string
  produced_at: string | null
  ingested_at: string
  normalized_at: string
  persisted_at: string
  canonical_schema_version: string
  mapping_version: string
  aggregate_type: string | null
  time_basis: "source_occurred" | "source_produced" | "ingress_fallback"
  authoritative_event_time: boolean
  journey_id: string | null
  link_method: string | null
  link_confidence: string | null
}

export type DataHealthResponse = {
  source_id: string
  observation_window: { basis: "persisted_at"; from: string | null; to: string | null }
  ingress_window: { basis: "received_at"; from: string | null; to: string | null }
  projection_window: { basis: "entry_at"; from: string | null; to: string | null }
  reconciliation_window: { basis: "coverage_end_at"; from: string | null; to: string | null }
  canonicalization: {
    accepted_events: number
    terminal_outcomes: number
    terminal_outcome_rate: number | null
    normalized: number
    unsupported: number
    quarantined: number
    canonicalization_latency_p50_ms: number | null
    canonicalization_latency_p95_ms: number | null
    first_received_at: string | null
    last_received_at: string | null
    last_processed_at: string | null
  }
  canonical: {
    events: number
    behavior_intent: number
    client_observation: number
    business_fact: number
    authoritative_event_time: number
    authoritative_event_time_rate: number | null
    source_produced_time: number
    ingress_fallback_time: number
    normalization_latency_p50_ms: number | null
    normalization_latency_p95_ms: number | null
    canonical_persistence_latency_p95_ms: number | null
    first_persisted_at: string | null
    last_persisted_at: string | null
  }
  hourly: Array<{ bucket_start: string; canonical_events: number; non_authoritative_time: number }>
  projection_quality: {
    funnel_instances: number
    provisional: number
    reconciling: number
    reconciled: number
    degraded: number
  }
  reconciliation: {
    snapshots: number
    provisional: number
    reconciling: number
    reconciled: number
    degraded: number
    comparisons: number
    record_level_comparisons: number
    source_count: number
    analytics_count: number
    source_denominator_empty: boolean
    analytics_denominator_empty: boolean
    missing_count: number
    phantom_count: number
    state_mismatch_count: number
    amount_mismatch_count: number
    missing_rate: number | null
    phantom_rate: number | null
    state_mismatch_rate: number | null
    last_compared_at: string | null
    latest_comparison: null | {
      snapshot_id: string
      entity_type: string
      observed_at: string
      window_state: "RECONCILING" | "RECONCILED" | "DEGRADED"
      limitation_reason: "SNAPSHOT_INCOMPLETE" | "AGGREGATE_ONLY" | null
      revenue_deviation: Array<{
        currency: string
        source_amount: string
        analytics_amount: string
        absolute_deviation: string
        deviation_rate: string | null
        denominator_empty: boolean
      }>
    }
    repairs: number
    verified_repairs: number
    attempted_corrections: number
    successful_corrections: number
    repair_denominator_empty: boolean
    repair_success_rate: number | null
    last_repaired_at: string | null
    last_verified_at: string | null
    quality_gate: {
      state: "UNAVAILABLE" | "PROVISIONAL" | "RECONCILING" | "RECONCILED" | "DEGRADED"
      eligible_for_authoritative_business_analysis: boolean
      eligible_window_count: number
      ineligible_window_count: number
      reasons: Array<"NO_RECONCILIATION_EVIDENCE" | "PROVISIONAL_WINDOW" | "UNRESOLVED_DISCREPANCY" | "DEGRADED_WINDOW">
    }
  }
  unavailable_metrics: string[]
}

function cohortFromRange(range: string) {
  const days = range === "Last 7 days" ? 7 : range === "Last 90 days" ? 90 : 30
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

function scopeParams(range?: string, offsetMinutes = 0) {
  const params = new URLSearchParams({ source_id: analyticsSourceId })
  if (range) { const window = dateWindow(range, offsetMinutes); params.set("from", window.from); params.set("to", window.to) }
  return params
}

export function fetchV2Overview(range: string, signal?: AbortSignal) {
  return apiRequest<OverviewResponse>(`/api/v2/analytics/overview?${scopeParams(range)}`, { signal })
}

export function fetchV2Funnel(profileId: string, version: string, range: string, signal?: AbortSignal) {
  const params = scopeParams(range)
  params.set("profile_version", version)
  return apiRequest<FunnelResponse>(`/api/v2/analytics/funnels/${encodeURIComponent(profileId)}?${params}`, { signal })
}

export function fetchReferenceCdcFunnelCandidate(range: string) {
  return apiRequest<ReferenceCdcFunnelCandidateResponse>(
    `/api/v2/analytics/reference-cdc-funnel-candidate?${scopeParams(range)}`,
  )
}

export async function fetchReferenceCdcCurrentState(range: string, signal?: AbortSignal) {
    return apiRequest<ReferenceCdcFunnelCandidateResponse>(
      `/api/v2/analytics/reference-cdc-current-state?${scopeParams(range)}`,
      {signal},
    )
}

export async function fetchV2Journeys(limit = 50) {
  const params = scopeParams()
  params.set("limit", String(limit))
  const response = await apiRequest<{ source_id: string; limit: number; journeys: JourneyListItem[] }>(
    `/api/v2/analytics/journeys?${params}`,
  )
  return response.journeys
}

export function fetchV2Journey(journeyId: string) {
  return apiRequest<JourneyDetail>(
    `/api/v2/analytics/journeys/${encodeURIComponent(journeyId)}?${scopeParams()}`,
  )
}

export async function fetchV2Events(range: string, eventClass?: string, signal?: AbortSignal) {
  const params = scopeParams(range, VIETNAM_OFFSET_MINUTES)
  params.set("limit", "200")
  if (eventClass) params.set("event_class", eventClass)
  const response = await apiRequest<{
    source_id: string
    window: { basis: "occurred_at"; from: string | null; to: string | null }
    limit: number
    events: CanonicalEventItem[]
  }>(`/api/v2/analytics/events?${params}`, { signal })
  return response.events
}

export function fetchV2DataHealth(range: string, signal?: AbortSignal) {
  return apiRequest<DataHealthResponse>(`/api/v2/analytics/data-health?${scopeParams(range)}`, { signal })
}
