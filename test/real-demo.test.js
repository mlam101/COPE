'use strict';
// Runs only with a real CS2 demo: COPE_TEST_DEMO=/path/to/match.dem npm test
// (demoparser2's own test demo works: github.com/LaihoE/demoparser, src/parser/test_demo.dem)
const test = require('node:test');
const assert = require('node:assert');
const file = process.env.COPE_TEST_DEMO || process.env.DUELLENS_TEST_DEMO;

// The loader rejects displacements above 600 u/s. A fast airborne segment
// below that limit can be legitimate, so check the recording independently.
function verifyTimelineSpeeds(rows, tickSource, id, tickrate) {
  const fast = [];
  for (const row of rows) {
    const [tick, speed] = row;
    if (speed === null) continue;
    assert.ok(Number.isFinite(speed) && speed >= 0 && speed <= 600, 'invalid speed at tick ' + tick);
    if (speed > 400) fast.push(row);
  }
  if (!fast.length) return fast;

  const ticks = [...new Set(fast.flatMap(([tick]) => [tick - 1, tick]))];
  const states = tickSource(ticks, [id]);
  for (const [tick, speed, , , , , , airborne] of fast) {
    const prev = states.get(tick - 1)?.get(id);
    const curr = states.get(tick)?.get(id);
    assert.ok([prev?.x, prev?.y, curr?.x, curr?.y].every(Number.isFinite), 'missing coordinates at tick ' + tick);
    assert.ok(airborne && curr.airborne, 'unexpected fast movement on ground at tick ' + tick);
    const expected = Math.round(Math.hypot(curr.x - prev.x, curr.y - prev.y) * tickrate);
    assert.equal(speed, expected, 'speed disagrees with positions at tick ' + tick);
  }
  return fast;
}

test('ordinary and unknown speeds need no extra reads, malformed values fail', () => {
  const noRead = () => assert.fail('unexpected position read');
  verifyTimelineSpeeds([[1, null], [2, 0], [3, 400]], noRead, 'p', 64);
  for (const speed of [-1, NaN, Infinity, undefined, '512', 601]) {
    assert.throws(() => verifyTimelineSpeeds([[1, speed]], noRead, 'p', 64), /invalid speed at tick 1/);
  }
});

test('fast timeline samples require airborne state and matching consecutive positions', () => {
  const positions = (airborne = true, x = 0) => new Map([
    [9, new Map([['p', { x, y: 0 }]])],
    [10, new Map([['p', { x: 8, y: 0, airborne }]])],
    [11, new Map([['p', { x: 8, y: 8, airborne }]])],
  ]);
  const row = [10, 512, 1, null, 0, 0, 0, 1];
  const check = (rows, read) => verifyTimelineSpeeds(rows, read, 'p', 64);
  check([row, [11, ...row.slice(1)]], (ticks, ids) => {
    assert.deepEqual(ticks, [9, 10, 11]);
    assert.deepEqual(ids, ['p']);
    return positions();
  });
  assert.throws(() => check([row], () => positions(false)), /on ground/);
  assert.throws(() => check([[...row.slice(0, 7), 0]], () => positions()), /on ground/);
  assert.throws(() => check([row], () => positions(true, null)), /missing coordinates/);
  assert.throws(() => check([row], () => positions(true, 1)), /disagrees with positions/);
});

test('real demo: key data, plausible speeds, duels', { skip: !file && 'set COPE_TEST_DEMO to run' }, t => {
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
  const { lastTick, buttonsProp, tickrate } = d.raw.meta;
  const tl = speedTimeline(d.buffer, p.steamid, lastTick, TIMELINE_EVERY, buttonsProp, tickrate);
  const fast = verifyTimelineSpeeds(tl, d.tickSource, p.steamid, tickrate);
  if (fast.length) {
    const peak = fast.reduce((max, row) => Math.max(max, row[1]), 0);
    t.diagnostic(`${p.name}: verified ${fast.length} samples over 400 u/s, first tick ${fast[0][0]}, last tick ${fast.at(-1)[0]}, peak ${peak} u/s`);
  }
  if (d.raw.meta.hasButtons) assert.ok(tl.some((r) => r[9] != null && r[9] !== '0'), 'timeline carries key presses');
});

test('real demo: analysis is saved and reused by the next session', { skip: !file && 'set COPE_TEST_DEMO to run' }, async t => {
  const { Worker } = require('worker_threads');
  const fs = require('fs'), os = require('os'), path = require('path');
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'DuelLens-session-'));
  const workers = [];
  t.after(async () => {
    await Promise.all(workers.map(w => w.terminate()));
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });
  const session = () => {
    const selection = new Int32Array(new SharedArrayBuffer(4));
    const w = new Worker(path.join(__dirname, '../src/main/analysis-worker.js'), { workerData: { cacheDir, selection } });
    workers.push(w);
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
  // Legacy full caches gain their small summary on first batch use.
  const { AnalysisCache } = require('../src/main/analysis-cache');
  await s2.ask({ type: 'flush' });
  const disk = new AnalysisCache(cacheDir);
  fs.unlinkSync(disk.summaryFile(disk.keyFor(file).key));
  const batch = { type: 'batch', files: [{ file, group: 'test' }] };
  const migrated = (await s2.ask(batch)).result;
  assert.equal(migrated.demos[0].cached, true);
  assert.equal(migrated.players.length, all1.length);
  assert.equal(disk.readSummary(file).analyses.length, all1.length);
  assert.deepEqual((await s2.ask(batch)).result, migrated);
  const recent = (await s2.ask({ type: 'recent' })).recent;
  assert.equal(recent[0].file, path.resolve(file));
  await s2.end();
  console.log(`# second session: load + analysis + all players in ${ms} ms`);
});

test('opening a demo prepares its movement curves and resumes a partial cache', { skip: !file, timeout: 180000 }, async t => {
  const { Worker } = require('node:worker_threads');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { AnalysisCache } = require('../src/main/analysis-cache');
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-prepare-'));
  const worker = new Worker(path.join(__dirname, '../src/main/analysis-worker.js'), {
    workerData: { cacheDir, prepareTimelines: true },
  });
  t.after(async () => { await worker.terminate(); fs.rmSync(cacheDir, { recursive: true, force: true }); });
  const updates = new Map(), pending = new Map();
  let id = 0;
  function ask(type) {
    const next = ++id;
    const result = new Promise((resolve, reject) => pending.set(next, { resolve, reject }));
    worker.postMessage({ id: next, type, file });
    return result;
  }
  let reopen, durableAtInterruption, resumedAt;
  let reparsed = false;
  worker.on('message', msg => {
    if (reopen && msg.progress?.text?.startsWith('Parsing ')) reparsed = true;
    if (msg.preparation) {
      const p = msg.preparation;
      const list = updates.get(p.loadId) || [];
      list.push(p);
      updates.set(p.loadId, list);
      if (!reopen && p.ready > 0 && p.ready < p.total) {
        const snapshot = new AnalysisCache(cacheDir).read(file);
        durableAtInterruption = Object.values(snapshot?.players ?? {}).filter(a => a.timeline).length;
        assert.ok(snapshot.events?.fires.length, 'partial cache includes the shot pass');
        if (snapshot.header.meta.shotEngine?.status === 'ready') {
          const events = new AnalysisCache(cacheDir).readReview(file);
          assert.deepEqual(events.fires, snapshot.events.fires);
        }
        resumedAt = Date.now();
        reopen = ask('load');
      }
      return;
    }
    const job = pending.get(msg.id);
    if (!job) return;
    pending.delete(msg.id);
    if (msg.ok) job.resolve(msg); else job.reject(new Error(msg.error));
  });
  async function waitFor(test) {
    const end = Date.now() + 60000;
    while (!test()) {
      if (Date.now() > end) throw new Error('Movement preparation timed out: ' + JSON.stringify([...updates]));
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  }
  const first = await ask('load');
  assert.equal(first.fromDisk, false);
  await waitFor(() => reopen);
  assert.ok(durableAtInterruption > 0, 'progress was saved before advertising a prepared curve');
  const resumed = await reopen;
  assert.equal(resumed.fromDisk, true);
  await waitFor(() => updates.get(resumed.loadId)?.some(p => p.error || p.failed || p.total > 0 && p.ready === p.total));
  const history = updates.get(resumed.loadId);
  console.log(`# interrupted import: ${history.at(-1).ready} curves after ${Date.now()-resumedAt} ms including reopen`);
  assert.equal(reparsed, false, 'resume must reuse the event pass');
  assert.ok(history[0].ready > 0, 'completed players survived the switch');
  assert.equal(history.at(-1).failed, 0);
  assert.equal(history.at(-1).ready, history.at(-1).total);
  await ask('flush');
  const saved = new AnalysisCache(cacheDir).read(file);
  assert.equal(saved.events, undefined, 'completed cache drops the temporary events');
  assert.equal(saved.header.movementRoster.length, history.at(-1).total);
  for (const sid of saved.header.movementRoster) assert.ok(Array.isArray(saved.players[sid].timeline));
  const hot = await ask('load');
  await waitFor(() => updates.has(hot.loadId));
  assert.equal(updates.get(hot.loadId)[0].ready, history.at(-1).total);
});
