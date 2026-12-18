'use strict';
const versions = require('../core/weapon-versions');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadDemo, movementColumns } = require('../core/demo-loader');
const { analyzePlayer, DEFAULTS } = require('../core/analyze');
const { movementReader, packMovement } = require('../core/movement-samples');
const { events } = require('../core/goals');
const review = require('../core/review');
const { AnalysisCache } = require('./analysis-cache');
const read = require('./review-worker');
const cache = require('./review-cache');
const dp = process.platform === 'win32' && process.arch === 'x64'
  ? require('../native/demoparser2.win32-x64-msvc.node') : require('@laihoe/demoparser2');

function loadGoals(file) {
  const buffer = fs.readFileSync(file);
  let all;
  try {
    all = dp.parseEvents(buffer, [
      'round_start','round_freeze_end','round_end','bomb_planted',
      'weapon_fire','player_death','player_hurt','grenade_thrown','player_blind',
      'hegrenade_detonate','flashbang_detonate','inferno_startburn','inferno_expire',
      'inferno_extinguish','smokegrenade_detonate','smokegrenade_expired','decoy_started',
    ], ['team_num'], ['total_rounds_played','is_warmup_period']);
    if (!all.some(e=>e.event_name==='round_freeze_end' && e.total_rounds_played != null)) all = null;
  } catch { /* Older demos may require individual event reads. */ }
  return { ...loadDemo(file,buffer,all), goalOnly:true, events:all };
}

// The index already contains duel timing, angles and outcomes. Only restore
// the four legacy fields below. Shot attribution needs all players at each
// shot, but braking needs only the short run-up immediately before firing.
function shotDetails({ raw, buffer, tickSource }, ids) {
  const { tickrate, buttonsProp } = raw.meta;
  const times = [...new Set(raw.fires.map(f=>f.tick))].sort((a,b)=>a-b);
  const frames = tickSource(times, null);
  const wanted = new Set();
  const before = Math.round(DEFAULTS.counterStrafeLookbackSec * tickrate) + 2;
  for (const f of raw.fires) {
    if (!ids.includes(f.steamid)) continue;
    for (let t = Math.max(0, f.tick-before); t<=f.tick; t++) wanted.add(t);
  }
  const ticks = [...wanted].sort((a,b)=>a-b);
  const samples = new Map();
  const group = Math.max(1,Math.floor(600000 / Math.max(1,ticks.length)));
  for (let i=0; ticks.length && i<ids.length; i+=group) {
    const part = ids.slice(i,i+group);
    const cols = movementColumns(buffer,part,ticks,buttonsProp);
    for (const id of part) {
      if (cols[id]?.tick?.length)
        samples.set(id,movementReader(packMovement(cols[id],buttonsProp),tickrate));
    }
  }
  const source = (_, players) => {
    if (!players) return frames;
    const reader = samples.get(players[0]);
    return {get:t=>wanted.has(t) ? {get:id=>id===players[0] ? reader?.at(t) : undefined} : undefined};
  };
  return Object.fromEntries(ids.map(id=>[id,analyzePlayer(raw,id,source)]));
}

function enrich({ file, data, cacheDir, weaponBank }, progress = () => {}) {
  if (weaponBank) versions.install(weaponBank);
  progress('read');
  const st = fs.statSync(file);
  const resume = createHash('sha256').update(JSON.stringify([path.resolve(file),st.size,st.mtimeMs])).digest('hex');
  let loaded;
  let match = cache.read(path.join(path.dirname(cacheDir),'match-v1'),resume);
  if (!match?.smokeShots || match.key !== data.key) {
    loaded = loadGoals(file);
    progress('team');
    match = read(file,null,loaded);
  }
  if (match.key !== data.key) throw Error('Recording changed');
  const extras = events(match, review);
  const legacy = data.players.filter(p => p.duels.some(d => d.shots == null));
  if (legacy.length) {
    progress('shots');
    const saved = new AnalysisCache(cacheDir).read(file)?.players ?? {};
    const missing = legacy.map(p=>p.steamid).filter(id=>!saved[id]?.duels);
    const restored = missing.length ? shotDetails(loaded ?? loadGoals(file), missing) : {};
    progress('combine');
    for (const p of legacy) {
      const after = (restored[p.steamid] ?? saved[p.steamid]).duels.map(d=>review.compact(d));
      for (const d of p.duels) {
        const updated = after.find(x => x.t === d.t && x.r === d.r && x.enemy === d.enemy);
        if (!updated) continue;
        const { shots, hits, heads, move } = updated;
        Object.assign(d, { shots, hits, heads, move });
      }
    }
  }
  for (const p of data.players) p.events = extras[p.steamid] ?? [];
  return data;
}
if (process.parentPort) {
  const send = message => process.parentPort.postMessage(message);
  process.parentPort.once('message', ({ data }) => send(enrich(data, stage => send({stage}))));
} else if (require.main === module) {
  process.once('message', input => process.send(enrich(input)));
}
module.exports = { loadGoals, shotDetails, enrich };
