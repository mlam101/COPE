'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { AnalysisCache, batchSummary } = require('./analysis-cache');
const { loadDemo, movementColumns } = require('../core/demo-loader');
const { movementPlan, movementReader, packMovement, sampledSource } = require('../core/movement-samples');
const { analyzeAllPlayers, playerRows } = require('../core/batch');

function report(stage, done, total) {
  parentPort.postMessage({ progress: { stage, done, total } });
}

function batchSource(raw, buffer, tickSource) {
  const ids = raw.players.map(p => p.steamid);
  const plan = movementPlan(raw, ids.length);
  if (!plan || ids.length < 2) return tickSource;
  const {end, groupSize} = plan;
  const ticks = Array.from({length: end + 1}, (_, tick) => tick);
  const samples = new Map();
  for (let i = 0; i < ids.length; i += groupSize) {
    report('movement', i, ids.length);
    const group = ids.slice(i, i + groupSize);
    try {
      const columns = movementColumns(buffer, group, ticks, raw.meta.buttonsProp, true);
      for (const id of group) {
        if (!columns[id]?.tick?.length) continue;
        const packed = packMovement(columns[id], raw.meta.buttonsProp);
        samples.set(id, movementReader(packed, raw.meta.tickrate || 64));
      }
    } catch {
      // Fall back to the original per-duel reads for any missing players.
      break;
    }
  }
  return sampledSource(samples, end, tickSource);
}

function analyze(file, cacheDir) {
  const saved = cacheDir && new AnalysisCache(cacheDir).read(file);
  const summary = batchSummary(saved);
  if (summary) return { summary, cached: true };
  report('read');
  const { raw, buffer, tickSource } = loadDemo(file);
  const source = batchSource(raw, buffer, tickSource);
  const analyses = analyzeAllPlayers(raw, source, (i, total) => report('players', i, total));
  const { meta, players, rounds } = raw;
  const entry = {
    header: { meta, players, rounds },
    players: Object.fromEntries(analyses.map(a => [a.player.steamid, { ...a, timeline: null }])),
    all: playerRows(analyses, { demo: meta.file }),
  };
  return { entry, summary: batchSummary(entry), cached: false };
}

try { parentPort.postMessage(analyze(workerData.file, workerData.cacheDir)); }
catch (error) { parentPort.postMessage({ error: error.message || String(error) }); }
