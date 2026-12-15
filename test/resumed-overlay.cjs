'use strict';
const { EventEmitter } = require('node:events');
const { DemoClock } = require('../src/core/sync');
const { PlaybackMonitor } = require('../src/main/playback-monitor');

require('./overlay-fixture.cjs')(async ({ wc, until, tick, read, assert }) => {
  const client = new EventEmitter();
  client.connected = true;
  let reads = 0;
  client.readDemoPosition = async () => {
    // Hold later checks so even a slow renderer sees the first anchor.
    if (++reads > 2) return new Promise(() => {});
    return 'Currently playing ' + tick + ' of 30000 ticks. File:fixture.dem';
  };
  const clock = new DemoClock();
  const monitor = new PlaybackMonitor(client, clock, () => {
    const { anchorTick, anchorTime, rate } = clock;
    wc.send('sync', { anchorTick, anchorTime, rate, netcon: true, gsiAge: 0 });
  });
  try {
    await monitor.poll('fixture.dem');
    await until("document.getElementById('chipText').textContent.includes('paused')");
    monitor.lastSpeed = 0.25;
    client.emit('line', 'CGameRules - unpaused on tick 109483, pause duration was 0 ticks');
    // No periodic poll and no change of integer tick. The graph should
    // extrapolate from the fresh position before another tick arrives.
    await until("document.getElementById('chipText').textContent.includes('0.25× speed')");
    await until('lastFrameTick > ' + tick);
    assert.equal(await read('O.sync.anchorTick'), tick);
    return ['#chip'];
  } finally {
    monitor.reset();
  }
});
