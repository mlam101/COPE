'use strict';

const ReviewInsights = (() => {
  // Keep the scope of the original chart (duel shots). Never infer a
  // mechanical verdict from a hit or from the rounded speed alone.
  // Only time a crossing visible on the 2D speed trace. In particular,
  // standing on the limit for several ticks is not a new stop every tick.
  // Signed time = shot tick minus the first tick at or below the limit.
  // Above the limit we can only measure a future crossing, never infer intent.
  function crossingDelay(trace, shot, within) {
    if (shot.airborne || trace.get(shot.tick)?.air || !Number.isInteger(shot.tick)) return null;
    for (let step = 1; step <= trace.size; step++) {
      const sample = trace.get(shot.tick + (within ? -step : step));
      if (!sample || !Number.isFinite(sample.speed) || !Number.isFinite(sample.limit) ||
          sample.speed < 0 || sample.air || Math.round(sample.limit * 10) !== Math.round(shot.limit * 10)) return null;
      if (within && sample.speed > sample.limit) return step - 1;
      if (!within && sample.speed <= sample.limit) return -step;
    }
    return null;
  }
  function windowStats(duels, firstOnly = false) {
    const measured = [], under = [], ready = [], timed = [];
    let missing = 0;
    for (const d of duels) {
      const trace = new Map((d.speedTrace || []).map(s => [s.tick, s]));
      for (const f of firstOnly ? d.shots.slice(0, 1) : d.shots) {
        const within = f.withinLimit ?? f.accurate;
        if (!Number.isFinite(f.speed) || f.speed < 0 || !Number.isFinite(f.limit) ||
            f.limit <= 0 || typeof within !== 'boolean') {
          missing++;
          continue;
        }
        const confirmed = f.shotAccurate === true && f.verdictSource !== 'local';
        const group = !within ? 'over' : confirmed ? 'ready' : 'other';
        const shot = { d, f, tick: f.tick, ratio: f.speed / f.limit, group, ticks: crossingDelay(trace, f, within) };
        measured.push(shot);
        if (!within) continue;
        under.push(shot);
        if (!confirmed) continue;
        ready.push(shot);
        if (shot.ticks != null) timed.push(shot);
      }
    }
    measured.sort((a,b) => a.tick - b.tick);
    ready.sort((a,b) => a.tick - b.tick);
    const instant = ready.filter(s => s.ratio >= .9 && s.ticks === 0);
    return { measured, under, ready, timed, missing, instant };
  }

  // Count outwards from the threshold on each side. The selected value
  // is inclusive, including ties and observations exactly at the limit.
  function proximity(values, start, end, speed, above) {
    const freq = new Map(), counts = new Map();
    for (const x of values) freq.set(x, (freq.get(x) || 0) + 1);
    const descending = speed ? !above : above;
    let k = descending ? values.length : 0;
    const steps = [[start, k]];
    for (const [x, count] of [...freq].sort((a,b) => a[0] - b[0])) {
      steps.push([x, k]);
      counts.set(x, descending ? k : k + count);
      k += descending ? -count : count;
      steps.push([x, k]);
    }
    steps.push([end, k]);
    return { steps, counts };
  }

  // Replay windows include pre-roll and often overlap. Use the actual
  // contacts instead. Both endpoints are part of the encounter.
  function bounds(d) {
    const start = d.firstContactTick ?? d.startTick;
    return { start, end: d.lastContactTick ?? d.endTick ?? start };
  }
  function phase({ start, end }, tick) {
    return tick < start ? 'future' : tick > end ? 'past' : 'active';
  }
  function nearest(rows, tick, round) {
    let best, distance = Infinity;
    for (const row of rows) {
      if (row.duel.round !== round) continue;
      const gap = Math.max(row.start - tick, tick - row.end, 0);
      if (gap < distance) { distance = gap; best = row; }
    }
    return best;
  }

  return { windowStats, proximity, bounds, phase, nearest };
})();

if (typeof module !== 'undefined') module.exports = ReviewInsights;
