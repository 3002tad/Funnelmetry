import { createHash } from 'node:crypto';

// Transaction-scoped locks cover entities before their first row exists.
// Sort the actual signed bigint lock IDs to prevent cycles across overlapping
// sets. Hash collisions only serialize unrelated work; they never merge facts.
export function transactionLockIds(keys) {
  return [...new Set(keys.map(key => createHash('sha256').update(JSON.stringify(key))
    .digest().readBigInt64BE().toString()))].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
}
export async function lockTransactionKeys(client, keys) {
  for (const id of transactionLockIds(keys)) {
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [id]);
  }
}
