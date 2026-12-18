'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { packMovement, movementReader, movementPlan, sampledSource } = require('../src/core/movement-samples');

test('batch movement stays bounded and falls back for missing players or ticks outside the recording', () => {
  const raw = { meta: {lastTick: 200000, tickrate: 64}, hurts: [{tick: 200010}] };
  const plan = movementPlan(raw, 10);
  assert.equal(plan.groupSize, 3);
  assert.ok(plan.end > 200010);
  assert.equal(movementPlan(raw, 20), null);
  const samples = new Map([['1', {at: tick => tick}]]);
  const source = sampledSource(samples, plan.end, () => 'original');
  assert.equal(source([1, 2], ['1']).get(2).get('1'), 2);
  assert.equal(source([1], null), 'original');
  assert.equal(source([1], ['1', '2']), 'original');
  assert.equal(source([plan.end + 1], ['1']), 'original');
});

test('shared movement keeps the last duplicate, gaps, unknown positions and duel padding', () => {
  const data = packMovement({
    tick: [5, 2, 1, 2, 6, 7, 8], X: [20, 9, 0, 1, null, 22, 23],
    Y: Array(7).fill(0), Z: Array(7).fill(0),
    health: [70, 50, 100, 80, 60, 55, 50],
    buttons: [null, '4', '0', '8589934592', '1', '1', '2'],
    is_alive: [true, false, true, true, true, true, true],
  }, 'buttons');
  const moved = structuredClone(data, {
    transfer: Object.values(data).filter(ArrayBuffer.isView).map(view => view.buffer),
  });
  const reader = movementReader(moved, 64);
  assert.equal(reader.at(2).health, 80);
  assert.equal(reader.at(2).buttons, '8589934592');
  assert.equal(reader.at(2).vx, 64);
  assert.equal(reader.at(3), undefined);
  assert.equal(reader.at(5).vx, null);
  assert.equal(reader.at(6).x, null);
  assert.equal(reader.at(7).vx, null);
  assert.deepEqual(reader.timeline(6, 1).map(row => [row[0], row[1]]), [[1,null],[2,64],[5,null],[6,null]]);
  assert.equal(reader.at(8).vx, 64); // a last duel can continue beyond the HUD timeline
});

test('missing player and missing columns keep unknown inputs and velocities', () => {
  assert.deepEqual(movementReader(packMovement(), 64).timeline(100, 1), []);
  const r = movementReader(packMovement({ tick: [0,1] }), 64);
  assert.equal(r.at(0).x, undefined);
  assert.equal(r.at(1).vx, null);
  assert.equal(r.at(1).buttons, null);
  assert.equal(r.at(1).alive, true);
});
