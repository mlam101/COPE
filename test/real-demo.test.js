'use strict';
// Runs only with a real CS2 demo: DUELLENS_TEST_DEMO=/path/to/match.dem npm test
// (demoparser2's own test demo works: github.com/LaihoE/demoparser, src/parser/test_demo.dem)
const test = require('node:test');
const assert = require('node:assert');
const file = process.env.DUELLENS_TEST_DEMO;

test('real demo: key data, plausible speeds, duels', { skip: !file && 'set DUELLENS_TEST_DEMO to run' }, () => {
  const { loadDemo, speedTimeline, TIMELINE_EVERY } = require('../src/core/demo-loader');
  const { analyzePlayer } = require('../src/core/analyze');
  const d = loadDemo(file);
  assert.ok(d.raw.rounds.length > 0, 'rounds');
  const p = d.raw.players.find((x) => d.raw.fires.filter((f) => f.steamid === x.steamid).length > 20);
  const a = analyzePlayer(d.raw, p.steamid, d.tickSource);
  assert.ok(a.duels.length > 0, 'duels found');
  const shots = a.duels.flatMap((x) => x.shots);
  // velocity must come from one-tick position changes: nothing faster than a player can move
  assert.ok(shots.every((s) => s.speed <= 400), 'shot speeds <= 400 u/s, max ' + Math.max(...shots.map((s) => s.speed)));
  assert.ok(a.summary.cope.all.firstShotSpeedAvg < 200, 'first-shot speed avg ' + a.summary.cope.all.firstShotSpeedAvg);
  assert.ok(shots.some((s) => s.speed > 1), 'shot speeds are not all zero');
  const tl = speedTimeline(d.buffer, p.steamid, d.raw.meta.lastTick, TIMELINE_EVERY, d.raw.meta.buttonsProp);
  assert.ok(tl.every((r) => r[1] <= 400), 'timeline speeds <= 400');
  if (d.raw.meta.hasButtons) assert.ok(tl.some((r) => r[9] != null && r[9] !== '0'), 'timeline carries key presses');
});
