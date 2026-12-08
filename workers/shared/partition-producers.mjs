import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

export function recoverPartitionError(error) {
  let cause = error;
  while (cause?.cause) cause = cause.cause;
  if (['INVALID_PRODUCER_EPOCH', 'INVALID_PRODUCER_ID_MAPPING', 'PRODUCER_FENCED'].includes(cause?.type) || [47, 49, 90].includes(cause?.code)) {
    const retry = new Error('Partition producer identity invalid; recreate and rejoin before replay');
    retry.retriable = true;
    return retry;
  }
  return error;
}

// Stable group/topic/partition identity fences the previous partition owner.
// Replica-specific IDs alone cannot provide that protection during rebalance.
export function partitionProducers(client, { consumerGroupId, transactionTimeoutMs, createPartitioner }) {
  const producers = new Map();
  const emitter = new EventEmitter();
  const connected = new Set();
  const discard = async key => {
    const producer = producers.get(key);
    producers.delete(key);
    connected.delete(key);
    await producer?.disconnect().catch(() => {});
  };
  const recover = recoverPartitionError;
  return {
    recover,
    async retainAssigned(assignment) {
      await Promise.all([...producers.keys()].filter(key => {
        const [, topic, partition] = JSON.parse(key);
        return !assignment?.[topic]?.includes(partition);
      }).map(discard));
      if ([...producers.keys()].every(k => connected.has(k))) emitter.emit('connect', {});
    },
    events: { CONNECT: 'connect', DISCONNECT: 'disconnect' },
    on: (event, callback) => emitter.on(event, callback),
    async connect() {}, // producers connect lazily after partition ownership
    async disconnect() {
      await Promise.allSettled([...producers.values()].map(p => p.disconnect()));
      producers.clear();
      connected.clear();
    },
    async transaction({ topic, partition }) {
      const key = JSON.stringify([consumerGroupId, topic, partition]);
      let producer = producers.get(key);
      if (!producer) {
        const id = createHash('sha256').update(key).digest('hex');
        producer = client.producer({ idempotent: true, maxInFlightRequests: 1,
          transactionalId: `funnelmetry-partition-${id}`,
          transactionTimeout: transactionTimeoutMs, createPartitioner });
        if (producer.events && producer.on) {
          producer.on(producer.events.DISCONNECT, () => {
            if (producers.get(key) !== producer) return;
            connected.delete(key); emitter.emit('disconnect', {});
          });
          producer.on(producer.events.CONNECT, () => {
            connected.add(key);
            if ([...producers.keys()].every(k => connected.has(k))) emitter.emit('connect', {});
          });
        }
        try { await producer.connect(); } catch (error) { await producer.disconnect().catch(() => {}); throw error; }
        producers.set(key, producer);
        connected.add(key);
        if ([...producers.keys()].every(k => connected.has(k))) emitter.emit('connect', {});
      }
      try {
        const transaction = await producer.transaction();
        return {
          send: args => transaction.send(args),
          sendOffsets: args => transaction.sendOffsets(args),
          commit: () => transaction.commit(),
          async abort() {
            try { await transaction.abort(); } finally { await discard(key); }
          },
        };
      } catch (error) { await discard(key); throw recover(error); }
    },
  };
}
