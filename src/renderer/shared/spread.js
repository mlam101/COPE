'use strict';
/**
 * First-bullet spread model for the Spread lab.
 * Inaccuracy (milliradians) = base + move * f(x), with x the speed above the
 * 34% threshold, normalised to 95% of max speed, and f(x) = x^(1/3) (the penalty
 * is front-loaded: most of it arrives before shift-walk speed).
 * Weapon numbers are APPROXIMATIONS chosen to reproduce the behaviour shown in
 * the reference video; they are editable in the UI.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Spread = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const WEAPONS = {
    ak47: { name: 'AK-47', maxSpeed: 215, base: 7, move: 185 },
    m4a1: { name: 'M4A4', maxSpeed: 225, base: 5.5, move: 150 },
    m4a1_silencer: { name: 'M4A1-S', maxSpeed: 225, base: 5, move: 140 },
    galilar: { name: 'Galil AR', maxSpeed: 215, base: 7, move: 160 },
    famas: { name: 'FAMAS', maxSpeed: 220, base: 6, move: 150 },
    aug: { name: 'AUG (scoped)', maxSpeed: 220, base: 4.5, move: 150 },
    sg556: { name: 'SG 553 (scoped)', maxSpeed: 210, base: 4.5, move: 160 },
    deagle: { name: 'Desert Eagle', maxSpeed: 230, base: 9, move: 260 },
    awp: { name: 'AWP (scoped)', maxSpeed: 100, base: 1, move: 230 },
    ssg08: { name: 'SSG 08 (scoped)', maxSpeed: 230, base: 2, move: 180 },
    usp_silencer: { name: 'USP-S', maxSpeed: 240, base: 8, move: 120 },
    glock: { name: 'Glock-18', maxSpeed: 240, base: 10, move: 100 },
  };
  const RANGES = [{ name: 'Close', units: 254 }, { name: 'Mid', units: 654 }, { name: 'Long', units: 1142 }];
  const THRESHOLD = 0.34, FULL = 0.95;

  function penaltyFraction(speedPct) {
    const x = Math.max(0, Math.min(1, (speedPct / 100 - THRESHOLD) / (FULL - THRESHOLD)));
    return Math.cbrt(x);
  }
  function inaccuracy(w, speedPct, crouched) {
    return w.base * (crouched ? 0.75 : 1) + w.move * penaltyFraction(speedPct);
  }
  function radiusAt(mrad, dist) { return dist * Math.tan(mrad / 1000); }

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

  /** Bullets land at a uniform angle and a uniform fraction of the radius (centre-weighted, like CS). */
  function simulate(radius, n = 4000, seed = 1) {
    const r = rng(seed);
    let hit = 0, head = 0;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, d = r() * radius;
      const x = Math.cos(a) * d, y = Math.sin(a) * d;
      const h = hitTest(x, y);
      if (h) hit++;
      if (h === 'head') head++;
      if (i < 120) pts.push([x, y, h]);
    }
    return { hit: hit / n, head: head / n, pts };
  }
  const oneIn = (p) => (p > 0 ? `1 in ${(1 / p).toFixed(1).replace(/\.0$/, '')}` : 'never');

  return { WEAPONS, RANGES, THRESHOLD, penaltyFraction, inaccuracy, radiusAt, simulate, hitTest, HEAD_R, RECTS, oneIn };
});
