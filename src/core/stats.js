'use strict';
(function () { // scoped: this file is also loaded as a plain <script> in the dashboard
/**
 * DuelLens-style counters. Counters (not ratios) so that results from many demos
 * and many players can be summed and turned into rates afterwards.
 */
const COLUMNS = [
  // key, label, kind (n = number, p = percent, f = float), tooltip
  ['duels', 'Duels', 'n', 'Duels the player took part in'],
  ['won', 'Won', 'n', 'Duels the player won (killed the opponent; trades count as half)'],
  ['winPct', 'Win %', 'p', 'Won / decided duels'],
  ['shotsFired', 'Shots fired', 'n', 'Gun shots fired during duels'],
  ['unknownSpeedShots', 'Unknown speed', 'n', 'Shots excluded from movement statistics'],
  ['shotsHit', 'Shots hit', 'n', 'Shots that damaged the duel opponent'],
  ['shotsMissed', 'Shots missed', 'n', ''],
  ['hitPct', 'Hit %', 'p', 'Shots hit / shots fired'],
  ['inaccuratePct', 'Inaccurate % of shots', 'p', 'Shots fired above 34% of the weapon\'s max speed (running shots)'],
  ['inaccurateHitPct', '% of inaccurate shots that hit', 'p', 'Lucky shots: running shots that still did damage'],
  ['firstShotInaccuratePct', 'First shot inaccurate %', 'p', 'Duels where the first bullet was fired while running'],
  ['firstShotSpeedAvg', 'First shot speed avg (u/s)', 'f', 'Average speed when the first bullet of a duel left the gun'],
  ['firstShotStoppedPct', 'First shot stopped %', 'p', 'Duels where the player had fully stopped (≤10% of max speed) on the first shot'],
  ['avgSpeed2s', 'Avg speed 2s (u/s)', 'f', 'Average speed in the 2 s before the first shot'],
  ['medianStillMs', 'Still before shot (median ms)', 'f', 'How long the player had been at accurate speed when the first bullet left the gun'],
  ['adadPct', 'AD-AD %', 'p', 'Duels with at least two left/right strafe reversals'],
  ['taggedPct', 'Tagged-accurate %', 'p', 'Accurate shots that were only accurate because an enemy hit slowed the player'],
  ['apmAvg', 'APM avg', 'f', 'Key presses per minute during duels (only demos with input data)'],
  ['readyPct', 'Ready shots %', 'p', 'Share of judged shots without a movement, air or recovery penalty'],
  ['burstReadyPct', 'Ready first bullets %', 'p', 'Share of judged burst openers without a movement, air or recovery penalty'],
  ['recovering', 'Recovering', 'n', 'Burst openers with a residual weapon penalty'],
];

function emptyCounters() {
  return { duels: 0, won: 0, decided: 0, shotsFired: 0, shotsHit: 0, inaccurate: 0, inaccurateHit: 0, accurate: 0, tagged: 0,
    judged: 0, ready: 0, burstJudged: 0, burstReady: 0, recovering: 0,
    firstShots: 0, firstInaccurate: 0, firstStopped: 0, firstSpeedSum: 0, avg2sSum: 0, avg2sN: 0, adad: 0, apmSum: 0, apmN: 0, stillMs: [], speedHist: new Array(10).fill(0),
    // speed when the bullet left the gun, in 5% steps of the weapon's max speed (last bucket also holds anything faster)
    firstSpeedDist: new Array(DIST_BUCKETS).fill(0), shotSpeedDist: new Array(DIST_BUCKETS).fill(0) };
}
const DIST_BUCKETS = 20;
const distBucket = (ratio) => Math.max(0, Math.min(DIST_BUCKETS - 1, Math.floor((ratio || 0) * DIST_BUCKETS)));
// fixed-length numeric arrays that merge element-wise
const HIST_KEYS = ['speedHist', 'firstSpeedDist', 'shotSpeedDist'];

/**
 * filter: 'all'  -> every duel, every shot
 *         'cope' -> the video's rules: rifles + Deagle only, duels that ended in a kill,
 *                   and only bullets fired in the 2 s before that kill
 */
function countersFromDuels(duels, filter = 'all', tickrate = 64) {
  const c = emptyCounters();
  for (const d0 of duels) {
    let d = d0;
    if (filter === 'cope') {
      const killTick = d0.killTick ?? d0.deathTick;
      if (!d0.copeWeapon || killTick == null) continue;
      const shots = d0.shots.filter((s) => s.tick >= killTick - 2 * tickrate && s.tick <= killTick);
      d = { ...d0, shots };
    }
    c.duels++;
    if (d.outcome === 'won') { c.won++; c.decided++; } else if (d.outcome === 'traded') { c.won += 0.5; c.decided++; } else if (d.outcome === 'lost') c.decided++;
    for (const s of d.shots) {
      c.shotsFired++;
      if (s.hit) c.shotsHit++;
      if (s.verdict && s.shotAccurate != null) {
        c.judged++;
        if (s.shotAccurate) c.ready++;
        if (s.verdict === 'recovering') c.recovering++;
        if (s.burstShot === 1) {
          c.burstJudged++;
          if (s.shotAccurate) c.burstReady++;
        }
      }
      if (s.speedRatio == null) continue;
      c.speedHist[Math.max(0, Math.min(9, Math.floor((s.speedRatio || 0) * 10)))]++;
      c.shotSpeedDist[distBucket(s.speedRatio)]++;
      if (s.accurate) { c.accurate++; if (s.taggedSlowdown) c.tagged++; } else { c.inaccurate++; if (s.hit) c.inaccurateHit++; }
    }
    if (d.shots.length && d.shots[0].speed != null) {
      c.firstShots++;
      c.firstSpeedDist[distBucket(d.shots[0].speedRatio)]++;
      if (!d.shots[0].accurate) c.firstInaccurate++;
      if (d.firstShotStopped) c.firstStopped++;
      c.firstSpeedSum += d.shots[0].speed;
      if (d.stillBeforeShotMs != null) c.stillMs.push(d.stillBeforeShotMs);
    }
    if (d.avgSpeed2s != null) { c.avg2sSum += d.avgSpeed2s; c.avg2sN++; }
    if (d.adad) c.adad++;
    if (d.apm != null) { c.apmSum += d.apm; c.apmN++; }
  }
  return c;
}

function mergeCounters(a, b) {
  const o = emptyCounters();
  for (const k of Object.keys(o)) {
    if (HIST_KEYS.includes(k)) o[k] = o[k].map((_, i) => ((a[k] && a[k][i]) || 0) + ((b[k] && b[k][i]) || 0));
    else o[k] = Array.isArray(o[k]) ? [...a[k], ...b[k]] : (a[k] ?? 0) + (b[k] ?? 0);
  }
  return o;
}

const r = (n, d) => (d ? n / d : null);
function median(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

function shares(hist) {
  if (!hist) return null;
  const n = hist.reduce((a, b) => a + b, 0);
  return n ? hist.map((v) => v / n) : null;
}

function rates(c) {
  return {
    readyPct: r(c.ready, c.judged), burstReadyPct: r(c.burstReady, c.burstJudged),
    recovering: c.judged ? c.recovering : null,
    duels: c.duels, won: c.won, winPct: r(c.won, c.decided),
    shotsFired: c.shotsFired, shotsHit: c.shotsHit, shotsMissed: c.shotsFired - c.shotsHit, hitPct: r(c.shotsHit, c.shotsFired),
    unknownSpeedShots: c.shotsFired - c.accurate - c.inaccurate,
    inaccuratePct: r(c.inaccurate, c.accurate + c.inaccurate), inaccurateHitPct: r(c.inaccurateHit, c.inaccurate),
    firstShotInaccuratePct: r(c.firstInaccurate, c.firstShots),
    firstShotSpeedAvg: c.firstShots ? c.firstSpeedSum / c.firstShots : null,
    firstShotStoppedPct: r(c.firstStopped, c.firstShots),
    avgSpeed2s: c.avg2sN ? c.avg2sSum / c.avg2sN : null,
    medianStillMs: median(c.stillMs),
    adadPct: r(c.adad, c.duels), taggedPct: r(c.tagged, c.accurate),
    apmAvg: c.apmN ? c.apmSum / c.apmN : null,
    speedHist: c.speedHist ? c.speedHist.slice() : null,
    // share of first bullets / of all bullets per 5% speed bucket (0..1), null without data
    firstSpeedDist: shares(c.firstSpeedDist),
    shotSpeedDist: shares(c.shotSpeedDist),
  };
}

function toCsv(rows, extraCols = []) {
  const cols = [...extraCols, ...COLUMNS.map((c) => c[0])];
  const head = [...extraCols, ...COLUMNS.map((c) => c[1])];
  const esc = (value) => {
    if (value == null) return '';
    if (typeof value === 'number') return String(Math.round(value * 10000) / 10000);
    let text = String(value);
    if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  return [head.map(esc).join(','), ...rows.map((row) => cols.map((k) => esc(row[k])).join(','))].join('\n');
}

const StatsApi = { COLUMNS, DIST_BUCKETS, emptyCounters, countersFromDuels, mergeCounters, rates, toCsv };
if (typeof module === 'object' && module.exports) module.exports = StatsApi;
else window.Stats = StatsApi; // also loaded by the dashboard for column labels and CSV
})();
