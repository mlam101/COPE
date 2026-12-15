'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, filters } = require('../src/renderer/overlay/duel-movement');
const pick = m => filters.filter(f => f.test(m)).map(f => f.key);
const within = { speed: 73.1, limit: 73.1 };
const over = { speed: 73.2, limit: 73.1, hit: true };
const air = { ...within, speed: 0, airborne: true };
const unknown = { ...within, speed: null, accurate: true };

test('opening shot stays separate from the ratio, target hits and tagging', () => {
  const m = summarize([over, { ...within, taggedSlowdown: true }, ...Array(15).fill(within)]);
  assert.equal(m.first, 'outside');
  assert.equal(m.inside, 16);
  assert.equal(m.known, 17);
  assert.equal(m.hits, 1);
  assert.deepEqual(pick(m), ['firstOut', 'tagged']);
  assert.deepEqual(pick(summarize([within])), ['firstIn', 'perfect']);
});

test('airborne counts outside even at zero speed, and half does not qualify as below half', () => {
  assert.deepEqual(pick(summarize([air, within])), ['firstOut', 'air']);
  assert.deepEqual(pick(summarize([within, air, over])), ['firstIn', 'low', 'air']);
});

test('unknowns cannot turn into stopped shots, a perfect duel or a different opening shot', () => {
  const m = summarize([unknown, within, { speed: 0 }, { ...within, speed: NaN }]);
  assert.deepEqual(m.sequence, ['unknown', 'inside', 'unknown', 'unknown']);
  assert.equal(m.known, 1);
  assert.equal(m.unknown, 3);
  assert.deepEqual(pick(m), []);
  assert.deepEqual(pick(summarize([])), []);
  assert.deepEqual(pick(summarize([unknown])), []);
  assert.deepEqual(pick(summarize([over, unknown])), ['firstOut', 'low']);
});
