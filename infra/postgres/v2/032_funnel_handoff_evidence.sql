BEGIN;

-- Additive replay evidence, stored in the same transaction as funnel effects.
-- NULL is historical/unavailable, never an inferred empty handoff.
ALTER TABLE funnel_event_applications
  ADD COLUMN IF NOT EXISTS handoff_updates JSONB
    CHECK (handoff_updates IS NULL OR jsonb_typeof(handoff_updates) = 'array'),
  ADD COLUMN IF NOT EXISTS handoff_late_conversions JSONB
    CHECK (handoff_late_conversions IS NULL OR jsonb_typeof(handoff_late_conversions) = 'array');

COMMIT;
