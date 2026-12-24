'use strict';
(function () {
  const cache = new WeakMap(), timings = new WeakMap();
  // Each record contains the demo tick, run length and prediction offset x256.
  function lead(analysis, tick) {
    if (!analysis?.prediction || !Number.isFinite(tick)) return null;
    if (!timings.has(analysis)) {
      const bytes = typeof Buffer === 'undefined' ?
        Uint8Array.from(atob(analysis.prediction), c => c.charCodeAt(0)) : Buffer.from(analysis.prediction,'base64');
      timings.set(analysis,new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength));
    }
    const view=timings.get(analysis);
    let lo=0, hi=Math.floor(view.byteLength/8);
    while (lo<hi) {
      const mid=(lo+hi)>>>1;
      if (view.getUint32(mid*8,true)<=tick) lo=mid+1; else hi=mid;
    }
    if (!lo) return null;
    const i=8*(lo-1);
    if (tick >= view.getUint32(i,true)+view.getUint16(i+4,true)) return null;
    return view.getUint16(i+6,true)/256 || null;
  }

  function viewTick(a,tick,sync) {
    if (tick==null || !sync?.trueView || !sync.netcon || sync.spectating!==a?.player?.steamid ||
        sync.gsiAge==null || sync.gsiAge>3000) return tick;
    const offset=lead(a,tick);
    if (!offset) return tick;
    const end=tick+offset;
    // Never cross a missing command (e.g. at death).
    for (let t=Math.floor(tick)+1;t<=end;t++) if (!lead(a,t)) return t-1;
    return end;
  }

  function braking(d,shot,rate) {
    const trace=d.speedTrace||[];
    // Detect a new opposing lateral input while still decelerating.
    for(let i=1;i<trace.length;i++) {
      const p=trace[i-1],q=trace[i];
      if(q.tick>shot.tick || q.tick<shot.tick-rate*0.15 || p.tick+1!==q.tick ||
         p.air || q.air || p.buttons==null || q.buttons==null || p.speed==null ||
         q.speed==null || q.speed>=p.speed || Math.abs(p.lat)<=shot.limit/2) continue;
      const edge=Number(q.buttons)&~Number(p.buttons);
      if(p.lat>0 ? (edge&1024)&&!(q.buttons&512) : (edge&512)&&!(q.buttons&1024)) return true;
    }
    return false;
  }

  function inspect(a) {
    if (!a) return {rows:[],deaths:[],openers:[]};
    if (cache.has(a)) return cache.get(a);
    const byTick=new Map(), deaths=[];
    for (const d of a.duels) {
      if (d.deathTick && d.enemy && d.enemy!==a.player.steamid)
        deaths.push({tick:d.deathTick,d,kinds:['death']});
      for (const s of d.shots) {
        const old=byTick.get(s.tick);
        if (!old || (!old.s.hit && s.hit)) byTick.set(s.tick,{d,s});
      }
    }
    const rows=[],openers=[];
    for (const f of a.fireMarks || []) {
      const {d,s}=byTick.get(f.tick)||{};
      const kinds=[];
      const opener=f.burstShot===1 && !!f.reportDuel && !!f.verdict && f.shotAccurate!=null;
      if (opener) {
        openers.push(f);
        if (!f.shotAccurate) kinds.push(f.verdict);
      }
      if (f.punchRemainingMs>0) kinds.push('punch');
      if (s && d.shots[0]===s && s.aimErrorDeg>=3 && !s.hit && !s.otherHit) kinds.push('aim');
      if (opener && f.verdict==='moving' && d && braking(d,f,a.tickrate||64)) kinds.push('counter');
      if (kinds.length) rows.push({tick:f.tick,f,s,d,kinds});
    }
    const result={rows,openers,deaths:deaths.sort((x,y)=>x.tick-y.tick)};
    cache.set(a,result);
    return result;
  }

  function queue(a,kind='errors') {
    const {rows,deaths}=inspect(a);
    if (kind==='death') return deaths;
    return rows.filter(r=>kind==='errors' ? r.f.burstShot===1 && r.f.reportDuel && r.f.shotAccurate===false : r.kinds.includes(kind));
  }

  function clip(a,kind,tick,rounds=[],lastTick=Infinity) {
    const row=queue(a,kind).find(r=>r.tick===tick);
    if (!row) return null;
    const r=rounds.find(r=>r.startTick<=tick && r.endTick>=tick);
    const pov=kind==='death', rate=a.tickrate||64;
    const start=Math.max(r?.startTick||0, tick-Math.round(rate*(pov?5:1.5)));
    const end=Math.min(lastTick,r?.endTick??Infinity,tick+Math.round(rate*(pov?1:0.5)));
    return end>start ? {start,end,tick,pov,player:a.player.steamid,target:pov?row.d.enemy:a.player.steamid} : null;
  }
  const coach={lead,viewTick,inspect,queue,clip};
  if (typeof module!=='undefined') module.exports=coach;
  else window.Coach=coach;
})();
