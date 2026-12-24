'use strict';
// node scripts/bench-import.cjs match.dem [player name] [source directory]
// Use a disposable cache. Each run uses a new analysis worker.
const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const [demo, name='donk', root='.'] = process.argv.slice(2);
const file = path.resolve(demo);
const version = require(path.resolve(root,'package.json')).version;
// Keep the native thread pool loaded across short-lived workers on Windows.
if (process.platform === 'win32' && process.arch === 'x64')
  require(path.resolve(root,'src/native/demoparser2.win32-x64-msvc.node'));
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(),'duellens-bench-'));
async function run(warm) {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now()-started);
  const worker = new Worker(path.resolve(root,'src/main/analysis-worker.js'), {
    workerData:{cacheDir,prepareTimelines:true,selection:new Int32Array(new SharedArrayBuffer(4))}
  });
  const result={version,map:path.basename(file),warm};
  try {
    await new Promise((resolve,reject)=>{
      worker.once('error',reject);
      worker.once('exit',code=>reject(Error('Early exit '+code)));
      let steamid;
      worker.on('message',m=>{
        try {
          if(m.error || m.preparation?.error) throw Error(m.error || m.preparation.error);
          if(m.id===1){
            result.headerMs=elapsed();
            result.engine=m.header.meta.shotEngine?.status;
            assert.equal(!!m.fromDisk,warm);
            steamid=m.header.players.find(p=>p.name.toLowerCase()===name.toLowerCase()).steamid;
            worker.postMessage({type:'firstPlayer',loadId:1,steamid});
          }
          if(m.preparedCurve && !result.firstMs) { result.firstMs=elapsed(); assert.equal(m.details.player.steamid,steamid); }
          if(m.preparation?.total && m.preparation.ready===m.preparation.total && !result.allMs){
            result.allMs=elapsed();
            result.players=m.preparation.total;
            worker.postMessage({id:2,type:'analyze',steamid});
          }
          if(m.id===2){
            result.duels=m.analysis.duels.length;
            if (!warm) result.nodePeakMiB=Math.round(process.resourceUsage().maxRSS/1024);
            resolve();
          }
        } catch(e){reject(e)}
      });
      worker.postMessage({type:'load',id:1,file,waitForCamera:true});
    });
    console.log(JSON.stringify(result));
  } finally {await worker.terminate()}
}
(async()=>{
  try {
    await run(false);
    for(let i=0;i<3;i++)await run(true);
  } finally {fs.rmSync(cacheDir,{recursive:true,force:true})}
})().catch(err=>{console.error(err);process.exitCode=1});
