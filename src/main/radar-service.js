'use strict';
const { parentPort, isMainThread } = require('node:worker_threads');
const Worker = require('./reader-process');
const fs = require('node:fs');
const path = require('node:path');

// Position reads are independent of analysis and movement preparation. Cache
// hits from older versions lack altitude and exact ticks, so read the short
// interval directly. One native call covers both teams including their yaw.
function readPositions({ file, start, end, players }) {
  const count = end - start + 1;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) ||
      count <= 0 || count > 8192 || fs.statSync(file).size < 1024) return null;
  const dp = process.platform === 'win32' && process.arch === 'x64'
    ? require('../native/demoparser2.win32-x64-msvc.node') : require('@laihoe/demoparser2');
  const ticks = Array.from({length:count}, (_,i)=>start+i);
  const columns = dp.parseTicks(file,['X','Y','Z','yaw','team_num','is_alive'],ticks,null,true,true);
  const tracks = [];
  for (const {name,steamid} of players) {
    const c = columns?.[steamid];
    if (!c?.tick?.length) continue;
    // x, y, z, yaw, team. A zero team means no live position at this tick.
    const values = new Float32Array(count*5);
    let active = false;
    for (let i=0; i<c.tick.length; i++) {
      const j = (c.tick[i]-start)*5;
      if (j<0 || j>=values.length) continue;
      values[j+4]=0;
      if (!c.is_alive[i] || ![2,3].includes(c.team_num[i]) ||
          !Number.isFinite(c.X[i]) || !Number.isFinite(c.Y[i]) || !Number.isFinite(c.Z[i])) continue;
      values[j]=c.X[i]; values[j+1]=c.Y[i]; values[j+2]=c.Z[i];
      values[j+3]=c.yaw[i] ?? NaN; values[j+4]=c.team_num[i];
      active=true;
    }
    if (active) tracks.push({name,steamid,values});
  }
  return tracks.length ? {start,end,tracks} : null;
}

if (!isMainThread) {
  parentPort.on('message', job => {
    try {
      if (job.map || job.thumbnail) {
        const cfg = require('./gsi-config').findCs2CfgDir();
        const {loadPreview, loadOverview} = require('./radar-assets');
        const dir = cfg && path.dirname(cfg);
        parentPort.postMessage(job.thumbnail ? loadPreview(dir, job.thumbnail) : dir && loadOverview(dir, job.map));
      } else {
        const data = readPositions(job);
        parentPort.postMessage(data,data?.tracks.map(t=>t.values.buffer) || []);
      }
    } catch { parentPort.postMessage(null); }
  });
}

// Keep only the most recent request of each kind when skipping several
// duels. Obsolete requests resolve without changing the displayed map.
class RadarService {
  queue = new Map();
  request(job) {
    return new Promise(resolve => {
      const key = job.thumbnail ? 'preview/'+job.thumbnail : job.map ? 'map' : 'positions';
      this.queue.get(key)?.resolve(null);
      this.queue.set(key,{ job, resolve });
      this.pump();
    });
  }
  pump() {
    if (this.active || !this.queue.size) return;
    if (!this.worker) {
      const worker = this.worker = new Worker(__filename);
      worker.on('message', data => {
        if (worker!==this.worker) return;
        this.active.resolve(data);
        this.active=null;
        this.pump();
      });
      const stop=()=>{ if (this.worker===worker) this.close(); };
      worker.on('error', stop);
      worker.on('exit', stop);
    }
    const key=this.queue.keys().next().value;
    this.active=this.queue.get(key);
    this.queue.delete(key);
    this.worker.postMessage(this.active.job);
  }
  close() {
    this.active?.resolve(null);
    this.active=null;
    for (const pending of this.queue.values()) pending.resolve(null);
    this.queue.clear();
    this.worker?.terminate();
    this.worker=null;
  }
}
module.exports={RadarService,readPositions};
