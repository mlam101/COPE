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

test('real demo: analysis is saved and reused by the next session', { skip: !file && 'set DUELLENS_TEST_DEMO to run' }, async () => {
  const { Worker } = require('worker_threads');
  const fs = require('fs'), os = require('os'), path = require('path');
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duellens-session-'));
  const session = () => {
    const selection = new Int32Array(new SharedArrayBuffer(4));
    const w = new Worker(path.join(__dirname, '../src/main/analysis-worker.js'), { workerData: { cacheDir, selection } });
    let id = 0; const pending = new Map(); const progress = [];
    w.on('message', (m) => { if (m.progress) return progress.push(m.progress.text); const p = pending.get(m.id); pending.delete(m.id); m.ok ? p.resolve(m) : p.reject(new Error(m.error)); });
    const ask = (msg) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); w.postMessage({ ...msg, id: i }); });
    return { ask, progress, end: () => w.terminate() };
  };
  const s1 = session();
  const l1 = await s1.ask({ type: 'load', file });
  assert.equal(l1.fromDisk, false);
  const sid = l1.header.players.find((p) => p.name).steamid;
  const a1 = (await s1.ask({ type: 'analyze', steamid: sid })).analysis;
  const all1 = (await s1.ask({ type: 'analyzeAll' })).rows;
  await s1.ask({ type: 'flush' });
  await s1.end();

  const s2 = session();
  const t0 = Date.now();
  const l2 = await s2.ask({ type: 'load', file });
  assert.equal(l2.fromDisk, true);
  assert.ok(l2.details.some(d => d.player.steamid === sid && !('timeline' in d)));
  const stale = await s2.ask({ type: 'timeline', steamid: sid, generation: 1 });
  assert.equal(stale.stale, true);
  assert.equal(stale.timeline, undefined);
  const a2 = (await s2.ask({ type: 'analyze', steamid: sid })).analysis;
  const all2 = (await s2.ask({ type: 'analyzeAll' })).rows;
  const ms = Date.now() - t0;
  assert.equal(a2.duels.length, a1.duels.length);
  assert.equal(a2.timeline.length, a1.timeline.length);
  assert.deepEqual(JSON.parse(JSON.stringify(all2)), JSON.parse(JSON.stringify(all1)));
  assert.ok(!s2.progress.some((t) => /Parsing|Analyzing/.test(t)), 'second session did not re-parse: ' + s2.progress.join(' | '));
  // another player's timeline was not saved yet: computed on demand (needs a parse), then saved too
  const other = all1.find((r) => r.steamid !== sid).steamid;
  const detail = await s2.ask({ type: 'playerDetails', steamid: other, generation: 0 });
  assert.equal(detail.details.player.steamid, other);
  assert.equal(detail.details.timeline, undefined);
  const full = await s2.ask({ type: 'timeline', steamid: other, generation: 0 });
  assert.ok(full.timeline.length > 0);
  assert.ok(!s2.progress.some(t => /Parsing/.test(t)), 'movement should not require reparsing events');
  const recent = (await s2.ask({ type: 'recent' })).recent;
  assert.equal(recent[0].file, path.resolve(file));
  await s2.end();
  console.log(`# second session: load + analysis + all players in ${ms} ms`);
});
