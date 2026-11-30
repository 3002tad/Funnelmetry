// Host-only collector: API receives an atomic snapshot, never Docker access.
import { execFileSync } from 'node:child_process'
import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { SCALING_WORKERS } from '../src/lib/scaling-workers.js'
const [controlStack, targetStack, out] = process.argv.slice(2)
if (![controlStack, targetStack].every(x => /^[a-z0-9][a-z0-9_-]+$/.test(x || '')) || !out) throw Error('Explicit stacks and output required')
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 15000, maxBuffer: 4194304 }).trim()
const controller = `${controlStack}_swarm-scale-controller`
const ids = docker('ps', '--filter', `label=com.docker.swarm.service.name=${controller}`, '--format', '{{.ID}}').split('\n').filter(Boolean)
if (ids.length !== 1) throw Error('Controller not running; previous snapshot will expire')
const read = `const fs=require('fs');
const config=JSON.parse(fs.readFileSync('/run/config/controller.json'));
const allow=${JSON.stringify(SCALING_WORKERS)};
const configs=config.version===2?config.workers:[config];
if(!Array.isArray(configs)||!configs.length||configs.length>7||configs.some(c=>!allow.includes(c.service))||new Set(configs.map(c=>c.service)).size!==configs.length)throw Error('Invalid fleet');
console.log(JSON.stringify({version:config.version===2?2:1,workers:configs.map(c=>({config:c,state:JSON.parse(fs.readFileSync(config.version===2?'/state/state.json.'+c.service+'.json':'/state/state.json'))}))}));`
const data = JSON.parse(docker('exec', ids[0], 'node', '-e', read))
const enabled = JSON.parse(docker('service', 'inspect', controller, '--format', '{{json .Spec.TaskTemplate.ContainerSpec.Env}}')).includes('SWARM_CONTROLLER_APPLY=reviewed-live-autoscale')
for (const worker of data.workers) {
  const c = worker.config
  if (c.stack !== targetStack || !SCALING_WORKERS.includes(c.service)) throw Error('Scope mismatch')
  const name = `${targetStack}_${c.service}`
  const value = JSON.parse(docker('service', 'inspect', name, '--format', '{"image":{{json .Spec.TaskTemplate.ContainerSpec.Image}},"desired":{{json .Spec.Mode.Replicated.Replicas}}}'))
  const running = docker('ps', '--filter', `label=com.docker.swarm.service.name=${name}`, '--filter', 'status=running', '--format', '{{.ID}}').split('\n').filter(Boolean).length
  worker.completion = { scope: { stack: targetStack, service: c.service }, checkedAt: new Date().toISOString(), enabled, running_replicas: ids.length, image_matches: value.image === c.image,
    worker: { running_replicas: running, desired_replicas: value.desired }, recovery: { persistedStatus: worker.state.recovery?.status } }
}
const snapshot = data.version === 2 ? data : data.workers[0]
mkdirSync(dirname(out), { recursive: true })
writeFileSync(`${out}.tmp`, JSON.stringify(snapshot), { mode: 0o644 })
renameSync(`${out}.tmp`, out)
