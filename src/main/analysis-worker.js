'use strict';
const versions = require('../core/weapon-versions');
// Runs demo parsing + analysis off the UI thread. Keeps the parsed demo in
// memory so switching player is fast, and saves results to disk
// (analysis-cache.js) so a demo opened again later is instant.
const { parentPort, workerData, Worker } = require('worker_threads');
const { once } = require('node:events');
const path = require('path');
const fs = require('fs');
const { loadDemo, makeTickSource, speedTimeline, TIMELINE_EVERY } = require('../core/demo-loader');
const { movementReader, movementPlan, sampledSource } = require('../core/movement-samples');
const { analyzePlayer } = require('../core/analyze');
const B = require('../core/batch');
const { AnalysisCache } = require('./analysis-cache');
const MovementPages = require('../core/movement-pages');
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
  const d = loadDemo(demo.file, demo.buffer || undefined);
  Object.assign(demo, { raw: d.raw, tickSource: d.tickSource, buffer: d.buffer });
}

function timelineFor(demo, steamid) {
  const meta = demo.header.meta;
  const samples = demo.samples?.get(steamid);
  if (samples) return samples.timeline(meta.lastTick, TIMELINE_EVERY);
  demo.buffer ??= fs.readFileSync(demo.file);
  return speedTimeline(demo.buffer, steamid, meta.lastTick, TIMELINE_EVERY, meta.buttonsProp, meta.tickrate || 64);
}

// Position lookups at shot ticks are shared by every player's analysis.
function sharedTs(demo) {
  ensureParsed(demo);
  if (!demo.sharedTs) demo.sharedTs = B.withSharedPositions(demo.raw, demo.tickSource);
  return demo.sharedTs;
}

// Save soon after a change; several changes in a row are written once.
function scheduleSave(demo, delay = 400) {
  if (!disk) return;
  clearTimeout(demo.saveTimer);
  demo.saveTimer = setTimeout(() => saveNow(demo), delay);
}
function saveNow(demo) {
  if (!disk) return;
  clearTimeout(demo.saveTimer); demo.saveTimer = null;
  const entry = { header: demo.header, players: Object.fromEntries(demo.cache), all: demo.all || null };
  // Keep the expensive event/shot pass in the same atomic checkpoint as the
  // curves. Drop it once all duel details exist. Never persist the demo buffer.
  if (demo.raw && !demo.all && !demo.header.movementRoster?.every(id => demo.cache.has(id))) {
    const { fires, hurts, deaths, prediction } = demo.raw;
    entry.events = { fires, hurts, deaths, prediction };
  }
  disk.write(demo.file, entry);
}

function playerAnalysis(demo, steamid, options) {
  if (!demo.cache.has(steamid)) {
    ensureParsed(demo);
    const sparse = sharedTs(demo);
    const source = demo.samples ? sampledSource(demo.samples, demo.sampleEnd, sparse) : sparse;
    demo.cache.set(steamid, { ...analyzePlayer(demo.raw, steamid, source, options), timeline: null });
  }
  return demo.cache.get(steamid);
}

function detailsOf(analysis) {
  const { timeline, ...details } = analysis;
  return details;
}

function savedDetails(demo) {
  return workerData?.selection ? Array.from(demo.cache.values(), detailsOf) : [];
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
    // Background import already builds the same duel details. A direct player
    // request still takes priority while the roster is being prepared.
    const preparation = demo.preparation;
    if (demo.preparationTask) await demo.preparationTask;
    if (current !== demo || preparation?.signal.aborted) throw new Error('Demo preparation interrupted');
    if (demo.all) return demo.all;
    ensureParsed(demo);
    const players = playersWithShots(demo.raw);
    const analyses = [];
    for (let i = 0; i < players.length; i++) {
      await new Promise((r) => setImmediate(r)); // let queued messages (a player pick) run first
      if (current !== demo) throw new Error('Another demo was loaded');
      const p = players[i];
      progress(`Analyzing all players: ${p.name} (${i + 1}/${players.length})…`, i, players.length);
      analyses.push(playerAnalysis(demo, p.steamid));
    }
    demo.all = B.playerRows(analyses, { demo: demo.header.meta.file });
    scheduleSave(demo);
    return demo.all;
  })();
  try { return await demo.allPending; } finally { demo.allPending = null; }
}

// A demo header can retain disconnected players who never entered a live round.
function movementPlayers(demo) {
  if (!demo.header.movementRoster) {
    ensureParsed(demo);
    const { rounds, fires, hurts, deaths } = demo.raw;
    const ids = new Set();
    if (rounds.length) {
      const starts = (demo.startPositions || demo.tickSource)(rounds.map(r => r.freezeEndTick), null);
      for (const players of starts.values()) {
        for (const [id, p] of players) if (p.alive && (p.team === 2 || p.team === 3)) ids.add(id);
      }
    }
    const inRound = t => !rounds.length || rounds.some(r =>
      t >= r.freezeEndTick && t <= (r.endTick ?? r.nextStartTick ?? Infinity));
    for (const shot of fires) if (inRound(shot.tick)) ids.add(shot.steamid);
    for (const e of [...hurts, ...deaths]) if (inRound(e.tick)) {
      ids.add(e.attacker); ids.add(e.victim);
    }
    demo.header.movementRoster = demo.header.players.filter(p => ids.has(p.steamid)).map(p => p.steamid);
    scheduleSave(demo);
  }
  return demo.header.movementRoster;
}

// Movement is decoded in a second worker. Foreground requests for a player
// in the current group join the same native read.
function stopPreparation(demo) {
  demo?.preparation?.abort();
  demo?.chooseFirstPlayer?.(null);
}

function cameraTarget(demo) {
  if (!demo.importCamera) return demo.firstPlayer;
  const index = Atomics.load(demo.importCamera, 0) - 1;
  return demo.header.players[index]?.steamid;
}

function cameraFirst(ids, target) {
  return ids.includes(target) ? [target, ...ids.filter(id => id !== target)] : ids;
}

async function prepareSharedMovement(demo, players, pending, decode, checkpoint, signal) {
  if (pending.length < 2 || pending.length <= players.length / 2 ||
      pending.every(id => demo.cache.has(id))) return;
  ensureParsed(demo);
  const plan = movementPlan(demo.raw, players.length);
  if (!plan) return;
  const { end, groupSize } = plan;

  // A recovered player may still be an opponent in a missing duel.
  // Read their samples only. Their saved curve and analysis are reused.
  const scanOrder = [...pending, ...players.filter(id => demo.cache.get(id)?.timeline)];
  const background = process.platform === 'win32' && process.arch === 'x64'
    ? require('./reader-budget').backgroundGroup(end, groupSize) : groupSize;
  const firstGroupSize = background > groupSize ? 1 : 1 + (scanOrder.length - 1) % groupSize;
  demo.samples = new Map();
  demo.sampleEnd = end;
  try {
    let unread = scanOrder;
    while (unread.length) {
      const firstGroup = unread.length === scanOrder.length;
      const ordered = cameraFirst(unread, cameraTarget(demo));
      const size = firstGroup ? firstGroupSize : background;
      const group = ordered.slice(0, size);
      unread = ordered.slice(size);
      // Only one bounded group in flight. Yield between background reads
      // so interactive selections can move to the front of the queue.
      await decode(group, end, firstGroup);
      if (signal.aborted) return;
      // Keep finished reads. Recheck the live slot before doing more work for
      // a viewer who may already have skipped several eliminations.
      const target = cameraTarget(demo);
      const id = pending.includes(target) ? target : firstGroup ? group[0] : null;
      if (id && demo.samples.has(id) && !demo.cache.get(id)?.timeline) {
        const analysis = playerAnalysis(demo, id);
        if (target === cameraTarget(demo)) {
          analysis.timeline = timelineFor(demo, id);
          checkpoint();
        }
      }
      // Checkpoint the first player as soon as its samples arrive.
      await new Promise(resolve => setImmediate(resolve));
      if (signal.aborted) return;
    }
    // Preserve all duel details for crash recovery. Once the samples are in
    // memory, pick each remaining checkpoint group using the current camera.
    for (const id of cameraFirst(pending, cameraTarget(demo))) {
      if (signal.aborted) return;
      playerAnalysis(demo, id);
      await new Promise(resolve => setImmediate(resolve));
    }
    let remaining = pending.filter(id => !demo.cache.get(id)?.timeline);
    while (remaining.length) {
      await new Promise(resolve => setImmediate(resolve));
      if (signal.aborted) return;
      remaining = cameraFirst(remaining, cameraTarget(demo));
      for (const id of remaining.slice(0, 3)) {
        demo.cache.get(id).timeline ??= timelineFor(demo, id);
      }
      remaining = remaining.slice(3);
      checkpoint();
    }
  } finally { demo.samples = null; }
}

async function prepareTimelines(demo, loadId, priority) {
  const controller = new AbortController();
  demo.preparation = controller;
  const { signal } = controller;
  const first = await priority;
  if (signal.aborted) return;
  const roster = movementPlayers(demo);
  demo.firstPlayer = first;
  const players = cameraFirst(roster, cameraTarget(demo));
  const failures = new Set();
  const published = new Set();
  const report = () => {
    // Warm the actual overlay before advertising these curves as ready.
    if (workerData.selection) for (const id of cameraFirst(players, cameraTarget(demo))) {
      const analysis = demo.cache.get(id);
      if (!analysis?.timeline || published.has(id)) continue;
      parentPort.postMessage({ loadId, preparedCurve: MovementPages.pack(analysis.timeline), details: detailsOf(analysis) });
      published.add(id);
    }
    const ready = players.filter(id => demo.cache.get(id)?.timeline).length;
    parentPort.postMessage({ preparation: { loadId, ready, total: players.length, failed: failures.size, roster } });
  };
  let reader;
  const pending = players.filter(id => !demo.cache.get(id)?.timeline);
  function finishAllIfReady() {
    if (!demo.raw || demo.all) return;
    const shooters = playersWithShots(demo.raw);
    if (shooters.every(p => demo.cache.has(p.steamid))) {
      demo.all = B.playerRows(shooters.map(p => demo.cache.get(p.steamid)), { demo: demo.header.meta.file });
    }
  }
  function checkpoint() {
    finishAllIfReady();
    // Do not serialize the entire growing set of timelines after every
    // group. Preserve the first result and a bounded recovery interval.
    if (!demo.lastCheckpoint || Date.now() - demo.lastCheckpoint >= 10000 ||
        players.every(id => demo.cache.get(id)?.timeline)) {
      saveNow(demo);
      demo.lastCheckpoint = Date.now();
    } else if (!demo.saveTimer) {
      // The first player is already durable. Coalesce intermediate writes
      // until the checkpoint deadline, a demo switch or the final group.
      scheduleSave(demo, Math.max(1, demo.lastCheckpoint + 10000 - Date.now()));
    }
    report();
  }
  async function decode(ids, sampleEnd, earlyDetails = false) {
    const result = once(reader, 'message', { signal }).then(([message]) => {
      if (signal.aborted) throw new Error('Demo changed');
      if (message.error) throw new Error(message.error);
      if (message.samples) {
        for (const [id, data] of message.samples)
          demo.samples.set(id, movementReader(data, demo.header.meta.tickrate || 64));
      } else {
        for (const [id, bytes] of message.curves)
          playerAnalysis(demo, id).timeline = JSON.parse(new TextDecoder().decode(bytes));
      }
    });
    demo.inFlight = { group: ids, result };
    try {
      reader.postMessage({ ids, sampleEnd });
      try { if (earlyDetails) playerAnalysis(demo, ids[0]); } finally { await result; }
    } finally { demo.inFlight = null; }
  }
  try {
    report();
    if (!pending.length) return;
    reader = new Worker(path.join(__dirname, 'timeline-worker.js'), {
      workerData: { file: demo.file, meta: demo.header.meta },
    });
    const interrupted = error => {
      if (signal.aborted || demo.preparation !== controller) return;
      controller.abort();
      parentPort.postMessage({ preparation: { loadId, error: error.message } });
    };
    reader.once('error', interrupted);
    reader.once('exit', code => interrupted(new Error('Timeline worker exited (' + code + ')')));

    try {
      await prepareSharedMovement(demo, players, pending, decode, checkpoint, signal);
    } catch (error) {
      if (signal.aborted) return;
      // The bounded reader below retries any unfinished curves.
    }

    let remaining = pending.filter(id => !demo.cache.get(id)?.timeline);
    let size = 1;
    while (remaining.length) {
      await new Promise(resolve => setImmediate(resolve));
      if (signal.aborted) return;
      remaining = cameraFirst(remaining, cameraTarget(demo));
      const group = remaining.slice(0, size);
      remaining = remaining.slice(size);
      size = 3;
      try { await decode(group, undefined, true); }
      catch (error) {
        for (const id of group) {
          if (signal.aborted) return;
          if (demo.cache.get(id)?.timeline) continue;
          try { await decode([id], undefined, true); }
          catch { if (!signal.aborted) failures.add(id); }
        }
      }
      if (!signal.aborted) checkpoint();
    }
  } finally {
    demo.preparation = null;
    if (reader) await reader.terminate();
    if (current === demo && !signal.aborted) report();
  }
}
async function openDemo(file, loadId) {
  if (current && current.saveTimer) saveNow(current);
  if (workerData?.preview && disk && fs.existsSync(disk.fileOf(disk.keyFor(file).key)))
    parentPort.postMessage({loadId, preview:{saved:true}});
  const saved = disk && disk.read(file);
  if (saved && saved.header) {
    const demo = { file, header: saved.header, raw: null, cache: new Map(Object.entries(saved.players || {})), all: saved.all || null, fromDisk: true };
    const events = saved.events;
    if (events && [events.fires, events.hurts, events.deaths].every(Array.isArray)) {
      const { meta, players, rounds } = demo.header;
      demo.raw = { meta, players, rounds, fires: events.fires, hurts: events.hurts,
        deaths: events.deaths, prediction: events.prediction };
      demo.tickSource = makeTickSource(file, meta.buttonsProp, meta.tickrate || 64);
    }
    return demo;
  }
  const pending = require('../core/shot-engine').readShotsAsync(file);
  let shared;
  const prime = (fires, read, context) => {
    if (!fires.length || fires.length > 10000) return;
    shared = require('../core/native-columns').primePositions(fires, read, context);
  };
  const d = await loadDemo(file, undefined, null, pending, workerData?.preview
    ? preview => parentPort.postMessage({loadId, preview}) : null,
    workerData?.prepareTimelines ? prime : null);
  const demo = { file, header: header(d.raw), raw: d.raw, tickSource: d.tickSource, buffer: d.buffer, cache: new Map(), all: null, fromDisk: false };
  if (shared) {
    const { positions, lineup, board } = shared;
    const { duelSamples } = require('../core/native-columns');
    demo.sharedTs = (ticks, ids) => ids
      ? duelSamples(d.buffer, demo.header.meta, ticks, ids, d.tickSource)
      : positions(ticks, null);
    if (lineup?.length) {
      demo.startPositions = positions;
      demo.header.squads = require('./teams').groupTeams(demo.header, lineup);
    }
    if (workerData.preview && board?.lastTick === d.raw.meta.lastTick) demo.board = board;
  }
  saveNow(demo); // remember the header right away, players follow as they are analyzed
  disk?.saveReview(file, d.raw);
  return demo;
}

// Keep cold parsing and one-time migration of older cache files off the
// interactive worker. Only this worker writes the cache or its recent index.
let cacheEpoch = 0;
let batchQueue = Promise.resolve();
function batchDemo(file, report) {
  // Overlapping batch requests share one CPU-intensive job at a time.
  const next = batchQueue.then(() => readBatchDemo(file, report));
  batchQueue = next.catch(() => {});
  return next;
}

async function readBatchDemo(file, report) {
  const quick = disk?.readSummary(file);
  if (quick) return { ...quick, cached: true };
  const id = disk?.keyFor(file), epoch = cacheEpoch;
  const worker = new Worker(path.join(__dirname, 'batch-worker.js'), {
    workerData: { file, cacheDir: disk?.dir },
  });
  let result;
  try {
    const message = await new Promise((resolve, reject) => {
      worker.on('message', data => data.progress ? report(data.progress) : resolve(data));
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error('Comparison worker exited (' + code + ')')));
    });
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

// Keep requests in arrival order while a cold load awaits its helper.
// A failed load must not block later loads or replace the active recording.
let opening;
parentPort.on('message', async (msg) => {
  while (opening) await opening;
  const reply = (data) => parentPort.postMessage({ id: msg.id, ...data });
  try {
    if (msg.type === 'load') {
      const t0 = Date.now();
      const request = openDemo(msg.file, msg.id);
      opening = request.then(() => {}, () => {});
      let next;
      try { next = await request; } finally { opening = null; }
      next.header.squads ??= require('./teams').readTeams(next);
      stopPreparation(current);
      current = next;
      next.loadId = msg.id;
      // The desktop receives complete timelines with their details below.
      // Avoid cloning those same duels through two IPC hops twice on restore.
      const streaming = workerData?.preview && current.fromDisk && workerData.prepareTimelines;
      const details = streaming ? Array.from(current.cache.values()).filter(a => !a.timeline).map(detailsOf) : savedDetails(current);
      const savedPlayers = streaming ? [...current.cache.keys()] : [];
      reply({ ok: true, loadId: msg.id, header: current.header, board: current.board, details, savedPlayers, fromDisk: current.fromDisk, ms: Date.now() - t0 });
      current.board = null;
      if (workerData?.prepareTimelines) {
        next.importCamera = msg.importCamera;
        const priority = msg.waitForCamera ? new Promise(resolve => { next.chooseFirstPlayer = resolve; }) : null;
        next.preparationTask = prepareTimelines(next, msg.id, priority).catch(error =>
          parentPort.postMessage({ preparation: { loadId: msg.id, error: error.message } }));
      }
    } else if (msg.type === 'spreadShots') {
      if (!current || current.loadId !== msg.loadId) return reply({ ok: false });
      ensureParsed(current);
      reply({ ok: true, shots: require('../core/shot-engine').spreadShots(current.raw) });
    } else if (msg.type === 'firstPlayer') {
      if (current?.loadId === msg.loadId) {
        current.chooseFirstPlayer?.(msg.steamid);
        current.chooseFirstPlayer = null;
      }
    } else if (['playerDetails', 'timeline', 'analyze'].includes(msg.type)) {
      if (!current) throw new Error('No demo loaded');
      const superseded = () => msg.generation != null && msg.generation !== Atomics.load(workerData.selection, 0);
      if (superseded()) return reply({ ok: true, stale: true });
      const t0 = Date.now();
      const demo = current;
      const analysis = playerAnalysis(demo, msg.steamid, msg.options || {});
      if (msg.type === 'playerDetails') {
        scheduleSave(current);
        return reply({ ok: true, details: detailsOf(analysis) });
      }
      if (superseded()) return reply({ ok: true, stale: true });
      if (!analysis.timeline) {
        if (demo.inFlight?.group.includes(msg.steamid)) {
          await demo.inFlight.result;
          if (current !== demo || superseded()) return reply({ ok: true, stale: true });
        }
        analysis.timeline ??= timelineFor(demo, msg.steamid);
        analysis.ms = Date.now() - t0;
        scheduleSave(current);
      }
      if (superseded()) return reply({ ok: true, stale: true });
      reply(msg.type === 'timeline' ? { ok: true, timeline: analysis.timeline } : { ok: true, analysis });
    } else if (msg.type === 'poolDetails') {
      // Reuse the curves being prepared for playback. Never wait for another
      // recording's analysis or send full movement traces to the index worker.
      const demo = current;
      if (!demo || demo.loadId !== msg.loadId) return reply({ ok: true });
      await demo.preparationTask;
      const ids = demo.header.movementRoster;
      if (current !== demo || !ids?.length || !ids.every(id => demo.cache.has(id)))
        return reply({ ok: true });
      const { compact } = require('../core/review');
      const players = ids.map(steamid => {
        const { player, duels } = demo.cache.get(steamid);
        return { steamid, name: player.name, duels: duels.map(d => compact(d)) };
      });
      reply({ ok: true, prepared: { players, weaponData: versions.identity(demo.header.meta.weaponData), map: demo.header.meta.map, rounds: demo.header.rounds } });
    } else if (msg.type === 'analyzeAll') {
      if (!current) throw new Error('No demo loaded');
      const demo = current;
      analyzeAllStepwise(demo).then((rows) => reply({ ok: true, rows, details: savedDetails(demo) }), (e) => reply({ ok: false, error: String((e && e.message) || e) }));
    } else if (msg.type === 'recent') {
      reply({ ok: true, recent: disk ? disk.recent(msg.limit || 8) : [] });
    } else if (msg.type === 'clearCache') {
      cacheEpoch++;
      stopPreparation(current);
      if (current) { clearTimeout(current.saveTimer); current.saveTimer = null; }
      if (disk) disk.clear();
      reply({ ok: true });
    } else if (msg.type === 'flush') {
      if (msg.stopPreparing) stopPreparation(current);
      if (current && current.saveTimer) saveNow(current);
      reply({ ok: true });
    } else if (msg.type === 'batch') {
      // msg.files: [{ file, group }] - processed one by one, kept out of the interactive demo
      const items = [], demos = [];
      for (const [i, { file, group }] of msg.files.entries()) {
        await new Promise(resolve => setImmediate(resolve));
        const report = detail => parentPort.postMessage({
          progress: {batch: {index: i, count: msg.files.length, name: path.basename(file), ...detail}},
        });
        report({stage: 'cache'});
        try {
          const r = await batchDemo(file, report);
          items.push({ file, group, analyses: r.analyses });
          demos.push({ file, group, map: r.map, weaponData: r.weaponData, ok: true, players: r.analyses.length, cached: r.cached });
        } catch (e) {
          demos.push({ file, group, ok: false, error: String(e.message || e) });
        }
        report({stage: 'complete'});
      }
      reply({ ok: true, result: { ...B.aggregate(items), demos } });
    }
  } catch (e) {
    reply({ ok: false, error: String(e && e.stack || e) });
  }
});
