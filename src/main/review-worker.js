'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { loadDemo } = require('../core/demo-loader');
const { analyzePlayer } = require('../core/analyze');
const M = require('../core/review');
const dp =
  process.platform === 'win32' && process.arch === 'x64'
    ? require('../native/demoparser2.win32-x64-msvc.node')
    : require('@laihoe/demoparser2');

const progress = (stage, done, total) => parentPort?.postMessage({ progress: { stage, done, total } });
function read(file, player, loaded) {
  progress('read');
  const { raw, buffer, tickSource } = loaded ?? loadDemo(file);
  const { meta, players, hurts, deaths, fires } = raw,
    tr = meta.tickrate;
  const key = require('node:crypto').createHash('sha256').update(buffer).digest('hex');
  if (player) {
    if (!players.some((p) => p.steamid === player)) return null;
    const a = analyzePlayer(raw, player, tickSource);
    const ticks = raw.rounds.map((r) => r.freezeEndTick + 8);
    const sides = new Map(
      dp.parseTicks(buffer, ['team_num'], ticks, [player]).map((p) => [p.tick, p.team_num]),
    );
    const rounds = new Map(raw.rounds.map((r) => [r.index + 1, sides.get(r.freezeEndTick + 8)]));
    return { key, file, map: meta.map, player, duels: a.duels.map((d) => M.compact(d, rounds.get(d.round))) };
  }
  const { step, length } = require('../core/native-columns').grid(meta.lastTick);
  if (!Number.isSafeInteger(meta.lastTick) || meta.lastTick > 8000000) throw Error('Duration');
  // Team goals only sample positions immediately before a death. Preserve the
  // same sampling grid as the replay so the proximity calculation agrees.
  const goalOnly = loaded?.goalOnly;
  const board = loaded?.board;
  const reuse = !goalOnly && board?.lastTick === meta.lastTick && board.step === step &&
    Object.keys(board.tracks).length && Object.values(board.tracks).every(a => a instanceof Float32Array && a.length === length * 6);
  const ticks = reuse ? [] : goalOnly
    ? [...new Set(deaths.map(d => Math.floor((d.tick - 1) / step) * step).filter(t => t >= 0))].sort((a,b) => a-b)
    : Array.from({ length }, (_, i) => i * step);
  const tracks = reuse ? board.tracks : {};
  if (!reuse) progress('positions', 0, ticks.length);
  for (let n = 0; n < ticks.length; n += 12000) {
    const rows = dp.parseTicks(
      buffer,
      ['X', 'Y', 'Z', 'yaw', 'team_num', 'is_alive', 'health'],
      ticks.slice(n, n + 12000),
    );
    for (const p of rows) {
      if (
        !p.is_alive ||
        ![2, 3].includes(p.team_num) ||
        !p.steamid ||
        ![p.X, p.Y, p.Z].every(Number.isFinite)
      )
        continue;
      const a = (tracks[p.steamid] ??= new Float32Array(length * 6));
      a.set([p.X, p.Y, p.Z, p.yaw, p.team_num, p.health], (6 * p.tick) / step);
    }
    progress('positions', Math.min(n + 12000, ticks.length), ticks.length);
  }
  progress('economy');
  const at = raw.rounds.map((r) => r.freezeEndTick + 8);
  const beforeDeaths = new Set(deaths.map(d => d.tick - 2).filter(t => t >= 0));
  const props = ['team_num', 'is_alive', 'balance', 'current_equip_value',
    'inventory', 'armor_value', 'has_helmet', 'has_defuser'];
  // Inventory is already part of the economy query. Keep sparse goal-only
  // reads independent since those don't request the other economy fields.
  const roster = goalOnly ? dp.parseTicks(buffer, ['team_num', 'is_alive'], at)
    : dp.parseTicks(buffer, props, [...new Set([...at, ...beforeDeaths])]);
  const inventory = !goalOnly ? roster.filter(p => beforeDeaths.has(p.tick))
    : beforeDeaths.size ? dp.parseTicks(buffer, ['inventory'], [...beforeDeaths]) : [];
  progress('effects');
  const kinds = [
    'hegrenade_detonate',
    'flashbang_detonate',
    'smokegrenade_detonate',
    'inferno_startburn',
    'decoy_started',
  ];
  const events = [
    'fire_bullets',
    'grenade_thrown',
    'item_purchase',
    'player_blind',
    'bomb_planted',
    'inferno_expire',
    'inferno_extinguish',
    'smokegrenade_expired',
    'decoy_detonate',
    ...kinds,
  ];
  let all;
  try {
    all = loaded?.events ?? dp.parseEvents(buffer, events);
  } catch {
    /* Older recordings can lack an event. */
  }
  function optional(key) {
    if (all) return all.filter((e) => e.event_name === key);
    try {
      return dp.parseEvent(buffer, key) || [];
    } catch {
      return null;
    }
  }
  const thrown = optional('grenade_thrown'),
    purchases = optional('item_purchase'),
    blind = optional('player_blind'),
    plants = optional('bomb_planted') || [];
  const effects = kinds
    .flatMap((kind) => (optional(kind) || []).map((e) => ({ ...e, kind: kind.split('_')[0] })))
    .sort((a, b) => a.tick - b.tick);
  const ends = ['inferno_expire', 'inferno_extinguish', 'smokegrenade_expired', 'decoy_detonate']
    .flatMap((k) => optional(k) || [])
    .sort((a, b) => a.tick - b.tick);
  for (const e of effects)
    e.end = ends.find(
      (x) =>
        x.entityid != null &&
        x.entityid === e.entityid &&
        x.event_name.startsWith(e.kind) &&
        x.tick > e.tick &&
        x.tick - e.tick < 30 * tr,
    )?.tick;
  const flashes = effects.filter((e) => e.kind === 'flashbang');
  if (flashes.length) {
    try {
      const ft = [...new Set(flashes.flatMap((e) => [e.tick - 1, e.tick]).filter((x) => x >= 0))].sort(
        (a, b) => a - b,
      );
      const samples = new Map(
        dp
          .parseTicks(buffer, ['flash_duration'], ft)
          .map((x) => [x.tick + '-' + x.steamid, x.flash_duration]),
      );
      for (const e of flashes) {
        if (flashes.some((other) => other !== e && other.tick === e.tick)) continue;
        const hits = [];
        let valid = false;
        for (const p of players) {
          const id = p.steamid,
            before = samples.get(e.tick - 1 + '-' + id),
            after = samples.get(e.tick + '-' + id);
          if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
          valid = true;
          if (after > 0 && after !== before) hits.push({ id, duration: after });
        }
        if (valid) e.estimatedBlind = hits;
      }
    } catch {
      /* No flash duration field. */
    }
  }
  progress('rounds');
  const m = {
    key,
    file,
    tr,
    meta,
    tracks,
    players,
    step,
    hurts,
    deaths,
    fires,
    smokeShots: (optional('fire_bullets') || [])
      .filter((e) => [e.origin_x, e.origin_y, e.origin_z, e.angles_x, e.angles_y].every(Number.isFinite))
      .map((e) => ({
        tick: e.tick,
        id: e.user_steamid,
        x: e.origin_x,
        y: e.origin_y,
        z: e.origin_z,
        pitch: e.angles_x,
        yaw: e.angles_y,
      })),
    effects,
    plants,
    thrown,
    purchases,
    blind,
  };
  m.rounds = raw.rounds.map((r, i) => {
    const start = r.freezeEndTick,
      end = r.endTick ?? (r.nextStartTick ?? meta.lastTick + 1) - 1;
    const o = {
      start,
      end,
      winner: r.winner,
      n: r.index + 1,
      plant: r.plantTick,
      roster: roster
        .filter((p) => p.tick === at[i] && p.is_alive && [2, 3].includes(p.team_num))
        .map((p) => ({
          id: p.steamid,
          team: p.team_num,
          value: p.current_equip_value,
          cash: p.balance,
          kit: p.inventory,
          armor: p.armor_value,
          helmet: p.has_helmet,
          defuser: p.has_defuser,
        })),
      buys: purchases?.filter((e) => e.tick >= r.startTick && e.tick <= end && !e.was_sold),
      unused: deaths
        .filter((d) => d.tick >= start && d.tick <= end)
        .map((d) => ({
          id: d.victim,
          items: inventory
            .find((p) => p.tick === d.tick - 2 && p.steamid === d.victim)
            ?.inventory?.filter((s) => /flashbang|grenade|molotov|decoy|incendiary/i.test(s)),
        })),
    };
    return Object.assign(o, M.roundState(m, o));
  });
  m.hurts = M.healthDamage(hurts, m.rounds);
  return m;
}
if (parentPort && require.main === module) {
  const { file, player, cacheDir, key } = workerData;
  const cache = require('./review-cache');
  if (workerData.paths) {
    const saved = cacheDir && cache.read(cacheDir, key, true);
    if (saved) parentPort.postMessage(saved);
    else {
      // Ignore inventory entries and repeated positions after a projectile settles.
      const last = new Map(),
        points = [];
      for (const e of dp.parseGrenades(file)) {
        if (!Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.z)) continue;
        const prior = last.get(e.grenade_entity_id);
        if (
          prior &&
          prior.steamid === e.steamid &&
          prior.x === e.x &&
          prior.y === e.y &&
          prior.z === e.z &&
          e.tick - prior.tick < 64
        )
          continue;
        last.set(e.grenade_entity_id, e);
        points.push([e.tick, e.steamid, e.grenade_entity_id, e.grenade_type, e.x, e.y, e.z]);
      }
      if (cacheDir && points.length) cache.save(cacheDir, key, points, true);
      parentPort.postMessage(points);
    }
  } else {
    const saved = cacheDir && cache.read(cacheDir, key);
    if (saved?.smokeShots) parentPort.postMessage(saved);
    else {
      // Only a full team map can reuse events without the player's tick source.
      const raw = !player && workerData.analysisDir &&
        new (require('./analysis-cache').AnalysisCache)(workerData.analysisDir).readReview(file);
      const loaded = raw ? { raw, board: workerData.board, buffer: require('node:fs').readFileSync(file) } : undefined;
      const match = read(file, player, loaded);
      if (cacheDir) cache.save(cacheDir, key, match);
      parentPort.postMessage(match);
    }
  }
}
module.exports = read;
