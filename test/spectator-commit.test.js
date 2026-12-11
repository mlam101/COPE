'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('a late commit cannot replace the last staged camera target', () => {
  const handlers = {}, ready = [], shown = [];
  const ctx = vm.createContext({ api: {
    on: (name, fn) => { handlers[name] = fn; },
    playerReady: n => ready.push(n),
  } });
  const file = path.join(__dirname, '../src/renderer/shared/player-selection.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
  ctx.onPlayerSelection((analysis, sync) => shown.push([analysis.name, sync.anchorTick]));
  for (const [generation, name] of [[1, 'donk'], [2, 'sh1ro'], [3, 'zont1x']]) {
    handlers['player:loading']();
    handlers['player:stage']({ generation, analysis: { name } });
  }
  for (const generation of [2, 1, 3]) handlers['player:commit']({ generation, sync: { anchorTick: 9876 } });
  assert.deepEqual(ready, [1, 2, 3]);
  assert.deepEqual(shown, [['zont1x', 9876]]);
  handlers['player:stage']({ generation: 4, analysis: { name: 'old recording' } });
  handlers['demo:loaded']();
  handlers['player:commit']({ generation: 4, sync: { anchorTick: 0 } });
  assert.equal(shown.length, 1);
});
