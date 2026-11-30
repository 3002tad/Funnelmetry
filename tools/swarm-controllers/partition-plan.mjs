// Pure planning only. Kafka partition count cannot be decreased as a rollback.
import { fleetConfigs } from './fleet.mjs';
import { inputTopics } from './workers.mjs';
export function planPartitions(fleet, inventory) {
  const configs = fleetConfigs(fleet), changes = new Map(), services = [];
  for (const c of configs) {
    const topics = inputTopics(c);
    if (topics.some(t => !Number.isSafeInteger(inventory[t]) || inventory[t] < 1)) throw Error('Verified topic inventory required');
    const currentCeiling = topics.reduce((n, t) => n + inventory[t], 0);
    services.push({ service: c.service, currentPartitionCeiling: currentCeiling, configuredMax: c.autoscale.maxReplicas });
    if (currentCeiling < c.autoscale.maxReplicas) {
      // Raise the first input only by the shortfall. Multiple topics share the
      // same KafkaJS round-robin assignment space; do not multiply blindly.
      const topic = topics[0], proposed = inventory[topic] + c.autoscale.maxReplicas - currentCeiling;
      changes.set(topic, Math.max(changes.get(topic) ?? 0, proposed));
    }
  }
  return { mode: 'PLAN_ONLY', services, changes: [...changes].map(([topic, partitions]) => ({
    topic, previousPartitions: inventory[topic], proposedPartitions: partitions,
  })), prerequisites: ['STOP_AND_DRAIN_UPSTREAM_AND_DOWNSTREAM', 'VERIFY_ZERO_CONSUMABLE_LAG_AND_NO_INFLIGHT_TRANSACTIONS',
    'RECORD_OFFSETS_AND_BACKUP', 'REVIEW_KEY_REPARTITION_ORDERING', 'EXACT_IMAGE_REPLAY_DRAIN_CONCURRENCY_ACCEPTANCE'],
    rollback: 'Replica bounds may be restored; partition count cannot shrink. Restore requires an explicitly reviewed versioned topic/replay plan.' };
}
