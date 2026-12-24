'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateTickFromGsi, DemoClock, duelAt, duelCardAt } = require('../src/core/sync');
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
  // pause: the countdown stops changing; the clock stops within one 0.1 s bucket at once,
  // and reports paused once the silence is longer than this timescale's normal gap
  c.update(1512, 5500);
  assert.ok(c.tick(5600) <= 1512 + 6.4 + 2 * 64 * 0.3 + 1, 'clamped to the bucket right away');
  c.update(1512, 6300);
  assert.equal(c.rate, 0);
  const paused = c.tick(9000);
  assert.ok(paused >= 1512 && paused <= 1519, `paused at ${paused}`);
  c.nudge(-0.5);
  assert.equal(c.tick(9000), paused - 32);
});

// GSI simulation: countdown rounded to 0.1 s, sent on change (50 ms throttle, up to 30 ms late)
// plus a 0.5 s heartbeat. Samples the clock every 15 ms like a frame loop.
function simulate(rate, { secs = 20, pauseAt = null, resumeAt = null } = {}) {
  let x = 7; const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  const tr = 64, END = 100000, T0 = END - 100 * tr, c = new DemoClock(tr);
  const pausedFor = (ms) => (pauseAt == null || ms < pauseAt ? 0 : (resumeAt == null ? ms : Math.min(ms, resumeAt)) - pauseAt);
  const truth = (ms) => T0 + (rate * tr * (ms - pausedFor(ms))) / 1000;
  let lastVal = null, lastSend = -1e9, pending = [], prev = null, back = 0, maxErr = 0, maxJump = 0, prevRaw = null, prevTruth = null;
  for (let ms = 0; ms < secs * 1000; ms += 5) {
    const v = Math.round(((END - truth(ms)) / tr) * 10) / 10;
    if ((v !== lastVal || ms - lastSend >= 500) && ms - lastSend >= 50) { pending.push({ at: ms + rnd() * 30, v }); lastVal = v; lastSend = ms; }
    pending = pending.filter((p) => (p.at <= ms ? (c.update(Math.round(END - p.v * tr), ms), false) : true));
    if (ms > 3000 && ms % 15 === 0) {
      const t = c.tick(ms), raw = c.rawTick(ms), tt = truth(ms);
      if (prev != null && t < prev) back++;
      if (prevRaw != null && (pauseAt == null || ms < pauseAt || ms > (resumeAt || Infinity) + 1500)) maxJump = Math.max(maxJump, Math.abs(raw - prevRaw - (tt - prevTruth)));
      if (pauseAt == null || ms < pauseAt || ms > (resumeAt || Infinity) + 1500) maxErr = Math.max(maxErr, Math.abs(t - tt));
      prev = t; prevRaw = raw; prevTruth = tt;
    }
  }
  return { c, back, maxErr, maxJump };
}
for (const rate of [0.1, 0.25, 0.5, 1, 2]) {
  test(`smooth playback at ${rate}x: learns the rate, never steps back, no nudges`, () => {
    const r = simulate(rate);
    assert.equal(r.c.rate, rate);
    assert.equal(r.back, 0, 'clock stepped backwards');
    assert.ok(r.maxJump < 0.5, `largest frame-to-frame correction ${r.maxJump.toFixed(2)} ticks`);
    assert.ok(r.maxErr <= 8, `max error ${r.maxErr.toFixed(1)} ticks`);
  });
}
test('slow playback: pause and resume are picked up', () => {
  const r = simulate(0.25, { secs: 20, pauseAt: 8000, resumeAt: 12000 });
  assert.equal(r.c.rate, 0.25);
  assert.ok(r.maxErr <= 8, `max error after resume ${r.maxErr.toFixed(1)} ticks`);
  const p = simulate(0.25, { secs: 12, pauseAt: 8000 });
  assert.equal(p.c.rate, 0);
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
