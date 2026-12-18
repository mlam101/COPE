'use strict';

const DuelSearch = (() => {
  const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const weaponKey = value => fold(value).replace(/[\s_-]/g, '');
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const sortable = new Set(['id', 'demo', 'map', 'r', 'enemy', 'side', 'result', 'gun', 'damage', 'delay']);

  function find(history, filter, { shortFile, weapon, label }) {
    const rows = [];
    const enemy = fold(filter.enemy), demo = fold(filter.demo), gun = weaponKey(filter.gun);
    history.forEach((h, index) => {
      const file = shortFile(h);
      if ((filter.key && h.key !== filter.key) || (filter.map && filter.map !== h.map)
        || (demo && !fold(file).includes(demo))) return;
      for (const d of h.duels) {
        if ((filter.side && String(d.side) !== filter.side)
          || (enemy && !fold(d.enemy).includes(enemy))
          || (filter.result && d.outcome !== filter.result)
          || (filter.weapon && d.weapon !== filter.weapon)
          || (filter.round && d.r !== Number(filter.round))
          || (filter.number && d.id !== Number(filter.number))
          || (filter.minimum && !(d.damage != null && d.damage >= Number(filter.minimum)))
          || (filter.maximum && !(d.delay != null && d.delay <= Number(filter.maximum)))
          || (filter.opening && !d.opening)
          || (filter.flash && !d.flash)
          || (filter.over && d.speed !== false)) continue;
        const display = weapon(d.weapon);
        if (gun && !weaponKey(display).includes(gun) && !weaponKey(d.weapon).includes(gun)) continue;
        rows.push({ ...d, index, demo: file, map: h.map, gun: display, result: label(d.outcome) });
      }
    });
    const key = filter.sort;
    if (sortable.has(key)) {
      rows.sort((a, b) => {
        const x = a[key], y = b[key];
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        const delta = typeof x === 'number' ? x - y : collator.compare(x, y);
        return filter.desc ? -delta : delta;
      });
    }
    return rows;
  }

  // Saved searches used a single context before the independent toggles.
  function restore({ context, ...filter }) {
    if (['opening', 'flash', 'over'].includes(context)) filter[context] = true;
    return filter;
  }
  return { find, restore };
})();
if (typeof module !== 'undefined') module.exports = DuelSearch;
