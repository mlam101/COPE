'use strict';
// Runs demo parsing + analysis off the UI thread. Keeps the parsed demo in
// memory so switching player is fast, and saves results to disk
// (analysis-cache.js) so a demo opened again later is instant.
const { parentPort, workerData, Worker } = require('worker_threads');
const { once } = require('node:events');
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

// Keep cold parsing and one-time migration of older cache files off the
// interactive worker. Only this worker writes the cache or its recent index.
let cacheEpoch = 0;
let batchQueue = Promise.resolve();
function batchDemo(file) {
  // Overlapping batch requests share one CPU-intensive job at a time.
  const next = batchQueue.then(() => readBatchDemo(file));
  batchQueue = next.catch(() => {});
  return next;
}

async function readBatchDemo(file) {
  const quick = disk?.readSummary(file);
  if (quick) return { ...quick, cached: true };
  const id = disk?.keyFor(file), epoch = cacheEpoch;
  const worker = new Worker(path.join(__dirname, 'batch-worker.js'), {
    workerData: { file, cacheDir: disk?.dir },
  });
  let result;
  try {
    const [message] = await once(worker, 'message');
    if (message.error) throw new Error(message.error);
    result = message;
  } finally { await worker.terminate(); }
  if (disk && epoch === cacheEpoch && disk.keyFor(file).key === id.key) {
    if (result.cached) {
      // A legacy full cache was already complete. Backfill its small index.
      try { disk.writeSummary(id.key, result.summary); } catch { /* read-only */ }
    } else if (current?.file === file) {
      for (const [sid, analysis] of Object.entries(result.entry.players)) {
        if (!current.cache.has(sid)) current.cache.set(sid, analysis);
      }
      current.all ??= result.entry.all;
      scheduleSave(current);
    } else {
      // A foreground request may have prepared curves during the batch parse.
      const previous = disk.read(file);
      if (previous) {
        Object.assign(result.entry.players, previous.players);
        result.entry.header = previous.header;
      }
      disk.write(file, result.entry);
    }
  }
  return { ...result.summary, cached: result.cached };
}

parentPort.on('message', async (msg) => {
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
      cacheEpoch++;
      if (disk) disk.clear();
      reply({ ok: true });
    } else if (msg.type === 'flush') {
      if (current && current.saveTimer) saveNow(current);
      reply({ ok: true });
    } else if (msg.type === 'batch') {
      // msg.files: [{ file, group }] - processed one by one, kept out of the interactive demo
      const items = [], demos = [];
      for (const [i, { file, group }] of msg.files.entries()) {
        await new Promise(resolve => setImmediate(resolve));
        progress(`Batch ${i + 1}/${msg.files.length}: ${path.basename(file)}`, i, msg.files.length);
        try {
          const r = await batchDemo(file);
          items.push({ file, group, analyses: r.analyses });
          demos.push({ file, group, map: r.map, ok: true, players: r.analyses.length, cached: r.cached });
        } catch (e) {
          demos.push({ file, group, ok: false, error: String(e.message || e) });
        }
      }
      reply({ ok: true, result: { ...B.aggregate(items), demos } });
    }
  } catch (e) {
    reply({ ok: false, error: String(e && e.stack || e) });
  }
});
