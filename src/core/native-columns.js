'use strict';
// A single bounded read can supply both the 2D grid and the sparse snapshots
// used by the duel engine. Only the latter need ordinary JS row objects.
const { makeTickSource, movementColumns, TICK_PROPS, normState, velocityBetween } = require('./demo-loader');
const { withSharedPositions } = require('./batch');

function nativeReader() {
  if (process.platform === 'win32' && process.arch === 'x64')
    return require('../native/demoparser2.win32-x64-msvc.node');
}

function groupColumns(columns) {
  const groups = new Map();
  for (const column of columns) {
    const { player, prop, values } = column;
    if (!groups.has(player)) groups.set(player, Object.create(null));
    const group = groups.get(player);
    if (group[prop] || !(values instanceof Float64Array)) throw Error('Unexpected native column');
    group[prop] = column;
  }
  for (const group of groups.values()) {
    if (!group.tick || Object.values(group).some(col => col.values.length !== group.tick.values.length))
      throw Error('Unaligned native columns');
  }
  return groups;
}

function cell(column, i) {
  if (!column) return undefined;
  const n = column.values[i];
  if (!Number.isFinite(n)) return null;
  if (column.boolean) return !!n;
  return column.dictionary ? column.dictionary[n] : n;
}

function movement(file, ids, ticks, buttonsProp) {
  const reader = nativeReader();
  if (reader?.parseColumns) {
    const props = ['yaw', 'is_alive', 'active_weapon_name', 'is_scoped', 'duck_amount',
      'is_airborne', 'is_walking', 'X', 'Y', 'Z', 'health'];
    if (buttonsProp) props.push(buttonsProp);
    try {
      const result = Object.create(null);
      for (const [id, group] of groupColumns(reader.parseColumns(file, props, ticks, ids))) {
        const col = result[id] = Object.create(null);
        for (const [name, field] of Object.entries(group)) {
          col[name] = field.boolean || field.dictionary
            ? Array.from(field.values, (_, i) => cell(field, i)) : field.values;
        }
      }
      return result;
    } catch { /* Older field types still use the general parser below. */ }
  }
  // The generic JSON path has a larger per-cell memory footprint.
  const limit = Math.max(1, Math.floor(720000 / Math.max(ticks.length, 1)));
  const result = Object.create(null);
  for (let i = 0; i < ids.length; i += limit)
    Object.assign(result, movementColumns(file, ids.slice(i, i + limit), ticks, buttonsProp, true));
  return result;
}

function grid(lastTick) {
  const step = Math.max(8, Math.ceil(lastTick / 40000));
  return { step, length: Math.floor(lastTick / step) + 1 };
}

function collect(groups, wanted, starts, lastTick) {
  const { step, length } = grid(lastTick);
  const tracks = {}, rows = [], lineup = [];
  for (const [steamid, group] of groups) {
    const fields = Object.values(group);
    const ticks = group.tick.values;
    for (let i = 0; i < ticks.length; i++) {
      const tick = ticks[i];
      if (wanted.has(tick)) {
        const row = { steamid };
        for (const column of fields) row[column.prop] = cell(column, i);
        rows.push(row);
        if (starts.has(tick)) lineup.push(row);
      }
      if (tick < 0 || tick > lastTick || tick % step || !cell(group.is_alive, i)) continue;
      const team = cell(group.team_num, i);
      if (team !== 2 && team !== 3) continue;
      const x = cell(group.X, i), y = cell(group.Y, i), z = cell(group.Z, i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const track = tracks[steamid] ??= new Float32Array(length * 6);
      const n = 6 * (tick / step);
      track[n] = x; track[n+1] = y; track[n+2] = z;
      track[n+3] = cell(group.yaw, i); track[n+4] = team; track[n+5] = cell(group.health, i);
    }
  }
  return { rows, lineup, board: { lastTick, step, tracks } };
}

// The shot helper may restore a later shot or a missing tick. Only reuse
// the grid when its extent still matches, and always allow extra lookups.
function primePositions(fires, fallback, { buffer, lastTick, rounds, count }, reader = nativeReader()) {
  const ordinary = () => {
    const positions = withSharedPositions({ fires }, fallback);
    positions([], null);
    return { positions };
  };
  if (!reader?.parseColumns || !Number.isSafeInteger(lastTick) || lastTick < 1 || lastTick > 8000000)
    return ordinary();
  const starts = new Set(rounds.map(r => r.freezeEndTick).filter(Number.isSafeInteger));
  const times = [...new Set([...fires.map(f => f.tick), ...starts])];
  const { step, length } = grid(lastTick);
  if (times.length > 10000 || (length + 2 * times.length) * Math.max(count, 12) > 720000)
    return ordinary();
  try {
    let shared;
    const read = (buf, props, ticks) => {
      const wanted = new Set(ticks);
      const union = new Set(wanted);
      for (let i = 0; i < length; i++) union.add(i * step);
      const columns = reader.parseColumns(buf, [...props, 'team_clan_name'], [...union], null);
      shared = collect(groupColumns(columns), wanted, starts, lastTick);
      return shared.rows;
    };
    const cache = makeTickSource(buffer, null, 64, read)(times, null);
    if (!cache.size || !Object.keys(shared.board.tracks).length) throw Error('Empty position grid');
    shared.rows = null;
    const positions = (ticks, ids) => {
      if (ids) return fallback(ticks, ids);
      const missing = ticks.filter(t => !cache.has(t));
      if (missing.length) for (const [t, states] of fallback(missing, null)) cache.set(t, states);
      return new Map(ticks.filter(t => cache.has(t)).map(t => [t, cache.get(t)]));
    };
    return { positions, lineup: shared.lineup, board: shared.board };
  } catch { return ordinary(); }
}

// The first duel view asks about only two players at a time. Avoid building
// JS objects for all opponents at every tick of every duel.
function duelSamples(buffer, meta, ticks, ids, fallback, reader = nativeReader()) {
  if (!reader?.parseColumns || !ticks.length || !ids?.length || ticks.length * ids.length > 360000)
    return fallback(ticks, ids);
  const props = TICK_PROPS.filter(name => !name.startsWith('velocity_'));
  if (meta.buttonsProp) props.push(meta.buttonsProp);
  const requested = new Set(ticks);
  for (const tick of ticks) if (tick > 0) requested.add(tick - 1);
  try {
    const groups = groupColumns(reader.parseColumns(buffer, props, [...requested], ids));
    if (!groups.size) throw Error('Empty duel samples');
    const lookups = new Map();
    for (const [id, group] of groups) {
      const byTick = new Map();
      for (const [i, t] of group.tick.values.entries()) byTick.set(t, i);
      const fields = Object.values(group);
      lookups.set(id, t => {
        const i = byTick.get(t);
        if (i == null) return;
        const row = {};
        for (const field of fields) row[field.prop] = cell(field, i);
        const j = byTick.get(t - 1);
        const prev = j == null ? null : { X: cell(group.X,j), Y: cell(group.Y,j), Z: cell(group.Z,j) };
        [row.velocity_X, row.velocity_Y, row.velocity_Z] = velocityBetween(prev, row, meta.tickrate || 64);
        if (meta.buttonsProp) row.buttons = row[meta.buttonsProp];
        return normState(row);
      });
    }
    return { get: t => ({ get: id => lookups.get(id)?.(t) }) };
  } catch { return fallback(ticks, ids); }
}

module.exports = { duelSamples, movement, primePositions, grid, groupColumns, collect };
