// Disposable local fixture only. No fault switch is added to production workers.
import http from 'node:http';
import {existsSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
if(process.env.FLEET_FIXTURE_ACK !== 'LOCAL_SYNTHETIC_ONLY') throw Error('Fixture only');
const original=http.createServer;
http.createServer=function(listener){
  return original.call(this,(req,res)=>{
    if(req.url === '/readyz' && existsSync('/tmp/fixture-not-ready')){
      res.writeHead(503,{'content-type':'application/json'});
      res.end(JSON.stringify({worker:process.env.RECOVERY_FIXTURE_WORKER,status:'DEGRADED',ready:false,scope:'local_kafka_runtime_flag'}));
    }else listener(req,res);
  });
};
syncBuiltinESMExports();
