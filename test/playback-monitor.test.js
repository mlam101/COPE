'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DemoClock } = require('../src/core/sync');
const { PlaybackMonitor } = require('../src/main/playback-monitor');
const { Netcon } = require('../src/main/netcon');

test('bookmark playback starts inside the recording and quotes its name as one console argument', () => {
  const client = new Netcon(), sent = [];
  client.send = command => { sent.push(command); return true; };
  assert.equal(client.playDemo('replays/Cache match.dem', 18285), true);
  assert.equal(client.playDemo('bad";quit', 0), false);
  assert.equal(client.playDemo('ok.dem', NaN), false);
  assert.equal(client.spectate('bad\nname'), false);
  assert.deepEqual(sent, ['playdemo "replays/Cache match.dem" start=18285']);
});

const demo = 'mirage.dem';
const position = (tick, file = demo) => `Currently playing ${tick} of 3000 ticks. Minutes:0.78 File:${file}`;

function setup() {
  const client = new EventEmitter();
  client.connected = true;
  client.gotoTick = () => true;
  const clock = new DemoClock();
  const monitor = new PlaybackMonitor(client, clock, () => {});
  const sample = async (reply) => {
    client.readDemoPosition = async () => reply;
    await monitor.poll(demo);
  };
  return { client, clock, monitor, sample };
}

test('a nearby tick cannot confirm a seek while the old playhead is advancing', async () => {
  const { client, clock, monitor, sample } = setup();
  await sample(position(1000));
  const jump = monitor.seek(999);
  client.emit('seek-complete', 998);
  await sample(position(1001));
  assert.equal(clock.anchorTick, null);
  client.emit('seek-complete', 999);
  await sample(position(1003));
  assert.deepEqual(await jump, { ok: true, tick: 1003, requestedTick: 999 });
});

test('a paused seek accepts an exact position and stays there', async () => {
  const { clock, monitor, sample } = setup();
  const jump = monitor.seek(1334);
  await sample(position(1334));
  assert.equal((await jump).ok, true);
  await sample(position(1334));
  assert.equal(clock.tick(Date.now() + 2000), 1334);
});

test('one-tick step corrects a packet overshoot before publishing the paused tick', async () => {
  const { client, clock, monitor, sample } = setup();
  const requests = [];
  client.gotoTick = (...args) => { requests.push(args); return true; };
  const jump = monitor.seek(1636, { pauseAtTarget: true });
  client.emit('seek-complete', 1636);
  await sample(position(1641));
  await sample(position(1641));
  assert.deepEqual(requests, [[1636, true], [1636, true]]);
  assert.equal(clock.anchorTick, null);
  await sample(position(1636));
  assert.deepEqual(await jump, { ok: true, tick: 1636, requestedTick: 1636 });
});

test('slow playback tracks quantized readbacks and freezes at the exact paused tick', async (t) => {
  const { clock, sample } = setup();
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  for (let i = 0; i <= 12; i++) {
    const tick = 1500 + Math.floor(i * 1.6); // 64 ticks/s at 0.1x, polled every 250 ms
    await sample(position(tick));
    if (i > 0) {
      assert.ok(clock.rate > 0 && clock.rate < 0.16);
      assert.ok(clock.rawTick(now) >= tick && clock.rawTick(now) < tick + 1);
    }
    now += 250;
  }
  await sample(position(1519));
  assert.equal(clock.rate, 0);
  assert.equal(clock.tick(now + 1000), 1519);
});

test('missing or different demo cannot confirm even with a completion message', async () => {
  const { client, clock, monitor, sample } = setup();
  for (const reply of ['Error - Not currently playing back a demo.', position(1200, 'other.dem')]) {
    const jump = monitor.seek(1200);
    client.emit('seek-complete', 1200);
    await sample(reply);
    assert.equal((await jump).ok, false);
    assert.equal(clock.anchorTick, null);
  }
});

test('a newer seek discards both the first seek and its in-flight readback', async () => {
  const { client, clock, monitor, sample } = setup();
  const first = monitor.seek(1000);
  let release;
  client.readDemoPosition = () => new Promise(resolve => { release = resolve; });
  const oldPoll = monitor.poll(demo);
  const second = monitor.seek(1100);
  assert.equal((await first).ok, false);
  release(position(1100));
  await oldPoll;
  assert.equal(clock.anchorTick, null);
  await sample(position(1100));
  assert.equal((await second).ok, true);
});
