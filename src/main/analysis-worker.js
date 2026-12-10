'use strict';
// Runs demo parsing + analysis off the UI thread. Keeps the parsed demo in
// memory so switching player is fast.
const { parentPort } = require('worker_threads');
const { loadDemo, speedTimeline, timelineRow, TIMELINE_EVERY } = require('../core/demo-loader');
const { sampleMatch } = require('../core/synthetic');
const { analyzePlayer } = require('../core/analyze');
const B = require('../core/batch');
const progress = (text, i, n) => parentPort.postMessage({ progress: { text, i, n } });

let current = null; // { raw, tickSource, buffer, cache: Map }

function header(raw) {
  return { meta: raw.meta, players: raw.players, rounds: raw.rounds };
}

function timelineFor(steamid) {
  if (current.buffer) return speedTimeline(current.buffer, steamid, current.raw.meta.lastTick, TIMELINE_EVERY, current.raw.meta.buttonsProp || null, current.raw.meta.tickrate || 64);
  // synthetic: sample the tick source
  const ticks = [];
  for (let t = 0; t <= current.raw.meta.lastTick; t += TIMELINE_EVERY) ticks.push(t);
  const m = current.tickSource(ticks, [steamid]);
  return ticks.map((t) => timelineRow(t, m.get(t) && m.get(t).get(steamid)));
}

// Position lookups at shot ticks are shared by every player's analysis.
function sharedTs() {
  if (!current.sharedTs) current.sharedTs = B.withSharedPositions(current.raw, current.tickSource);
  return current.sharedTs;
}

// All players, one per event-loop turn, so a player picked in the UI meanwhile
// is analyzed next instead of waiting for the whole batch. Results land in the cache.
async function analyzeAllStepwise(demo) {
  if (demo.all) return demo.all;
  if (demo.allPending) return demo.allPending;
  demo.allPending = (async () => {
    const players = demo.raw.players.filter((p) => demo.raw.fires.some((f) => f.steamid === p.steamid));
    const analyses = [];
    for (let i = 0; i < players.length; i++) {
      await new Promise((r) => setImmediate(r)); // let queued messages (a player pick) run first
      if (current !== demo) throw new Error('Another demo was loaded');
      const p = players[i];
      progress(`Analyzing all players: ${p.name} (${i + 1}/${players.length})…`, i, players.length);
      if (!demo.cache.has(p.steamid)) demo.cache.set(p.steamid, { ...analyzePlayer(demo.raw, p.steamid, sharedTs()), timeline: null });
      analyses.push(demo.cache.get(p.steamid));
    }
    demo.all = B.playerRows(analyses, { demo: demo.raw.meta.file });
    return demo.all;
  })();
  try { return await demo.allPending; } finally { demo.allPending = null; }
}

parentPort.on('message', (msg) => {
  const reply = (data) => parentPort.postMessage({ id: msg.id, ...data });
  try {
    if (msg.type === 'load') {
      const t0 = Date.now();
      current = { ...loadDemo(msg.file), cache: new Map() };
      reply({ ok: true, header: header(current.raw), ms: Date.now() - t0 });
    } else if (msg.type === 'sample') {
      current = { ...sampleMatch(), buffer: null, cache: new Map() };
      reply({ ok: true, header: header(current.raw) });
    } else if (msg.type === 'analyze') {
      if (!current) throw new Error('No demo loaded');
      if (!current.cache.has(msg.steamid)) {
        const t0 = Date.now();
        const analysis = analyzePlayer(current.raw, msg.steamid, sharedTs(), msg.options || {});
        analysis.timeline = timelineFor(msg.steamid);
        analysis.ms = Date.now() - t0;
        current.cache.set(msg.steamid, analysis);
      }
      const cached = current.cache.get(msg.steamid);
      if (!cached.timeline) cached.timeline = timelineFor(msg.steamid); // cached by analyzeAll without one
      reply({ ok: true, analysis: cached });
    } else if (msg.type === 'analyzeAll') {
      if (!current) throw new Error('No demo loaded');
      analyzeAllStepwise(current).then((rows) => reply({ ok: true, rows }), (e) => reply({ ok: false, error: String((e && e.message) || e) }));
    } else if (msg.type === 'batch') {
      // msg.files: [{ file, group }] - processed one by one, kept out of the interactive demo
      const items = [], demos = [];
      msg.files.forEach(({ file, group }, i) => {
        progress(`Batch ${i + 1}/${msg.files.length}: ${require('path').basename(file)}`, i, msg.files.length);
        try {
          const d = loadDemo(file);
          const analyses = B.analyzeAllPlayers(d.raw, d.tickSource);
          items.push({ file, group, analyses: analyses.map((a) => ({ player: a.player, summary: { counters: a.summary.counters } })) });
          demos.push({ file, group, map: d.raw.meta.map, ok: true, players: analyses.length });
        } catch (e) {
          demos.push({ file, group, ok: false, error: String(e.message || e) });
        }
      });
      if (msg.sample) {
        // synthetic demo groups so the batch view can be explored without demos
        const { sampleMatch } = require('../core/synthetic');
        [['sample · lvl 5', 3, 0.1], ['sample · lvl 10', 11, 0.5], ['sample · pro', 29, 0.9]].forEach(([group, seed, skill]) => {
          for (let k = 0; k < 2; k++) {
            const m = sampleMatch(seed + k, skill);
            items.push({ file: `synthetic-${seed + k}.dem`, group, analyses: B.analyzeAllPlayers(m.raw, m.tickSource) });
            demos.push({ file: `synthetic-${seed + k}.dem`, group, map: m.raw.meta.map, ok: true, synthetic: true });
          }
        });
      }
      reply({ ok: true, result: { ...B.aggregate(items), demos } });
    }
  } catch (e) {
    reply({ ok: false, error: String(e && e.stack || e) });
  }
});
