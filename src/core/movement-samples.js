'use strict';
const { velocityBetween, timelineRow } = require('./demo-loader');
const { DEFAULTS } = require('./analyze');

// Bound both the retained columns and the largest individual parser result.
function movementPlan({meta, hurts}, count) {
  const last = hurts.reduce((end, hurt) => Math.max(end, hurt.tick), meta.lastTick);
  const end = last + Math.ceil(DEFAULTS.postPadSec * (meta.tickrate || 64));
  const groupSize = Math.min(4, Math.floor(720000 / (end + 1)));
  if (!groupSize || !count || (end + 1) * count > 3600000) return null;
  return {end, groupSize};
}

function sampledSource(samples, end, fallback) {
  return (ticks, ids) => {
    if (!ids || ticks.at(-1) > end || !ids.every(id => samples.has(id))) return fallback(ticks, ids);
    return {get: tick => ({get: id => samples.get(id)?.at(tick)})};
  };
}

// Transfer numeric columns directly. Dictionary indices keep repeated button
// masks and weapon names from becoming a JS string per player per tick.
function packMovement(col = {}, buttonsProp) {
  const ticks = col.tick || [];
  let order;
  if (ticks.some((t, i) => i && t <= ticks[i - 1])) {
    order = Array.from(ticks.keys()).sort((a, b) => ticks[a] - ticks[b]);
    order = order.filter((i, n) => ticks[i] !== ticks[order[n + 1]]);
  }
  const indices = order || ticks.keys();
  const length = order?.length ?? ticks.length;
  const data = { ticks: new Int32Array(length), flags: new Uint8Array(length) };
  const numeric = ['X', 'Y', 'Z', 'yaw', 'health', 'duck_amount'];
  for (const prop of numeric) if (col[prop]) data[prop] = new Float64Array(length);
  const dictionaries = ['active_weapon_name', buttonsProp].map(prop => {
    const values = [], lookup = new Map(), codes = new Uint32Array(length);
    return { prop, values, lookup, codes };
  });
  let n = 0;
  for (const i of indices) {
    data.ticks[n] = ticks[i];
    for (const prop of numeric) if (data[prop]) data[prop][n] = col[prop][i] ?? NaN;
    data.flags[n] = (col.is_alive?.[i] !== false ? 1 : 0) | (col.is_scoped?.[i] ? 2 : 0) |
      (col.is_airborne?.[i] ? 4 : 0) | (col.is_walking?.[i] ? 8 : 0);
    for (const d of dictionaries) {
      const value = col[d.prop]?.[i] ?? null;
      if (!d.lookup.has(value)) { d.lookup.set(value, d.values.length); d.values.push(value); }
      d.codes[n] = d.lookup.get(value);
    }
    n++;
  }
  const [weapon, buttons] = dictionaries;
  return { ...data, weapon: weapon.codes, weapons: weapon.values, button: buttons.codes, buttons: buttons.values };
}

function movementReader(data, tickrate) {
  const { ticks } = data;
  function number(col, i) {
    const v = col?.[i];
    return Number.isNaN(v) ? null : v;
  }
  function position(i) {
    return { X: number(data.X, i), Y: number(data.Y, i), Z: number(data.Z, i) };
  }
  function sample(i) {
    const pos = position(i);
    const prev = i > 0 && ticks[i - 1] === ticks[i] - 1 ? position(i - 1) : null;
    const [vx, vy, vz] = velocityBetween(prev, pos, tickrate);
    const flags = data.flags[i];
    return { vx, vy, vz, x: pos.X, y: pos.Y, z: pos.Z, yaw: number(data.yaw, i) ?? 0,
      health: number(data.health, i), duck: number(data.duck_amount, i) ?? 0,
      alive: !!(flags & 1), scoped: !!(flags & 2), airborne: !!(flags & 4), walking: !!(flags & 8),
      weapon: data.weapons[data.weapon[i]], buttons: data.buttons[data.button[i]] };
  }
  return {
    at(tick) {
      const offset = tick - ticks[0];
      if (ticks[offset] === tick) return sample(offset);
      let lo = 0, hi = ticks.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (ticks[mid] < tick) lo = mid + 1; else hi = mid;
      }
      return ticks[lo] === tick ? sample(lo) : undefined;
    },
    timeline(lastTick, every) {
      const rows = [];
      for (let i = 0; i < ticks.length && ticks[i] <= lastTick; i++) {
        if (ticks[i] >= 0 && ticks[i] % every === 0) rows.push(timelineRow(ticks[i], sample(i)));
      }
      return rows;
    },
  };
}

module.exports = { packMovement, movementReader, movementPlan, sampledSource };
