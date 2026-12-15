'use strict';
require('./overlay-fixture.cjs')(async ({ read, wc, until, tick, assert }) => {
  // A small correction used to keep easing for several frames after a pause.
  await until('lastFrameTick === ' + tick);
  wc.send('sync', { anchorTick: tick - 2, anchorTime: Date.now(), rate: 0, netcon: true, gsiAge: 0 });
  await until('lastFrameTick !== ' + tick);
  assert.equal(await read('lastFrameTick'), tick - 2);
  return ['#chip'];
});
