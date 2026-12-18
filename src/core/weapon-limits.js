'use strict';
// A single speed table and name lookup for the analyzer and the replay overlay.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../renderer/shared/spread-data'));
  else root.WeaponLimits = factory(root.SpreadData);
})(typeof self !== 'undefined' ? self : this, function (bundled) {
  const ratio = 0.34;
  const aliases = new Map();
  const normalize = s => String(s).toLowerCase().replace(/^weapon_/, '').replace(/[^a-z0-9]/g, '');
  for (const [key, w] of Object.entries(bundled.weapons)) {
    aliases.set(normalize(w.name), key);
    aliases.set(normalize(key), key);
  }
  function table(catalog) {
    return Object.fromEntries(Object.entries(catalog.weapons).map(([key, w]) =>
      [key, w.mode === 'Scoped' ? [w.maxSpeed, w.alt.maxSpeed] : [w.maxSpeed]]));
  }
  const defaults = table(bundled);
  function speed(weapon, scoped, speeds = defaults) {
    const key = aliases.get(normalize(weapon));
    if (!key) return null;
    const pair = speeds?.[key] ?? defaults[key];
    return scoped && pair[1] ? pair[1] : pair[0];
  }
  function limit(weapon, scoped, speeds) {
    const n = speed(weapon, scoped, speeds);
    return n == null ? null : n * ratio;
  }
  return { ratio, table, speed, limit };
});
