'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { windowStats, proximity, phase, bounds, nearest } = require('../src/renderer/dashboard/review-insights');

test('speed proximity counts from 34% in both directions, including exact ties', () => {
  const left = proximity([34, 24, 24, 30, 0], 0, 34, true, false);
  const right = proximity([60, 35, 38, 38], 34, 100, true, true);
  assert.deepEqual([...left.counts], [[0, 5], [24, 4], [30, 2], [34, 1]]);
  assert.deepEqual([...right.counts], [[35, 1], [38, 3], [60, 4]]);
  assert.deepEqual(left.steps.at(-1), [34, 0]);
  assert.deepEqual(right.steps[0], [34, 0]);
  assert.deepEqual(right.steps.at(-1), [100, 4]);
});

test('delay proximity counts from the crossing, keeping early and late shots separate', () => {
  const early = proximity([-3, -1, -2, -1], -4, 0, false, true);
  const late = proximity([3, 0, 0, 1], 0, 4, false, false);
  assert.deepEqual([...early.counts], [[-3, 4], [-2, 3], [-1, 2]]);
  assert.deepEqual([...late.counts], [[0, 2], [1, 3], [3, 4]]);
});

const shot = (speed, more = {}) => ({ speed, limit: 80, tick: 100, withinLimit: speed <= 80,
  shotAccurate: true, verdictSource: 'fire_bullets', ...more });
const step = (tick, speed, more = {}) => ({ tick, speed, limit: 80, ...more });

test('the movement limit, mechanical verdict and hit rate are distinct', () => {
  const shots = [shot(80, { hit: false }), shot(72), shot(60), shot(40), shot(20), shot(0),
    shot(55, { shotAccurate: false, hit: true }), shot(50, { verdictSource: 'local' }),
    shot(85, { hit: true }), shot(null), shot(1, { limit: 0 })];
  const s = windowStats([{ shots }]);
  assert.equal(s.measured.length, 9);
  assert.equal(s.missing, 2);
  assert.equal(s.under.length, 8);
  assert.equal(s.ready.length, 6);
  assert.deepEqual(s.ready.map(s => s.ratio), [1, .9, .75, .5, .25, 0]);
  assert.equal(s.timed.length, 0);
  assert.equal(windowStats([{ shots: [] }, { shots }], true).measured.length, 1);
});

test('only observed crossings count, including a shot exactly on the threshold', () => {
  const sample = (trace, speed = 80) => ({ shots: [shot(speed, { stoppedBeforeMs: 0 })], speedTrace: trace });
  const s = windowStats([
    sample([step(99, 81)]), sample([step(98, 81), step(99, 80)]), sample([step(99, 90)], 50),
    sample([step(99, 80)]), sample([step(98, 90)]), sample([step(99, 85, { air: true })]),
    sample([step(99, 85, { limit: 75 })]),
  ]);
  assert.deepEqual(s.timed.map(s => s.ticks), [0, 1, 0]);
  assert.equal(s.instant.length, 1);
  assert.equal(s.instant[0].f.speed, 80);
});

test('above-limit shots use the next observed crossing, with a negative sign and no extrapolation', () => {
  const sample = (speedTrace, extra) => ({ shots: [shot(90, extra)], speedTrace });
  const s = windowStats([
    sample([step(101, 80)]), sample([step(101, 92), step(102, 79)]),
    sample([step(102, 79)]), sample([step(101, 79, { air: true })]),
    sample([step(101, 79, { limit: 85 })]), sample([step(101, 79)], { airborne: true }),
    sample([step(101, 90)]), sample([step(101, null)]),
  ]);
  assert.deepEqual(s.measured.map(s => s.ticks), [-1, -2, null, null, null, null, null, null]);
  assert.equal(s.ready.length, 0);
  assert.equal(s.timed.length, 0);
  assert.equal(s.instant.length, 0);
});

test('contact markers ignore replay pre-roll and include the final contact tick', () => {
  const range = bounds({ startTick: 10, endTick: 120, firstContactTick: 50, lastContactTick: 100 });
  assert.deepEqual([49, 50, 100, 101].map(t => phase(range, t)), ['future', 'active', 'active', 'past']);
  const row = (round, start, end) => ({ duel: { round }, start, end });
  const a = row(1, 20, 40), b = row(1, 50, 60), c = row(2, 61, 70);
  assert.equal(nearest([c, b, a], 41, 1), a);
  assert.equal(nearest([a, b, c], 49, 1), b);
  assert.equal(nearest([c, a], 65, 1), a);
  assert.equal(nearest([a], 65, 2), undefined);
});
