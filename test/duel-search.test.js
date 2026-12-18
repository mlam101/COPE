'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { find, restore } = require('../src/renderer/dashboard/duel-search');

const catalog = {
  shortFile: h => h.file,
  label: outcome => outcome,
  weapon: key => key === 'usp_silencer' ? 'USP-S' : 'AK-47',
};
const history = [
  { key: 'a', file: 'demo 10', map: 'de_nuke', duels: [
    { id: 2, enemy: 'GÉNÉRAL', r: 1, side: 3, damage: 100, delay: 0, speed: false, outcome: 'won',
      weapon: 'usp_silencer', flash: true, opening: true },
    { id: 12, enemy: 'Ace', r: 2, side: 3, damage: 4, delay: null, weapon: 'ak47' },
  ] },
  { key: 'b', file: 'demo 2', map: 'de_cache', duels: [
    { id: 2, enemy: 'general2', r: 1, side: 2, damage: 31, delay: 76, weapon: 'ak47', speed: true },
  ] },
];
const search = f => find(history, f, catalog);

test('live search matches partial names, display weapons and combined constraints', () => {
  assert.equal(search({ enemy: ' GENe ' }).length, 2);
  assert.equal(search({ gun: 'AK-4' }).length, 2);
  assert.equal(search({ gun: 'usps', demo: '10', side: '3', result: 'won', map: 'de_nuke',
    round: '1', number: '2', opening: true, flash: true, over: true, minimum: '100', maximum: '0' }).length, 1);
  assert.equal(search({ maximum: '100' }).length, 2);
  assert.equal(search({ enemy: 'absent' }).length, 0);
});
test('sort uses numbers, keeps missing delays last and preserves recording and duel identifiers', () => {
  assert.deepEqual(search({ sort: 'damage' }).map(d => d.damage), [4, 31, 100]);
  assert.deepEqual(search({ sort: 'delay', desc: true }).map(d => d.delay), [76, 0, null]);
  assert.deepEqual(search({ sort: 'demo' }).map(d => [d.index, d.id]), [[1, 2], [0, 2], [0, 12]]);
  assert.deepEqual(search({}).map(d => d.damage), [100, 4, 31]);
});
test('old saved filters retain their exact weapon, demo scope and speed constraint', () => {
  const saved = { context: 'over', key: 'a', weapon: 'usp_silencer' };
  assert.deepEqual(search(restore(saved)).map(d => d.id), [2]);
  assert.equal(search(restore({ context: 'over', weapon: 'ak47' })).length, 0);
  assert.equal(saved.context, 'over');
});
