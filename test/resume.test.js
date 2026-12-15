'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DemoClock } = require('../src/core/sync');
const { PlaybackMonitor } = require('../src/main/playback-monitor');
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

const paused = 'CGameRules - paused on tick 109566';
const resumed = 'CGameRules - unpaused on tick 109567, pause duration was 1 ticks';
const drain = () => new Promise(resolve => setImmediate(resolve));

async function startResume(t, speed) {
  const { client, clock, monitor, sample } = setup();
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  t.after(() => monitor.reset());
  await sample(position(100));
  monitor.lastSpeed = speed;
  client.emit('line', resumed);
  await drain();
  return {
    client, clock, monitor,
    async at(ms, delta) {
      time = 1000 + ms;
      await sample(position(100 + delta));
      return clock.rate;
    },
  };
}

test('resume reuses a known slow rate through repeated ticks and ends the burst', async t => {
  const { clock, monitor, at } = await startResume(t, 0.1);
  assert.equal(clock.rate, 0.1);
  assert.equal(await at(62, 0), 0.1);
  assert.equal(await at(150, 0), 0.1);
  assert.equal(await at(202, 1), 0.1);
  assert.equal(await at(410, 2), 0.1);
  assert.equal(monitor.resumeBase, null);
});

test('resume with no speed history waits for motion and excludes time spent paused', async t => {
  const { clock, at } = await startResume(t, null);
  assert.equal(clock.rate, 0);
  assert.equal(await at(50, 0), 0);
  assert.equal(await at(90, 1), 0.25);
  assert.equal(await at(210, 3), 0.25);
});

test('a slower speed selected in CS2 during pause is recognized from whole ticks', async t => {
  const { monitor, at } = await startResume(t, 0.5);
  assert.equal(await at(28, 0), 0.5);
  assert.equal(await at(84, 1), 0.25);
  assert.equal(await at(142, 2), 0.25);
  assert.equal(await at(186, 2), 0.25);
  assert.equal(monitor.lastSpeed, 0.25);
});

test('a faster speed selected in CS2 replaces the old rate during the burst', async t => {
  const { monitor, at } = await startResume(t, 0.25);
  assert.equal(await at(30, 0), 0.25);
  assert.equal(await at(90, 2), 0.25);
  assert.equal(await at(150, 4), 0.5);
  assert.equal(await at(202, 6), 0.5);
  assert.equal(monitor.lastSpeed, 0.5);
});

test('a resume without progress falls back to the exact paused tick', async t => {
  const { clock, monitor, at } = await startResume(t, 0.25);
  assert.equal(await at(230, 0), 0);
  assert.equal(clock.tick(2000), 100);
  assert.equal(monitor.resumeBase, null);
});

test('a zero at the first tick boundary cannot demote quarter speed', async t => {
  const { at } = await startResume(t, 0.25);
  assert.equal(await at(75, 0), 0.25);
  assert.equal(await at(129, 2), 0.25);
  assert.equal(await at(220, 3), 0.25);
  assert.equal(await at(358, 5), 0.25);
  assert.equal(await at(870, 13), 0.25);
  assert.equal(await at(1120, 18), 0.25);
  assert.equal(await at(1370, 22), 0.25);
});

test('a single tick at 160 ms matches the slowest CS2 slider setting', async t => {
  const { at } = await startResume(t, 0.25);
  assert.equal(await at(67, 1), 0.25);
  assert.equal(await at(160, 1), 0.1);
  assert.equal(await at(205, 1), 0.1);
  assert.equal(await at(507, 3), 0.1);
});

test('the short resume timer samples automatically and stops on a seek', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, monitor, clock } = await startResume(t, 0.25);
  let reads = 0;
  client.readDemoPosition = async () => { reads++; return position(101); };
  t.mock.timers.tick(40);
  await drain();
  assert.equal(reads, 1);
  const jump = monitor.seek(200, { pauseAtTarget: true });
  t.mock.timers.tick(300);
  await drain();
  assert.equal(reads, 1);
  assert.equal(clock.anchorTick, null);
  monitor.reset();
  assert.equal((await jump).ok, false);
});

test('a new pause cancels the resume checks immediately', async t => {
  const { client, clock, monitor } = await startResume(t, 0.25);
  client.readDemoPosition = async () => position(101);
  client.emit('line', paused);
  await drain();
  assert.equal(clock.tick(2000), 101);
  assert.equal(clock.rate, 0);
  assert.equal(monitor.resumeBase, null);
});

test('a queued resume reads the recording again and rejects a different file', async () => {
  const { client, clock, monitor, sample } = setup();
  await sample(position(100));
  let release;
  client.readDemoPosition = () => new Promise(resolve => { release = resolve; });
  const pending = monitor.poll(demo);
  client.emit('line', resumed);
  client.emit('line', resumed);
  let reads = 0;
  client.readDemoPosition = async () => { reads++; return position(101, 'other.dem'); };
  release(position(100));
  await pending;
  await drain();
  assert.equal(reads, 1);
  assert.equal(clock.anchorTick, null);
  assert.equal(monitor.resumeBase, null);
});

// Spirit–Nemiga on Cache, donk, 64 Hz. The first 14 rows correspond to the
// command runs in the report, the last three to the native player controls.
// [remembered rate, actual rate, [[ms since unpause, ticks since 18413], ...]]
const traces = [
  [null, 0.25, [[35,0],[107,2],[143,2],[208,3],[407,6],[663,11]]],
  [0.25, 0.25, [[36,0],[72,1],[143,2],[212,3],[316,5],[580,9]]],
  [0.25, 0.25, [[38,0],[110,1],[178,2],[457,7],[716,11]]],
  [0.25, 0.5, [[37,0],[108,3],[177,5],[453,14],[692,21]]],
  [0.5, 0.25, [[33,0],[107,1],[175,2],[384,6],[615,9]]],
  [0.25, 0.1, [[35,0],[106,0],[142,0],[216,1],[427,2],[671,4]]],
  [0.25, 1, [[39,0],[78,2],[148,7],[220,12],[324,18],[606,36]]],
  [0.25, 0.5, [[37,0],[113,2],[184,5],[322,9],[561,17]]],
  [0.5, 0.25, [[36,0],[108,1],[181,2],[395,5],[640,9]]],
  [0.5, 0.5, [[38,0],[113,2],[184,4],[289,8],[537,16]]],
  [0.25, 0.25, [[35,0],[72,1],[145,2],[219,3],[360,6],[596,9]]],
  [0.25, 0.25, [[35,0],[107,1],[182,2],[366,5],[638,9]]],
  [0.25, 0.25, [[38,0],[114,1],[190,2],[261,3],[511,7],[759,11]]],
  [0.25, 0.25, [[35,0],[107,1],[177,3],[316,5],[580,9]]],
  [0.25, 0.1, [[18,0],[67,1],[113,1],[160,1],[205,1],[237,2],[507,3],[756,5]]],
  [0.25, 0.25, [[18,0],[67,1],[130,2],[194,3],[209,3],[461,7],[716,12]]],
  [0.5, 1, [[0,0],[51,2],[100,5],[162,9],[224,13],[359,22],[613,38]]],
];

test('replay all 17 Cache starts, including speed changes made during pause', async t => {
  let now;
  t.mock.method(Date, 'now', () => now);
  const file = 'spirit-vs-nemiga-m1-cache.dem';
  const reply = delta => 'Currently playing ' + (18413 + delta) + ' of 172356 ticks. Minutes:44.88 File:' + file;
  for (const [index, [remembered, target, samples]] of traces.entries()) {
    const { client, clock, monitor } = setup();
    t.after(() => monitor.reset());
    now = 1000;
    client.readDemoPosition = async () => reply(0);
    await monitor.poll(file);
    monitor.lastSpeed = remembered;
    now = 5000;
    let matched = false;
    for (const [i, [ms, delta]] of samples.entries()) {
      client.readDemoPosition = async () => {
        now = 5000 + ms;
        return reply(delta);
      };
      if (i === 0) {
        client.emit('line', resumed);
        await drain();
        assert.equal(clock.rate, remembered ?? 0, 'first confirmed read, run ' + index);
      } else {
        await monitor.poll(file);
      }
      assert.equal(clock.anchorTime, now);
      assert.equal(Math.floor(clock.anchorTick), 18413 + delta);
      if (clock.rate === target) matched = true;
      if (matched) assert.equal(clock.rate, target, 'unexpected rate change, run ' + index);
      if (remembered || delta) assert.ok(clock.rate > 0, 'false pause, run ' + index);
      if (ms >= 350) assert.ok(matched, 'speed still unknown, run ' + index);
    }
    assert.equal(monitor.lastSpeed, target, 'remembered rate, run ' + index);
    monitor.reset();
  }
});

test('a command during a seek, chat text and a disconnected client cannot start playback', async () => {
  const { client, clock, monitor, sample } = setup();
  await sample(position(100));
  let reads = 0;
  client.readDemoPosition = async () => { reads++; return position(101); };
  client.emit('line', 'player chat: ' + resumed);
  client.connected = false;
  client.emit('line', resumed);
  client.connected = true;
  const jump = monitor.seek(200, { pauseAtTarget: true });
  await sample(position(105));
  client.readDemoPosition = async () => { reads++; return position(200); };
  client.emit('line', resumed);
  await drain();
  assert.equal(reads, 0);
  assert.equal(clock.anchorTick, null);
  await sample(position(200));
  assert.equal((await jump).ok, true);
});

test('regular polling still detects motion when there is no resume message', async t => {
  const { clock, sample } = setup();
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  await sample(position(100));
  time += 250;
  await sample(position(104));
  assert.equal(clock.rate, 0.25);
  time += 250;
  await sample(position(104));
  assert.equal(clock.rate, 0);
});
