#!/usr/bin/env node
'use strict';
// node scripts/check-recovery.cjs match.dem ... > recovery.json
// Validate the projection against a second parser. No CSV or hit outcome
// is used as the label for the timing test.
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../src/core/shot-engine');
const dp = process.platform === 'win32' && process.arch === 'x64'
  ? require('../src/native/demoparser2.win32-x64-msvc.node') : require('@laihoe/demoparser2');

function audit(file) {
  const report = engine.readShots(file);
  if (!report.index) throw Error('Run npm run build:engine and supply a readable CS2 demo');
  const shots = report.rows;
  const first = shots.filter(r => engine.assessRecovery(r));
  const ticks = new Set();
  for (const r of first) for (let t = Math.max(0, r.tick - Math.round(+r.rate)); t <= +r.tick; t++) ticks.add(t);
  const props = ['Weapon.m_fAccuracyPenalty','Weapon.m_flRecoilIndex','is_airborne','is_scoped',
    'duck_amount','active_weapon_name','is_alive'];
  const raw = new Map(), buf = fs.readFileSync(file);
  const needed = [...ticks].sort((a,b) => a-b);
  for (let i=0; i<needed.length; i+=8192) {
    for (const x of dp.parseTicks(buf,props,needed.slice(i,i+8192))) raw.set(x.steamid+'|'+x.tick,x);
  }
  const fires = new Map(dp.parseEvent(buf,'fire_bullets',[],[]).map(x=>[x.user_steamid+'|'+x.tick,x]));
  const fired = new Set([...fires.keys(),...shots.map(r=>r.steamid+'|'+r.tick)]);
  const tests = [], checks = [];
  for (const r of first) {
    const a=engine.assessRecovery(r), get=t=>raw.get(r.steamid+'|'+t);
    const at=get(+r.tick), target=0.1*a.cost+1e-7;
    const event=fires.get(r.steamid+'|'+r.tick);
    const info={name:at?.name,weapon:r.weapon,tick:+r.tick};
    checks.push({...info,official:r.verdict,wait:a.ticks,measured:event?.inaccuracy,
      previous:get(r.tick-1)?.['Weapon.m_fAccuracyPenalty'],base:a.base,target,excess:a.excess});
    if (!at) continue;
    // Last uninterrupted ground segment before firing, at most one second.
    // Use a single starting point per opener, never the best-fitting one.
    const seq=[];
    for (let t=r.tick-1; t>=r.tick-Math.round(+r.rate); t--) {
      const x=get(t);
      if (!x || !x.is_alive || x.is_airborne || x.duck_amount!==at.duck_amount ||
          x.active_weapon_name!==at.active_weapon_name || x.is_scoped!==(r.scoped==='1') ||
          fired.has(r.steamid+'|'+t) || x['Weapon.m_fAccuracyPenalty']==null ||
          x['Weapon.m_flRecoilIndex']==null) break;
      seq.unshift(x);
    }
    const excess=x=>x['Weapon.m_fAccuracyPenalty']-a.base;
    if (seq.length<2 || excess(seq[0])<=target) continue;
    const from=seq[0].tick;
    let hold=0;
    for (let d=1; d<+r.cycle_ticks; d++) {
      if (fired.has(r.steamid+'|'+(from-d))) { hold=+r.cycle_ticks-d; break; }
    }
    const pred=engine.recoveryTicks(excess(seq[0]),target,{rate:+r.rate,index:seq[0]['Weapon.m_flRecoilIndex'],
      start:+r.start,end:+r.end,plain:+r.plain,final:+r.final,hold});
    const real=seq.findIndex(x=>excess(x)<=target);
    tests.push({...info,from,until:seq.at(-1).tick,pred,real:real<0?null:real,
      error:real<0 || pred==null ? null : pred-real,early:real<0 && pred!=null && pred<seq.length});
  }
  return {file:path.basename(file),shots:shots.length,checks,tests};
}
const files=process.argv.slice(2);
if (!files.length) throw Error('Supply at least one .dem file');
process.stdout.write(JSON.stringify(files.map(audit)));
