'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { AnalysisCache, batchSummary } = require('./analysis-cache');
const { loadDemo } = require('../core/demo-loader');
const { analyzeAllPlayers, playerRows } = require('../core/batch');

function analyze(file, cacheDir) {
  const saved = cacheDir && new AnalysisCache(cacheDir).read(file);
  const summary = batchSummary(saved);
  if (summary) return { summary, cached: true };
  const { raw, tickSource } = loadDemo(file);
  const analyses = analyzeAllPlayers(raw, tickSource);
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
