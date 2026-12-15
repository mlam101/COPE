'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { duelCardAt } = require('../src/core/sync');
test('between-duel navigation respects the live and recent windows and both ends of a recording', () => {
  const first = { startTick: 700, firstContactTick: 1000, endTick: 1100 };
  const last = { startTick: 1800, firstContactTick: 2000, endTick: 2100 };
  const at = tick => duelCardAt([first, last], tick, 64);
  assert.equal(at(0).previous, null);
  assert.equal(at(0).next, first);
  assert.equal(at(1100 + 192).recent, first);
  assert.deepEqual(at(1400), { previous:first, next:last, active:null, recent:null });
  assert.equal(at(2000 - 128).active, last);
  assert.equal(at(3000).previous, last);
  assert.equal(at(3000).next, null);
  assert.deepEqual(duelCardAt([],0,64), { previous:null, next:null, active:null, recent:null });
});
