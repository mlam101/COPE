'use strict';
/**
 * Analyze every player of a demo, and aggregate across many demos / groups
 * (the video's "all players" table and skill-group comparisons).
 */
const path = require('path');
const { analyzePlayer } = require('./analyze');
const Stats = require('./stats');

/** Position lookups (steamids = null) are the same for every player: load them once for all gun shots. */
function withSharedPositions(raw, tickSource) {
  let cache = null;
  return (ticks, steamids) => {
    if (steamids) return tickSource(ticks, steamids);
    if (!cache) cache = tickSource([...new Set(raw.fires.map((f) => f.tick))].sort((a, b) => a - b), null);
    const out = new Map();
    const missing = ticks.filter((t) => !cache.has(t));
    if (missing.length) for (const [t, m] of tickSource(missing, null)) cache.set(t, m);
    for (const t of ticks) if (cache.has(t)) out.set(t, cache.get(t));
    return out;
  };
}

function analyzeAllPlayers(raw, tickSource, onProgress) {
  const ts = withSharedPositions(raw, tickSource);
  const players = raw.players.filter((p) => raw.fires.some((f) => f.steamid === p.steamid));
  const results = [];
  players.forEach((p, i) => {
    onProgress && onProgress(i, players.length, p.name);
    results.push(analyzePlayer(raw, p.steamid, ts));
  });
  return results;
}

function row(name, extra, counters) {
  return { name, ...extra, counters, all: Stats.rates(counters.all), cope: Stats.rates(counters.cope) };
}

/** Per-player rows for one demo's analyses. */
function playerRows(analyses, extra = {}) {
  return analyses.map((a) => row(a.player.name, { steamid: a.player.steamid, ...extra }, a.summary.counters));
}

/**
 * Aggregate many demos. items: [{ file, group, analyses }]
 * -> { players: rows per steamid+group, groups: rows per group, demos }
 */
function aggregate(items) {
  const players = new Map(), groups = new Map();
  const add = (map, key, name, extra, counters) => {
    const cur = map.get(key);
    if (!cur) map.set(key, { name, extra, counters: { all: counters.all, cope: counters.cope }, demos: 1 });
    else { cur.counters = { all: Stats.mergeCounters(cur.counters.all, counters.all), cope: Stats.mergeCounters(cur.counters.cope, counters.cope) }; cur.demos++; }
  };
  for (const it of items) {
    const seen = new Set();
    for (const a of it.analyses) {
      add(players, `${it.group}|${a.player.steamid}`, a.player.name, { steamid: a.player.steamid, group: it.group }, a.summary.counters);
      const g = groups.get(it.group);
      if (!g) groups.set(it.group, { name: it.group, extra: { group: it.group }, counters: { ...a.summary.counters }, demos: 0 });
      else g.counters = { all: Stats.mergeCounters(g.counters.all, a.summary.counters.all), cope: Stats.mergeCounters(g.counters.cope, a.summary.counters.cope) };
      seen.add(it.group);
    }
    for (const gname of seen) groups.get(gname).demos++;
  }
  const finish = (m) => [...m.values()].map((v) => ({ ...row(v.name, { ...v.extra, demos: v.demos }, v.counters) }));
  return { players: finish(players).sort((a, b) => b.all.duels - a.all.duels), groups: finish(groups) };
}

/** Group label for a demo: its parent folder name, e.g. demos/faceit-10/match.dem -> "faceit-10". */
function groupOf(file, root) {
  const dir = path.dirname(file);
  if (root && path.resolve(dir) === path.resolve(root)) return path.basename(root);
  return path.basename(dir);
}

module.exports = { analyzeAllPlayers, playerRows, aggregate, groupOf, withSharedPositions };
