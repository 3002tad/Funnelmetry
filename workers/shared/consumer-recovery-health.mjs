// KafkaJS may recover a transient crash internally. Reflect the confirmed rejoin
// in readiness, but never clear a terminal failure or a deliberate shutdown.
export function observeConsumerRecovery(consumer, isStarted, setHealthy, onError = () => {}) {
  let terminal = false;
  if (!consumer.events || typeof consumer.on !== 'function') return;
  if (consumer.events.CRASH) consumer.on(consumer.events.CRASH, ({ payload }) => {
    terminal = payload?.restart !== true;
    setHealthy(false);
    onError(payload?.error ?? new Error('Kafka consumer crashed'));
  });
  if (consumer.events.GROUP_JOIN) consumer.on(consumer.events.GROUP_JOIN, () => {
    if (isStarted() && !terminal) setHealthy(true);
  });
  for (const event of [consumer.events.REBALANCING, consumer.events.STOP, consumer.events.DISCONNECT]) {
    if (event) consumer.on(event, () => setHealthy(false));
  }
}
