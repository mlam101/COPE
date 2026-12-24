'use strict';
const os = require('node:os');

// Rayon creates one pool per utility process. Leave room for the shot
// helper, Electron and CS2 when analysis, map and indexing overlap.
function threadBudget(role, cpus = os.availableParallelism(), free = os.freemem()) {
  const available = Math.max(1, cpus - (cpus > 4 ? 2 : 1));
  const share = role === 'analysis-worker' ? 0.5 : role === 'review-worker' ? 0.32 : 0.18;
  const memoryLimit = Math.max(1, Math.floor(free / (384 * 1024 * 1024)));
  return Math.min(16, memoryLimit, Math.max(1, Math.floor(available * share)));
}

function readerEnv(role, env = process.env) {
  if (env.RAYON_NUM_THREADS) return env;
  return { ...env, RAYON_NUM_THREADS: String(threadBudget(role)) };
}
// Keep the interactive read small. Only widen subsequent groups on
// machines with ample memory, and never raise the total sample limit.
function backgroundGroup(end, base, free = os.freemem(), cpus = os.availableParallelism()) {
  if (free < 8 * 1024 ** 3 || cpus < 6) return base;
  return Math.max(base, Math.min(9, Math.floor(1650000 / (end + 1))));
}
module.exports = { threadBudget, readerEnv, backgroundGroup };
