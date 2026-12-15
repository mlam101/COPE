'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ReplayCamera } = require('../src/main/replay-camera');
const player = {name:'donk', steamid:'1'};
function setup(ready = false) {
  const calls = [], errors = [];
  const camera = new ReplayCamera(name => calls.push(name), p => errors.push(p.name));
  camera.request(player, ready, 0);
  const poll = (now, tick, options = {}) => camera.update({now, position:tick == null ? null : {tick}, selected:'1', ...options});
  return {camera, calls, errors, poll};
}
test('waits for the right demo to advance and a fresh camera ID before following', () => {
  const { camera, calls, poll } = setup();
  poll(10,null); poll(20,0); poll(50,45); poll(100,45);
  assert.deepEqual(calls,[]);
  poll(200,62); poll(400,82,{camera:'1',seen:150});
  assert.ok(camera.pending);
  poll(1250,130,{camera:'2',seen:1200});
  assert.deepEqual(calls,['donk','donk']);
  poll(1300,140,{camera:'1',seen:1290});
  assert.equal(camera.pending,null);
  poll(2600,210,{camera:'2',seen:2580});
  assert.equal(calls.length,2);
});
test('already playing can be paused, replacing or cancelling suppresses retries', () => {
  const { camera, calls, poll } = setup(true);
  poll(0,200);
  camera.request({name:'Other',steamid:'2'},true,200);
  poll(500,200,{selected:'2'});
  camera.cancel();
  poll(1800,200,{selected:'2'});
  assert.deepEqual(calls,['donk','Other']);
});
test('unavailable player or wrong demo cannot keep the camera indefinitely', () => {
  const { camera, calls, errors, poll } = setup(true);
  for (let t = 0; t <= 9000; t+=250) poll(t,1);
  assert.equal(calls.length,4);
  assert.deepEqual(errors,['donk']);
  assert.equal(camera.pending,null);
  camera.request(player,false,10000);
  poll(70000,null);
  assert.equal(camera.pending,null);
  assert.equal(calls.length,4);
});
