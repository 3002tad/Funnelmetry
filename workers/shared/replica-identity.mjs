import { hostname } from 'node:os';

// Explicit IDs remain compatible for existing single-replica deployments.
// Swarm must retain Docker's default hostname in container mode.
export function replicaIdentity(env, prefix, containerHostname = hostname()) {
  const base = env[`${prefix}_INSTANCE_ID`]?.trim();
  if (!base) throw Error(`${prefix}_INSTANCE_ID is required`);
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(base)) throw Error(`${prefix}_INSTANCE_ID contains unsupported characters`);
  const mode = env[`${prefix}_INSTANCE_ID_MODE`] || 'explicit';
  if (!['explicit', 'container'].includes(mode)) throw Error(`Invalid ${prefix}_INSTANCE_ID_MODE`);
  if (mode === 'container' && !/^[a-f0-9]{12,64}$/.test(containerHostname)) {
    throw Error('Container identity requires a default Docker container-ID hostname');
  }
  return mode === 'container' ? `${base}-${containerHostname}` : base;
}
