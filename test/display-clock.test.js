'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DisplayClock, DemoClock } = require('../src/core/sync');

test('quarter speed keeps a steady playhead through noisy whole-tick readbacks', () => {
  const view = new DisplayClock();
  const s = { netcon: true, anchorTime: 0, rate: 0.25, generation: 1, anchorTick: 18413 };
  for (let frame = 0; frame < 600; frame++) {
    const now = frame * 1000 / 60;
    if (frame % 15 === 0) {
      s.anchorTime = now;
      s.anchorTick = 18413 + Math.round(0.016 * now);
      s.rate = [0.25, 0.298, 0.25, 0.231][frame / 15 % 4];
    }
    const tick = view.tick(s, now, 64);
    assert.ok(Math.abs(tick - (18413 + now * 0.016)) < 0.001);
  }
  assert.equal(view.tick({ ...s, anchorTime: 10000, rate: 0.5, anchorTick: 18573 }, 10000, 64), 18573);
  assert.ok(Math.abs(view.tick({ ...s, anchorTime: 10000, rate: 0.5, anchorTick: 18573 }, 10100, 64) - 18576.2) < 1e-6);
});

test('a slower rate detected on resume does not rewind a fraction of a tick', () => {
  const view = new DisplayClock();
  const s = { netcon: true, anchorTime: 0, rate: 0.5, generation: 1, anchorTick: 100 };
  const before = view.tick(s, 80, 64);
  const slower = { ...s, rate: 0.25, anchorTime: 90, anchorTick: 102 };
  assert.ok(view.tick(slower, 90, 64) >= before);
  assert.equal(view.tick({ ...slower, rate: 0 }, 100, 64), 102);
});

test('confirmed pauses, seeks, nudges and source changes reset presentation immediately', () => {
  const view = new DisplayClock();
  const s = { netcon: true, anchorTime: 0, rate: 0.25, anchorTick: 100, generation: 1 };
  assert.equal(view.tick(s, 100, 64), 101.6);
  assert.equal(view.tick({ ...s, anchorTick: 101, rate: 0 }, 110, 64), 101);
  assert.equal(view.tick({ ...s, awaitingSeek: true }, 120, 64), null);
  assert.equal(view.tick(s, 125, 64), 102);
  assert.equal(view.tick({ ...s, anchorTick: 99, generation: 2 }, 125, 64), 101);
  assert.equal(view.tick({ ...s, anchorTick: 99, generation: 2, offsetTicks: 1 }, 125, 64), 102);
  assert.equal(view.tick({ ...s, netcon: false, maxTick: 101 }, 150, 64), 101);
  assert.equal(view.tick({ ...s, netcon: false, maxTick: 101 }, 180, 64), 101);
  assert.equal(view.tick(null, 190, 64), null);
});

test('a console reset clears the previous GSI pause, clamp and rate samples', () => {
  const clock = new DemoClock();
  clock.update(120, 0);
  clock.update(126, 400);
  clock.update(126, 500);
  assert.ok(clock.maxTick() != null);
  clock.set(null, 0, 0);
  assert.equal(clock.maxTick(), null);
  assert.equal(clock.tick(800), null);
  assert.deepEqual(clock.changes, []);
});
