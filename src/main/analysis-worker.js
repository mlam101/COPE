'use strict';
// Runs demo parsing + analysis off the UI thread. Keeps the parsed demo in
// memory so switching player is fast, and saves results to disk
// (analysis-cache.js) so a demo opened again later is instant.
const { parentPort, workerData } = require('worker_threads');
const path = require('path');
const { loadDemo, speedTimeline, TIMELINE_EVERY } = require('../core/demo-loader');
const { analyzePlayer } = require('../core/analyze');
const B = require('../core/batch');
const { AnalysisCache } = require('./analysis-cache');
const progress = (text, i, n) => parentPort.postMessage({ progress: { text, i, n } });
const disk = workerData && workerData.cacheDir ? new AnalysisCache(workerData.cacheDir) : null;

// { file, header, raw?, tickSource?, buffer?, cache: Map, all, fromDisk }
// raw/tickSource/buffer are null for a demo restored from disk until something needs a re-parse.
let current = null;

function header(raw) {
  return { meta: raw.meta, players: raw.players, rounds: raw.rounds };
}

function ensureParsed(demo) {
  if (demo.raw) return;
  progress(`Parsing ${path.basename(demo.file)}…`, 0, 1);
  const d = loadDemo(demo.file);
  Object.assign(demo, { raw: d.raw, tickSource: d.tickSource, buffer: d.buffer });
}

function timelineFor(demo, steamid) {
  ensureParsed(demo);
  return speedTimeline(demo.buffer, steamid, demo.raw.meta.lastTick, TIMELINE_EVERY, demo.raw.meta.buttonsProp || null, demo.raw.meta.tickrate || 64);
}

// Position lookups at shot ticks are shared by every player's analysis.
function sharedTs(demo) {
  ensureParsed(demo);
  if (!demo.sharedTs) demo.sharedTs = B.withSharedPositions(demo.raw, demo.tickSource);
  return demo.sharedTs;
}

// Save soon after a change; several changes in a row are written once.
function scheduleSave(demo) {
  if (!disk) return;
  clearTimeout(demo.saveTimer);
  demo.saveTimer = setTimeout(() => saveNow(demo), 400);
}
function saveNow(demo) {
  if (!disk) return;
  clearTimeout(demo.saveTimer); demo.saveTimer = null;
  disk.write(demo.file, { header: demo.header, players: Object.fromEntries(demo.cache), all: demo.all || null });
}

function playersWithShots(raw) {
  return raw.players.filter((p) => raw.fires.some((f) => f.steamid === p.steamid));
}

// All players, one per event-loop turn, so a player picked in the UI meanwhile
// is analyzed next instead of waiting for the whole batch. Results land in the cache.
async function analyzeAllStepwise(demo) {
  if (demo.all) return demo.all;
  if (demo.allPending) return demo.allPending;
  demo.allPending = (async () => {
    ensureParsed(demo);
    const players = playersWithShots(demo.raw);
    const analyses = [];
    for (let i = 0; i < players.length; i++) {
      await new Promise((r) => setImmediate(r)); // let queued messages (a player pick) run first
      if (current !== demo) throw new Error('Another demo was loaded');
      const p = players[i];
      progress(`Analyzing all players: ${p.name} (${i + 1}/${players.length})…`, i, players.length);
      if (!demo.cache.has(p.steamid)) demo.cache.set(p.steamid, { ...analyzePlayer(demo.raw, p.steamid, sharedTs(demo)), timeline: null });
      analyses.push(demo.cache.get(p.steamid));
    }
    demo.all = B.playerRows(analyses, { demo: demo.header.meta.file });
    scheduleSave(demo);
    return demo.all;
  })();
  try { return await demo.allPending; } finally { demo.allPending = null; }
}

function openDemo(file) {
  if (current && current.saveTimer) saveNow(current);
  const saved = disk && disk.read(file);
  if (saved && saved.header) {
    return { file, header: saved.header, raw: null, cache: new Map(Object.entries(saved.players || {})), all: saved.all || null, fromDisk: true };
  }
  const d = loadDemo(file);
  const demo = { file, header: header(d.raw), raw: d.raw, tickSource: d.tickSource, buffer: d.buffer, cache: new Map(), all: null, fromDisk: false };
  saveNow(demo); // remember the header right away, players follow as they are analyzed
  return demo;
}

// Batch: per demo, reuse a saved complete analysis; otherwise analyze and save it.
function batchDemo(file) {
  const saved = disk && disk.read(file);
  if (saved && saved.all && saved.header) {
    const analyses = Object.values(saved.players || {});
    const shooters = new Set(saved.all.map((r) => r.steamid));
    if (shooters.size && [...shooters].every((sid) => saved.players[sid])) return { map: saved.header.meta.map, analyses: analyses.filter((a) => shooters.has(a.player.steamid)), cached: true };
  }
  const d = loadDemo(file);
  const analyses = B.analyzeAllPlayers(d.raw, d.tickSource);
  if (disk) {
    const keep = (saved && saved.players) || {};
    const players = { ...Object.fromEntries(analyses.map((a) => [a.player.steamid, { ...a, timeline: null }])), ...keep };
    disk.write(file, { header: header(d.raw), players, all: B.playerRows(analyses, { demo: d.raw.meta.file }) });
  }
  return { map: d.raw.meta.map, analyses, cached: false };
}

parentPort.on('message', (msg) => {
  const reply = (data) => parentPort.postMessage({ id: msg.id, ...data });
  try {
    if (msg.type === 'load') {
      const t0 = Date.now();
      current = openDemo(msg.file);
      reply({ ok: true, header: current.header, fromDisk: current.fromDisk, ms: Date.now() - t0 });
    } else if (msg.type === 'analyze') {
      if (!current) throw new Error('No demo loaded');
      const demo = current;
      if (!demo.cache.has(msg.steamid)) {
        const t0 = Date.now();
        ensureParsed(demo);
        const analysis = analyzePlayer(demo.raw, msg.steamid, sharedTs(demo), msg.options || {});
        analysis.timeline = timelineFor(demo, msg.steamid);
        analysis.ms = Date.now() - t0;
        demo.cache.set(msg.steamid, analysis);
        scheduleSave(demo);
      }
      const cached = demo.cache.get(msg.steamid);
      if (!cached.timeline) { cached.timeline = timelineFor(demo, msg.steamid); scheduleSave(demo); } // cached by analyzeAll without one
      reply({ ok: true, analysis: cached });
    } else if (msg.type === 'analyzeAll') {
      if (!current) throw new Error('No demo loaded');
      analyzeAllStepwise(current).then((rows) => reply({ ok: true, rows }), (e) => reply({ ok: false, error: String((e && e.message) || e) }));
    } else if (msg.type === 'recent') {
      reply({ ok: true, recent: disk ? disk.recent(msg.limit || 8) : [] });
    } else if (msg.type === 'clearCache') {
      if (disk) disk.clear();
      reply({ ok: true });
    } else if (msg.type === 'flush') {
      if (current && current.saveTimer) saveNow(current);
      reply({ ok: true });
    } else if (msg.type === 'batch') {
      // msg.files: [{ file, group }] - processed one by one, kept out of the interactive demo
      const items = [], demos = [];
      msg.files.forEach(({ file, group }, i) => {
        progress(`Batch ${i + 1}/${msg.files.length}: ${path.basename(file)}`, i, msg.files.length);
        try {
          const r = batchDemo(file);
          items.push({ file, group, analyses: r.analyses.map((a) => ({ player: a.player, summary: { counters: a.summary.counters } })) });
          demos.push({ file, group, map: r.map, ok: true, players: r.analyses.length, cached: r.cached });
        } catch (e) {
          demos.push({ file, group, ok: false, error: String(e.message || e) });
        }
      });
      reply({ ok: true, result: { ...B.aggregate(items), demos } });
    }
  } catch (e) {
    reply({ ok: false, error: String(e && e.stack || e) });
  }
});
