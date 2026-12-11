'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

test('packaged Windows reader matches the documented artifact', () => {
  const relative = 'src/native/demoparser2.win32-x64-msvc.node';
  const file = path.join(__dirname, '..', relative);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const readme = fs.readFileSync(path.join(path.dirname(file), 'README.md'), 'utf8');
  assert.ok(readme.includes(digest));
  assert.ok(require('../package.json').build.asar.unpack.includes('src/native/*.node'));
});

test('direct SourceTV import exposes rounds and player shots from Cache', {
  skip: !process.env.COPE_CACHE_DEMO || process.platform !== 'win32' || process.arch !== 'x64',
}, () => {
  const { raw } = require('../src/core/demo-loader').loadDemo(process.env.COPE_CACHE_DEMO);
  const player = raw.players.find(p => p.name.toLowerCase() === 'donk');
  assert.equal(raw.meta.map, 'de_cache');
  assert.ok(raw.rounds.length > 0);
  assert.ok(player && raw.fires.some(f => f.steamid === player.steamid));
});
