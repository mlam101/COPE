'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateTickFromGsi, DemoClock, duelAt } = require('../src/core/sync');
const { buildRounds } = require('../src/core/demo-loader');

const rounds = [
  { index: 0, startTick: 1000, freezeEndTick: 1960, timelimit: 115, endTick: 6000, plantTick: 5000, nextStartTick: 6448 },
  { index: 1, startTick: 6448, freezeEndTick: 7408, timelimit: 115, endTick: 9000, plantTick: null, nextStartTick: 9448 },
];
const gsi = (round, phase, endsIn) => ({ map: { round }, phase_countdowns: { phase, phase_ends_in: String(endsIn) } });

test('live phase maps countdown to tick', () => {
  assert.equal(estimateTickFromGsi(rounds, gsi(1, 'live', 115)).tick, 7408);
  assert.equal(estimateTickFromGsi(rounds, gsi(1, 'live', 105)).tick, 7408 + 640);
});
test('freezetime and bomb phases', () => {
  assert.equal(estimateTickFromGsi(rounds, gsi(0, 'freezetime', 5)).tick, 1960 - 320);
  assert.equal(estimateTickFromGsi(rounds, gsi(0, 'bomb', 40)).tick, 5000);
  assert.equal(estimateTickFromGsi(rounds, gsi(1, 'bomb', 40)), null);
});
test('over phase accepts both round numbering conventions', () => {
  assert.equal(estimateTickFromGsi(rounds, gsi(0, 'over', 7)).tick, 6448 - 448);
  assert.equal(estimateTickFromGsi(rounds, gsi(1, 'over', 7)).tick, 6448 - 448); // default: finished round = n-1
  assert.equal(estimateTickFromGsi(rounds, gsi(1, 'over', 7), 64, 8900).tick, 9448 - 448); // hint picks round n
});
test('DemoClock learns playback rate and detects pause', () => {
  const c = new DemoClock(64);
  c.update(1000, 0);
  c.update(1000 + 64, 1000);
  c.update(1000 + 128, 2000);
  assert.equal(c.rate, 1);
  assert.ok(Math.abs(c.tick(2500) - (1128 + 32)) <= 2);
  // 2x timescale
  c.update(1128 + 128, 3000); c.update(1128 + 256, 4000); c.update(1128 + 384, 5000);
  assert.ok(Math.abs(c.rate - 2) < 0.01, `rate ${c.rate}`);
  // pause
  c.update(1512, 5500); c.update(1512, 6100);
  assert.equal(c.rate, 0);
  assert.equal(c.tick(9000), 1512);
  c.nudge(-0.5);
  assert.equal(c.tick(9000), 1480);
});
test('duelAt', () => {
  const duels = [{ startTick: 10, endTick: 20 }, { startTick: 40, endTick: 50 }];
  assert.equal(duelAt(duels, 15).active, duels[0]);
  assert.equal(duelAt(duels, 25).next, duels[1]);
});
test('buildRounds skips warmup and keeps restarted round', () => {
  const r = buildRounds(
    [{ tick: 10, timelimit: 60 }, { tick: 100, timelimit: 115 }, { tick: 200, timelimit: 115 }, { tick: 400, timelimit: 115 }],
    [{ tick: 20, is_warmup_period: true, total_rounds_played: 0 }, { tick: 110, total_rounds_played: 0 }, { tick: 210, total_rounds_played: 0 }, { tick: 410, total_rounds_played: 1 }],
    [{ tick: 300, winner: 'CT' }, { tick: 500, winner: 'T' }], [{ tick: 250 }]);
  assert.equal(r.length, 2);
  assert.equal(r[0].freezeEndTick, 210);
  assert.equal(r[0].plantTick, 250);
  assert.equal(r[0].endTick, 300);
  assert.equal(r[1].nextStartTick, null);
});
