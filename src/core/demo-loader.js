'use strict';
/**
 * Reads a CS2 .dem with demoparser2 and normalizes it into the shape
 * analyze.js expects. All parser-specific field names live in this file.
 */
const fs = require('fs');
const path = require('path');
const engine = require('./shot-engine');

let parser = null;
function dp() {
  if (!parser) {
    parser = process.platform === 'win32' && process.arch === 'x64'
      ? require('../native/demoparser2.win32-x64-msvc.node')
      : require('@laihoe/demoparser2');
  }
  return parser;
}

const TICK_PROPS = [
  'X', 'Y', 'Z', 'velocity_X', 'velocity_Y', 'velocity_Z', 'yaw', 'pitch',
  'team_num', 'is_alive', 'health', 'duck_amount', 'is_scoped', 'is_airborne',
  'active_weapon_name', 'shots_fired', 'flash_duration', 'is_walking',
];
const POS_PROPS = ['X', 'Y', 'Z', 'yaw', 'pitch', 'team_num', 'is_alive', 'duck_amount', 'velocity_X', 'velocity_Y', 'is_scoped', 'is_airborne', 'active_weapon_name', 'shots_fired', 'flash_duration', 'health'];

const sid = (v) => (v == null || v === '' || v === '0' || v === 0 ? null : String(v));

function safeEvent(file, name, playerExtra = [], otherExtra = []) {
  try {
    return dp().parseEvent(file, name, playerExtra, otherExtra) || [];
  } catch (e) {
    throw new Error('Cannot read demo event ' + name + ': ' + e.message, { cause: e });
  }
}

/** Parse events and round structure. Cheap relative to tick parsing. */
function loadDemo(file, buf = fs.readFileSync(file), events = null, pending = null, preview = null, prime = null) {
  // The goal worker already supplies its own batch. The live dashboard
  // otherwise used seven separate event scans before showing the roster.
  if (!events && pending) {
    try {
      const batch = dp().parseEvents(buf, ['round_start', 'round_freeze_end', 'round_end',
        'bomb_planted', 'weapon_fire', 'player_death', 'player_hurt'],
        ['team_num'], ['total_rounds_played', 'is_warmup_period']);
      if (batch.some(e => e.event_name === 'round_freeze_end' && e.total_rounds_played != null) &&
          batch.some(e => e.event_name === 'weapon_fire' && e.user_steamid)) events = batch;
    } catch { /* Older demos still use the individual event calls. */ }
  }
  const event = events ? (_, name) => events.filter(e => e.event_name === name) : safeEvent;
  const header = dp().parseHeader(buf) || {};
  const playerInfo = dp().parsePlayerInfo(buf) || [];

  const fires = event(buf, 'weapon_fire', ['team_num']).map((e) => ({
    tick: e.tick, steamid: sid(e.user_steamid), team: e.user_team_num, weapon: e.weapon, name: e.user_name,
  })).filter((e) => e.steamid);

  const hurts = event(buf, 'player_hurt', ['team_num']).map((e) => ({
    tick: e.tick,
    attacker: sid(e.attacker_steamid), attackerTeam: e.attacker_team_num,
    victim: sid(e.user_steamid), victimTeam: e.user_team_num,
    weapon: e.weapon, dmg: e.dmg_health, armorDmg: e.dmg_armor, hitgroup: e.hitgroup, health: e.health,
  }));

  const deaths = event(buf, 'player_death', ['team_num']).map((e) => ({
    tick: e.tick,
    attacker: sid(e.attacker_steamid), attackerTeam: e.attacker_team_num,
    victim: sid(e.user_steamid), victimTeam: e.user_team_num,
    assister: sid(e.assister_steamid),
    weapon: e.weapon, headshot: !!e.headshot, penetrated: !!e.penetrated,
    thrusmoke: !!e.thrusmoke, attackerblind: !!e.attackerblind, noscope: !!e.noscope,
  }));

  const rounds = buildRounds(
    event(buf, 'round_start'),
    event(buf, 'round_freeze_end', [], ['total_rounds_played', 'is_warmup_period']),
    event(buf, 'round_end'),
    event(buf, 'bomb_planted'),
  );

  const names = new Map();
  for (const p of playerInfo) if (sid(p.steamid)) names.set(sid(p.steamid), { steamid: sid(p.steamid), name: p.name, team: p.team_number });
  // fall back to anyone seen in events (bots etc.)
  for (const f of fires) if (!names.has(f.steamid)) names.set(f.steamid, { steamid: f.steamid, name: f.name || f.steamid, team: f.team });

  // Probe input support while shotreport is running. If it restores a later
  // shot, repeat the probe with the exact same ticks as a synchronous import.
  const extent = () => Math.max(0, ...fires.map(f => f.tick), ...deaths.map(d => d.tick), ...rounds.map(r => r.endTick || 0));
  const buttons = end => {
    const start = rounds[0]?.freezeEndTick || 0;
    return findButtonsProp(buf, Array.from({length:16}, (_,i) =>
      Math.round(start + (((end || start) - start) * (i + 0.5)) / 16)));
  };
  if (preview) preview({ map:header.map_name, players:[...names.values()], rounds:rounds.length });
  const initialEnd = pending ? extent() : null;
  const initialButtons = pending ? buttons(initialEnd) : null;
  // Position queries for all players don't depend on the input property.
  // Leave readiness, timings and duel construction to the annotated events.
  if (prime) prime(fires, makeTickSource(buf, null), { buffer: buf, lastTick: initialEnd, rounds, count: names.size });

  // Do not publish provisional shots. The helper can restore shots missing
  // from weapon_fire, changing both the roster and the last tick.
  function finish(report) {
    engine.annotate(fires, report, [...names.values()]);
    const lastTick = extent();

    const raw = {
      meta: {
        file: path.basename(file), map: header.map_name || 'unknown', server: header.server_name || null,
        tickrate: 64, lastTick, weaponData: require('./weapon-versions').resolve(header.patch_version),
        shotEngine: { version: engine.version, status: report.status },
        coverage: engine.coverage(fires, rounds, report.status),
      },
      players: [...names.values()].filter((p) => p.team === 2 || p.team === 3 || fires.some((f) => f.steamid === p.steamid)),
      rounds, fires, hurts, deaths, prediction:report.prediction,
    };

    raw.meta.buttonsProp = initialEnd === lastTick ? initialButtons : buttons(lastTick);
    raw.meta.hasButtons = !!raw.meta.buttonsProp;
    const tickSource = makeTickSource(buf, raw.meta.buttonsProp, raw.meta.tickrate || 64);
    return { raw, tickSource, buffer: buf };
  }
  return pending ? pending.then(finish) : finish(engine.readShots(file));
}

function buildRounds(starts, freezeEnds, ends, plants) {
  const rounds = new Map();
  for (const f of freezeEnds) {
    if (f.is_warmup_period) continue;
    const idx = Number(f.total_rounds_played ?? rounds.size);
    const start = [...starts].reverse().find((s) => s.tick <= f.tick);
    // a restart replays a round index: keep the latest
    rounds.set(idx, {
      index: idx,
      startTick: start ? start.tick : Math.max(0, f.tick - 20 * 64),
      freezeEndTick: f.tick,
      timelimit: start && start.timelimit ? Number(start.timelimit) : 115,
      endTick: null, winner: null, reason: null, plantTick: null,
    });
  }
  const list = [...rounds.values()].sort((a, b) => a.freezeEndTick - b.freezeEndTick);
  list.forEach((r, i) => {
    const nextStart = list[i + 1] ? list[i + 1].startTick : Infinity;
    const end = ends.find((e) => e.tick >= r.freezeEndTick && e.tick <= nextStart);
    if (end) { r.endTick = end.tick; r.winner = end.winner ?? null; r.reason = end.reason ?? null; }
    const plant = plants.find((p) => p.tick >= r.freezeEndTick && p.tick <= (r.endTick ?? nextStart));
    if (plant) r.plantTick = plant.tick;
    r.nextStartTick = Number.isFinite(nextStart) ? nextStart : null;
  });
  return list;
}

function normState(row) {
  return {
    x: row.X, y: row.Y, z: row.Z,
    vx: row.velocity_X, vy: row.velocity_Y, vz: row.velocity_Z,
    yaw: row.yaw ?? 0, pitch: row.pitch ?? 0,
    team: row.team_num, alive: row.is_alive !== false, health: row.health,
    duck: row.duck_amount ?? 0, scoped: !!row.is_scoped, airborne: !!row.is_airborne,
    weapon: row.active_weapon_name, shotsFired: row.shots_fired ?? null, flash: row.flash_duration ?? 0,
    walking: !!row.is_walking, buttons: row.buttons ?? null,
  };
}

// Key-press data ("buttons", a u64 bitmask that demoparser2 returns as a string) is in
// most CS2 demos but not guaranteed. Probe ticks spread over the whole match, all players.
// Returns the field that carries them in this demo, or null.
const BUTTON_PROPS = ['usercmd_buttonstate_1', 'usercmd_buttons_held', 'buttons'];
function findButtonsProp(buf, probeTicks) {
  for (const prop of BUTTON_PROPS) {
    try {
      const rows = dp().parseTicks(buf, [prop], probeTicks) || [];
      if (rows.some((r) => r[prop] != null && r[prop] !== '')) return prop;
    } catch { /* not supported by this parser / demo */ }
  }
  return null;
}

/**
 * demoparser2 derives velocity_X/Y/Z from the position change between the *requested* ticks,
 * so a lone tick has no velocity and ticks a few apart get absurd speeds. Ask for tick t-1
 * alongside every t and compute the one-tick velocity ourselves.
 */
const MAX_PLAUSIBLE_SPEED = 600; // u/s; more than this between two ticks is a teleport or respawn
function velocityBetween(previous, current, tickrate) {
  if (!previous || ![previous.X, previous.Y, previous.Z, current.X, current.Y, current.Z].every(Number.isFinite)) {
    return [null, null, null];
  }
  const vx = (current.X - previous.X) * tickrate;
  const vy = (current.Y - previous.Y) * tickrate;
  const vz = (current.Z - previous.Z) * tickrate;
  return Math.hypot(vx, vy, vz) > MAX_PLAUSIBLE_SPEED ? [null, null, null] : [vx, vy, vz];
}

function parseWithVelocity(buf, props, ticks, steamids, tickrate = 64, readTicks) {
  const want = new Set(ticks);
  const all = [...new Set(ticks.flatMap((t) => (t > 0 ? [t - 1, t] : [t])))].sort((a, b) => a - b);
  const p = [...new Set([...props.filter((x) => !x.startsWith('velocity_')), 'X', 'Y', 'Z'])];
  const byKey = new Map(), out = [];
  const CHUNK = 20000; // keep each native call's result size bounded
  for (let i = 0; i < all.length; i += CHUNK) {
    for (const r of (readTicks || dp().parseTicks)(buf, p, all.slice(i, i + CHUNK), steamids || null) || []) byKey.set(sid(r.steamid) + '|' + r.tick, r);
  }
  for (const r of byKey.values()) {
    if (!want.has(r.tick)) continue;
    const prev = byKey.get(sid(r.steamid) + '|' + (r.tick - 1));
    const [vx, vy, vz] = velocityBetween(prev, r, tickrate);
    r.velocity_X = vx; r.velocity_Y = vy; r.velocity_Z = vz;
    out.push(r);
  }
  return out.sort((a, b) => a.tick - b.tick);
}

function makeTickSource(buf, buttonsProp, tickrate = 64, readTicks) {
  const dense = buttonsProp ? [...TICK_PROPS, buttonsProp] : TICK_PROPS;
  return function tickSource(ticks, steamids) {
    const out = new Map();
    if (!ticks.length) return out;
    for (const r of parseWithVelocity(buf, steamids ? dense : POS_PROPS, ticks, steamids, tickrate, readTicks)) {
      const id = sid(r.steamid);
      if (!id) continue;
      let m = out.get(r.tick);
      if (!m) out.set(r.tick, (m = new Map()));
      if (buttonsProp) r.buttons = r[buttonsProp];
      m.set(id, normState(r));
    }
    return out;
  };
}

/** Per-tick speed and input timeline of one player for the whole match (overlay gauge). */
/**
 * One compact row per sampled tick for the overlay's always-on HUD:
 * [tick, speed, alive, weapon, scoped, lateral speed (+ = left/A), crouched, airborne, walking, buttons]
 */
const TIMELINE_EVERY = 1;
function timelineRow(t, s) {
  if (!s) return [t, null, 0, null, 0, null, 0, 0, 0, null];
  const yr = ((s.yaw || 0) * Math.PI) / 180;
  const known = Number.isFinite(s.vx) && Number.isFinite(s.vy);
  const lat = known ? Math.round(-s.vx * Math.sin(yr) + s.vy * Math.cos(yr)) : null;
  return [t, known ? Math.round(Math.hypot(s.vx, s.vy)) : null, s.alive === false ? 0 : 1, s.weapon || null, s.scoped ? 1 : 0,
    lat, (s.duck || 0) > 0.5 ? 1 : 0, s.airborne ? 1 : 0, s.walking ? 1 : 0, s.buttons ?? null];
}
function movementColumns(buf, ids, ticks, buttonsProp, withHealth = false) {
  const props = ['yaw', 'is_alive', 'active_weapon_name', 'is_scoped', 'duck_amount', 'is_airborne', 'is_walking', 'X', 'Y', 'Z', ...(buttonsProp ? [buttonsProp] : [])];
  if (withHealth) props.push('health');
  return dp().parseTicks(buf, props, ticks, ids, true, true) || {};
}

// Ask the parser for columns grouped by player. A small group shares one scan
// of the recording and avoids allocating a JS object for every native sample.
function speedTimelines(buf, ids, lastTick, every = TIMELINE_EVERY, buttonsProp = null, tickrate = 64) {
  const timelines = new Map(ids.map(id => [id, []]));
  if (!ids.length) return timelines;
  const previous = new Map();
  const span = Math.min(240000, Math.floor(540000 / ids.length));
  for (let start = 0; start <= lastTick; start += span) {
    const end = Math.min(start + span - 1, lastTick);
    const ticks = lastTick < span ? null : Array.from({ length: end - start + 1 }, (_, i) => start + i);
    const groups = movementColumns(buf, ids, ticks, buttonsProp);
    for (const id of ids) {
      const col = groups[id];
      if (!col?.tick?.length) continue;
      const times = col.tick;
      // Preserve the last sample at each tick, including after a demo restart.
      const indices = times.some((t, i) => i && t < times[i - 1])
        ? Array.from(times.keys()).sort((a, b) => times[a] - times[b]) : null;
      let prev = previous.get(id);
      const rows = timelines.get(id);
      for (let n = 0; n < times.length; n++) {
        const i = indices ? indices[n] : n, tick = times[i];
        if (tick < start || tick > end || times[indices ? indices[n + 1] : n + 1] === tick) continue;
        const pos = { tick, X: col.X?.[i], Y: col.Y?.[i], Z: col.Z?.[i] };
        if (tick % every === 0) {
          const [vx, vy] = velocityBetween(prev?.tick === tick - 1 ? prev : null, pos, tickrate);
          rows.push(timelineRow(tick, {
            vx, vy, yaw: col.yaw?.[i], alive: col.is_alive?.[i], weapon: col.active_weapon_name?.[i],
            scoped: col.is_scoped?.[i], duck: col.duck_amount?.[i], airborne: col.is_airborne?.[i],
            walking: col.is_walking?.[i], buttons: buttonsProp ? col[buttonsProp]?.[i] : null,
          }));
        }
        prev = pos;
      }
      previous.set(id, prev);
    }
  }
  return timelines;
}

function speedTimeline(buf, steamid, ...args) {
  return speedTimelines(buf, [steamid], ...args).get(steamid);
}

module.exports = {
  normState, velocityBetween, loadDemo, makeTickSource, buildRounds, movementColumns, speedTimeline, speedTimelines,
  timelineRow, TIMELINE_EVERY, TICK_PROPS,
};
