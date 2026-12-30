'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DemoClock } = require('../src/core/sync');
const { PlaybackRateLabel, PlaybackMonitor } = require('../src/main/playback-monitor');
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

test('playback labels absorb tick rounding, including when CS2 is in the background', () => {
  const label = new PlaybackRateLabel();
  const raw = [0.9702457956015523, 1, 0.9452846975088967, 1.073, 0.938, 1.1, 1, 0.958, 1.053];
  assert.deepEqual(raw.map((r,i) => label.read(r, 250*i)), raw.map(() => 1));
  assert.equal(label.read(0.25, 3000), 0.25);
  assert.equal(label.read(0.26726973684210525, 3250), 0.25);
  assert.equal(label.read(0, 3300), 0);
  for (const [i,r] of [0.125,0.1,0.5,1,1.5,2,4,8].entries())
    assert.equal(label.read(r, 3500+i*250), r);
});

test('labels preserve sustained nonstandard rates and count distinct clock times only', () => {
  const label = new PlaybackRateLabel();
  label.read(1, 0);
  for (let i=0; i<100; i++) assert.equal(label.read(0.95, 250), 1);
  for (const t of [500,750,1000]) assert.equal(label.read(0.95,t), 1);
  assert.equal(label.read(0.95,1250), 0.95);
  assert.equal(label.read(0.73423452,1500), 0.73);
  assert.equal(label.read(1,1750), 1);
});

const demo = 'mirage.dem';
test('different folders, ambiguous names and a changed length cannot confirm playback', async () => {
  const { recordingIdentity, readPosition } = require('../src/main/playback-monitor');
  const a = 'C:/csgo/replays/match.dem', b = 'D:/replays/match.dem';
  const identity = recordingIdentity(a, 'C:/csgo', [a, b]);
  const line = (file, total = 3000) => 'Currently playing 60 of ' + total + ' ticks. File:' + file;
  assert.equal(readPosition(line(b), identity), null);
  assert.equal(readPosition(line('match.dem'), identity), null);
  assert.equal(readPosition(line('REPLAYS/MATCH.dem'), identity).tick, 60);
  const { client, monitor } = setup();
  client.readDemoPosition = async () => line(a);
  await monitor.poll(identity);
  assert.equal(identity.total, 3000);
  for (const text of [line(b), line(a, 9000), line('match.dem')]) {
    const seek = monitor.seek(60, { pauseAtTarget: true });
    client.readDemoPosition = async () => text;
    await monitor.poll(identity);
    assert.equal((await seek).ok, false);
    assert.equal(monitor.previous, null);
  }
});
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

test('a pause one tick short retries once and still requires the exact target', async () => {
  const { client, clock, monitor, sample } = setup();
  const requests = [];
  client.gotoTick = (...args) => { requests.push(args); return true; };
  const jump = monitor.seek(2020, { pauseAtTarget:true });
  await sample(position(2019));
  assert.equal(requests.length, 1);
  await sample(position(2019));
  await sample(position(2019));
  assert.deepEqual(requests, [[2020,true],[2020,true]]);
  assert.equal(clock.anchorTick,null);
  await sample(position(2020));
  assert.equal((await jump).tick,2020);
  assert.equal(clock.rate,0);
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

test('a paused seek tolerates one empty read but still needs the correct file and tick', async () => {
  for (const [next, ok] of [[position(1200),true],['',false],[position(1200,'other.dem'),false]]) {
    const { client, clock, monitor, sample } = setup();
    const jump = monitor.seek(1200,{pauseAtTarget:true});
    client.emit('seek-complete',1200);
    await sample('');
    assert.ok(monitor.pending);
    assert.equal(clock.anchorTick,null);
    await sample(next);
    assert.equal((await jump).ok,ok);
    assert.equal(clock.anchorTick,ok?1200:null);
  }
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
  const { client, clock, sample } = setup();
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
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
  await drain(); // The first read after resume can still be on the paused tick.
  assert.equal(clock.rate, 0.25);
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
