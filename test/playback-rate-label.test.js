'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlaybackRateLabel } = require('../src/main/playback-rate-label');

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
