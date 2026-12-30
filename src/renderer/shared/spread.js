'use strict';
// A grounded, recovered first shot. The game stores cone slopes, not angles.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./spread-data'));
  else root.Spread = factory(root.SpreadData);
})(typeof self !== 'undefined' ? self : this, function (data) {
  const WEAPONS = data.weapons;
  const RANGES = [{ name: 'Close', units: 254 }, { name: 'Mid', units: 654 }, { name: 'Long', units: 1142 }];
  const THRESHOLD = 34, FULL = 95, WALK = 52;

  function profile(key, alt, weapons = WEAPONS) {
    const w = weapons[key];
    return { ...w, ...(alt && w.alt), key, secondary: !!(alt && w.alt) };
  }

  function penaltyFraction(speedPct, walking = false) {
    const x = Math.max(0, Math.min(1, (speedPct - THRESHOLD) / (FULL - THRESHOLD)));
    return walking ? x : x ** 0.25;
  }
  function inaccuracy(w, speedPct, crouched, walking = false) {
    return (crouched ? w.crouch : w.base) + w.move * penaltyFraction(speedPct, walking && !crouched);
  }
  function radiusAt(slope, dist) { return dist * slope / 1000; }

  // Only constrain sustained motion. A demo sample can be above either cap.
  function steady(pct, crouch, walk) {
    const cap = crouch ? THRESHOLD : walk ? WALK : 100;
    return { cap, pct: Math.max(0, Math.min(cap, Number(pct) || 0)) };
  }

  // Illustration, not a tick simulation. At 0 we are still walking. Once
  // Shift is released the unmodified curve applies while speed falls.
  function transition(w, start, phase, release) {
    const t = Math.min(1, Math.max(0, phase / 100));
    const from = Math.max(THRESHOLD, Math.min(WALK, start));
    const pct = THRESHOLD + (from - THRESHOLD) * (1 - t);
    const base = (1 - t) * w.base + t * w.crouch;
    const move = w.move * penaltyFraction(pct, !release || t === 0);
    return { pct, base, move, error: base + move };
  }

  function comparison(w, shots, player, stance, movingOnly) {
    const rows = [];
    for (const shot of shots) {
      if (shot.weapon !== w.key || (w.alt && shot.mode !== Number(w.secondary)) ||
          (player && player !== shot.steamid)) continue;
      const pose = shot.ducking ? 'duck' : shot.walking ? 'walk' : 'stand';
      const pct = shot.speed * 100 / w.maxSpeed;
      if ((stance && stance !== pose) || (movingOnly && pct <= THRESHOLD)) continue;
      const expected = w.move * penaltyFraction(pct, pose === 'walk');
      rows.push({ ...shot, pct, pose, expected, delta: shot.move - expected });
    }
    return rows;
  }

  // Target silhouette, crosshair (0,0) on the head centre, units, y up.
  const HEAD_R = 4.5;
  const RECTS = [
    [-8, -28, 8, -6],   // chest / neck
    [-7, -40, 7, -28],  // stomach
    [-12, -34, -8, -8], [8, -34, 12, -8], // arms
    [-7, -72, -1, -40], [1, -72, 7, -40], // legs
  ];
  function hitTest(x, y) {
    if (x * x + y * y <= HEAD_R * HEAD_R) return 'head';
    for (const [x0, y0, x1, y1] of RECTS) if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return 'body';
    return null;
  }
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  // Reuse unit samples across ranges and slider updates. Inaccuracy and
  // intrinsic spread contribute independent offsets in the target plane.
  function samples(exponent) {
    const random = rng(7);
    const vectors = new Float64Array(8192 * 4);
    for (let i = 0; i < vectors.length; i += 2) {
      const angle = random() * Math.PI * 2;
      const r = exponent === 1 ? random() : 1 - random() ** exponent;
      vectors[i] = Math.cos(angle) * r;
      vectors[i + 1] = Math.sin(angle) * r;
    }
    return vectors;
  }
  const clouds = new Map();
  function simulate(w, error, dist) {
    const exponent = w.key === 'negev' ? 8 : w.key === 'revolver' && w.secondary ? 2 : 1;
    if (!clouds.has(exponent)) clouds.set(exponent, samples(exponent));
    const vectors = clouds.get(exponent);
    const aim = radiusAt(error, dist), spread = radiusAt(w.spread, dist);
    const pts = [];
    let hit = 0, head = 0;
    for (let i = 0; i < vectors.length; i += 4) {
      const x = vectors[i] * aim + vectors[i + 2] * spread;
      const y = vectors[i + 1] * aim + vectors[i + 3] * spread;
      const h = hitTest(x, y);
      if (h) hit++;
      if (h === 'head') head++;
      if (pts.length < 120) pts.push([x, y, h]);
    }
    const n = vectors.length / 4;
    return { hit: hit / n, head: head / n, pts, radius: aim + spread };
  }

  return { WEAPONS, version: data.version, RANGES, THRESHOLD, FULL, WALK, profile,
    steady, transition, comparison, penaltyFraction, inaccuracy, radiusAt, simulate, hitTest, HEAD_R, RECTS };
});
