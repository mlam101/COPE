'use strict';
// Runs demo parsing + analysis off the UI thread. Keeps the parsed demo in
// memory so switching player is fast.
const { parentPort } = require('worker_threads');
const { loadDemo, speedTimeline } = require('../core/demo-loader');
const { sampleMatch } = require('../core/synthetic');
const { analyzePlayer } = require('../core/analyze');

let current = null; // { raw, tickSource, buffer, cache: Map }

function header(raw) {
  return { meta: raw.meta, players: raw.players, rounds: raw.rounds };
}

function timelineFor(steamid) {
  if (current.buffer) return speedTimeline(current.buffer, steamid, current.raw.meta.lastTick, 4);
  // synthetic: sample the tick source
  const ticks = [];
  for (let t = 0; t <= current.raw.meta.lastTick; t += 4) ticks.push(t);
  const m = current.tickSource(ticks, [steamid]);
  return ticks.map((t) => { const s = m.get(t).get(steamid); return [t, Math.round(Math.hypot(s.vx, s.vy)), s.alive ? 1 : 0, s.weapon, s.scoped ? 1 : 0]; });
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
        const analysis = analyzePlayer(current.raw, msg.steamid, current.tickSource, msg.options || {});
        analysis.timeline = timelineFor(msg.steamid);
        analysis.ms = Date.now() - t0;
        current.cache.set(msg.steamid, analysis);
      }
      reply({ ok: true, analysis: current.cache.get(msg.steamid) });
    }
  } catch (e) {
    reply({ ok: false, error: String(e && e.stack || e) });
  }
});
