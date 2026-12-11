'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pack, reader } = require('../src/core/movement-pages');

test('prepared movement matches recorded rows across gaps, seeks and page eviction', () => {
  const rows = [0, 3, 255, 256, 511, 2048, 4608].map((tick, i) =>
    [tick, i ? 0 : null, 1, i ? 'AK-47' : null, 0, i ? -i : null, 1, 0, 1, i ? 0 : null]);
  const expected = new Map(rows.map(row => [row[0], row]));
  const packed = pack(rows);
  assert.equal(packed.length, rows.length);
  const read = reader(packed);
  for (const tick of [...Array(4609).keys(), 256, 255, -1, 4700, 0]) {
    assert.deepEqual(read(tick), expected.get(tick) ?? null);
  }
  assert.equal(reader(pack([]))(0), null);
});
