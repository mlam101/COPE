'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const loader = require('../src/core/demo-loader');
const { movementReader } = require('../src/core/movement-samples');

test('the timeline worker can import both movement readers without a recording', () => {
  assert.equal(typeof loader.movementColumns, 'function');
  assert.equal(typeof loader.speedTimelines, 'function');
});

const file = (process.env.COPE_TEST_DEMO || process.env.DUELLENS_TEST_DEMO);
test('shared samples and fallback curves agree for the same players', { skip: !file }, async t => {
  const { raw } = loader.loadDemo(file);
  const ids = raw.players.slice(0, 2).map(p => p.steamid);
  const meta = { ...raw.meta, lastTick: Math.min(raw.meta.lastTick, 64000) };
  const worker = new Worker(path.join(__dirname, '../src/main/timeline-worker.js'), {
    workerData: { file, meta },
  });
  t.after(() => worker.terminate());
  async function read(request) {
    const reply = once(worker, 'message');
    worker.postMessage(request);
    const [result] = await reply;
    assert.ifError(result.error);
    return result;
  }
  const { samples } = await read({ ids, sampleEnd: meta.lastTick });
  const { curves } = await read({ ids });
  const fallback = new Map(curves);
  assert.deepEqual(samples.map(([id]) => id), ids);
  for (const [id, data] of samples) {
    const reader = movementReader(data, meta.tickrate);
    const rows = reader.timeline(meta.lastTick, loader.TIMELINE_EVERY);
    assert.ok(rows.length > 0);
    // Compare the wire format: JSON normalizes negative zero in lateral speeds.
    const encoded = Buffer.from(JSON.stringify(rows));
    assert.ok(encoded.equals(fallback.get(id)), `movement differs for player ${id}`);
  }
});
