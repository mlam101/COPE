'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { AnalysisCache } = require('../src/main/analysis-cache');

test('movement preparation uses only the requested demo and a player on its roster', { timeout: 10000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-camera-'));
  const file = path.join(dir, 'cache.dem');
  fs.writeFileSync(file, 'fixture');
  const ids = ['11', '22', '33'];
  const players = ids.map(steamid => ({ steamid, name: steamid }));
  const header = { meta: { map: 'de_cache' }, players, rounds: [], movementRoster: ids };
  const saved = Object.fromEntries(players.map(player => [player.steamid, { player, timeline: [[1, 0]] }]));
  assert.ok(new AnalysisCache(dir).write(file, { header, players: saved, all: null }));

  const worker = new Worker(path.join(__dirname, '../src/main/analysis-worker.js'), {
    workerData: { cacheDir: dir, prepareTimelines: true, selection: new Int32Array(new SharedArrayBuffer(4)) },
  });
  t.after(async () => { await worker.terminate(); fs.rmSync(dir, { recursive: true, force: true }); });
  async function order(loadId, target) {
    return new Promise((resolve, reject) => {
      const prepared = [];
      const receive = msg => {
        if (msg.id === loadId) {
          if (!msg.ok) { worker.off('message', receive); reject(new Error(msg.error)); return; }
          worker.postMessage({ type: 'firstPlayer', loadId: loadId - 1, steamid: '22' });
          worker.postMessage({ type: 'firstPlayer', loadId, steamid: target });
        }
        if (msg.loadId === loadId && msg.preparedCurve) prepared.push(msg.details.player.steamid);
        if (msg.preparation?.loadId === loadId && msg.preparation.ready === ids.length) {
          worker.off('message', receive);
          resolve(prepared);
        }
      };
      worker.on('message', receive);
      worker.postMessage({ type: 'load', file, id: loadId, waitForCamera: true });
    });
  }
  assert.deepEqual(await order(1, '33'), ['33', '11', '22']);
  assert.deepEqual(await order(2, '99'), ids);
  assert.deepEqual(await order(3, null), ids);
});

test('a cold import follows the latest camera change and finishes every curve once', {
  skip: !(process.env.COPE_TEST_DEMO || process.env.DUELLENS_TEST_DEMO), timeout: 180000,
}, async t => {
  const worker = new Worker(path.join(__dirname, '../src/main/analysis-worker.js'), {
    workerData: { prepareTimelines: true, selection: new Int32Array(new SharedArrayBuffer(4)) },
  });
  t.after(() => worker.terminate());
  const importCamera = new Int32Array(new SharedArrayBuffer(4));
  const published = [];
  let players, target;
  const complete = new Promise((resolve, reject) => {
    worker.on('error', reject);
    worker.on('message', msg => {
      if (msg.error || msg.preparation?.error) return reject(new Error(msg.error || msg.preparation.error));
      if (msg.header) {
        players = msg.header.players.map(p => p.steamid);
        Atomics.store(importCamera, 0, 1);
        worker.postMessage({ type: 'firstPlayer', loadId: msg.loadId, steamid: players[0] });
      }
      if (msg.preparedCurve) published.push(msg.details.player.steamid);
      const progress = msg.preparation;
      if (!progress) return;
      if (!target && progress.ready === 0) {
        for (const id of progress.roster.slice(-3)) {
          target = id;
          Atomics.store(importCamera, 0, players.indexOf(id) + 1);
        }
      }
      if (progress.ready + progress.failed === progress.total) resolve(progress);
    });
  });
  worker.postMessage({ type: 'load', file: (process.env.COPE_TEST_DEMO || process.env.DUELLENS_TEST_DEMO), id: 1, importCamera, waitForCamera: true });
  const result = await complete;
  assert.equal(result.failed, 0);
  assert.ok(target);
  // A bounded reader may already have started one player before the change.
  assert.ok(published.indexOf(target) >= 0 && published.indexOf(target) <= 1);
  assert.deepEqual(published.slice().sort(), result.roster.slice().sort());
});
