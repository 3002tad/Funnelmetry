// Offline operator command. Stop the runner first; never reset its state file.
import {readFile} from 'node:fs/promises';
import {configureRecoveryState} from './controller.mjs';
import {dockerClient} from './docker.mjs';
try{
  const [oldPath,newPath,statePath]=process.argv.slice(2);
  if(process.argv.length!==5)throw Error('Expected old-config new-config state');
  const oldConfig=JSON.parse(await readFile(oldPath,'utf8')),newConfig=JSON.parse(await readFile(newPath,'utf8'));
  console.log(JSON.stringify(await configureRecoveryState(oldConfig,newConfig,statePath,dockerClient(newConfig))));
}catch{console.error('Recovery configuration refused; inspect state and runtime without resetting history.');process.exitCode=1}
