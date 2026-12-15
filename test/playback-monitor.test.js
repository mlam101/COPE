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

const paused = 'CGameRules - paused on tick 109566';
const resumed = 'CGameRules - unpaused on tick 109567, pause duration was 1 ticks';
const drain = () => new Promise(resolve => setImmediate(resolve));

test('a pause reads the current demo tick immediately, independently of the game tick', async t => {
  const { client, clock, monitor, sample } = setup();
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  t.after(() => monitor.reset());
  await sample(position(100));
  time += 250;
  await sample(position(104));
  assert.equal(clock.rate, 0.25);
  time += 70;
  let reads = 0;
  client.readDemoPosition = async () => { reads++; return position(105); };
  client.emit('line', 'player chat: ' + paused);
  client.emit('line', 'CGameRules - paused on tick invalid');
  assert.equal(reads, 0);
  client.emit('line', 'Ignoring CSVCMsg_UserCommands_t with no command data' + paused);
  client.emit('line', paused);
  assert.equal(reads, 1);
  assert.equal(clock.rate, 0.25, 'wait for confirmation');
  await drain();
  assert.equal(clock.rate, 0);
  assert.equal(clock.tick(time + 5000), 105);
  client.emit('line', resumed);
  // The resume notification starts its own verified read.
  await drain();
  time += 250;
  await sample(position(109));
  assert.equal(clock.rate, 0.25);
});

test('a pause during a read discards the old tick and queues one fresh read', async () => {
  const { client, clock, monitor, sample } = setup();
  await sample(position(100));
  const pending = [];
  client.readDemoPosition = () => new Promise(resolve => pending.push(resolve));
  const before = monitor.poll(demo);
  client.emit('line', paused);
  client.emit('line', paused);
  assert.equal(pending.length, 1);
  pending[0](position(101));
  await before;
  assert.equal(clock.anchorTick, 100);
  assert.equal(pending.length, 2);
  pending[1](position(102));
  await drain();
  assert.equal(clock.anchorTick, 102);
  assert.equal(clock.rate, 0);
});

test('resume supersedes a queued or in-flight pause without freezing the playhead', async t => {
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  for (const queued of [true, false]) {
    const { client, clock, monitor, sample } = setup();
    await sample(position(100));
    time += 250;
    await sample(position(104));
    let release, reads = 0;
    client.readDemoPosition = () => new Promise(resolve => { release = resolve; reads++; });
    if (queued) void monitor.poll(demo);
    client.emit('line', paused);
    client.emit('line', resumed);
    release(position(105));
    await drain();
    assert.equal(reads, 1);
    assert.equal(clock.rate, 0.25);
    assert.equal(clock.anchorTick, 104);
    time += 250;
    await sample(position(108));
    assert.equal(clock.rate, 0.25);
  }
});

test('pause notifications cannot bypass file checks or confirm a seek', async () => {
  const { client, clock, monitor, sample } = setup();
  await sample(position(100));
  client.readDemoPosition = async () => position(110, 'other.dem');
  client.emit('line', paused);
  await drain();
  assert.equal(clock.anchorTick, null);
  await sample(position(200));
  let release;
  client.readDemoPosition = () => new Promise(resolve => { release = resolve; });
  client.emit('line', paused);
  const jump = monitor.seek(400, { pauseAtTarget: true });
  release(position(400));
  await drain();
  assert.equal(clock.anchorTick, null);
  await sample(position(201));
  client.emit('line', paused);
  await drain();
  assert.equal(clock.anchorTick, null);
  await sample(position(400));
  assert.equal((await jump).ok, true);
});

test('without a pause notification, repeated console positions still detect a stop', async t => {
  const { clock, sample } = setup();
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  for (const tick of [100, 104, 108]) {
    await sample(position(tick));
    time += 250;
  }
  assert.equal(clock.rate, 0.25);
  await sample(position(108));
  assert.equal(clock.rate, 0);
  assert.equal(clock.anchorTick, 108);
});

test('Cache at 0.25x freezes at the first confirmed recording tick in all seven traces', async t => {
  // Spirit–Nemiga, donk. Times are milliseconds relative to the pause request.
  // Each row has two periodic samples, the game tick in the console message,
  // and the time and recording tick of the immediate response.
  const traces = [
    [-453, 18853, -165, 18858, 109930, 25, 18860],
    [-294, 18858,  -28, 18862, 109933, 44, 18863],
    [-321, 18858,  -48, 18863, 109933, 26, 18864],
    [-511, 18853, -259, 18857, 109931, 42, 18861],
    [-342, 18509,  -87, 18513, 109584, 43, 18515],
    [-470, 18505, -200, 18510, 109583, 36, 18513],
    // Native UI click, timed from receipt of the pause message.
    [-452, 18640, -188, 18644, 109717, 10, 18647],
  ];
  let now;
  t.mock.method(Date, 'now', () => now);
  for (const [t1, first, t2, second, gameTick, replyAt, expected] of traces) {
    const { client, clock, monitor } = setup();
    const file = 'spirit-vs-nemiga-m1-cache.dem';
    const reply = tick => 'Currently playing ' + tick + ' of 172356 ticks. Minutes:44.88 File:' + file;
    for (const [at, tick] of [[t1, first], [t2, second]]) {
      now = 1000 + at;
      client.readDemoPosition = async () => reply(tick);
      await monitor.poll(file);
    }
    assert.ok(clock.rate > 0);
    now = 1000;
    client.readDemoPosition = async () => {
      now += replyAt;
      return reply(expected);
    };
    client.emit('line', 'CGameRules - paused on tick ' + gameTick);
    await drain();
    assert.equal(clock.rate, 0);
    assert.equal(clock.tick(now + 1000), expected);
  }
});
