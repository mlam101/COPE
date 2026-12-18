'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { forPlayer, migrate, merge } = require('../src/renderer/dashboard/pool');
const key = 'a'.repeat(64),
  k2 = 'b'.repeat(64);
const storage = (fields) => Object.defineProperty(fields, 'getItem', { value: (k) => fields[k] ?? null });
test('migration unifies old histories by digest, including aliases and preserving addition order', () => {
  const rows = migrate(
    storage({
      'coach.history.p': JSON.stringify([{ file: 'X.dem', key }]),
      'coach.history.q': JSON.stringify([
        { file: 'B.dem', key: k2 },
        { file: 'A.dem', key },
      ]),
    }),
  );
  assert.deepEqual(
    rows.map((x) => x.key),
    [k2, key],
  );
  assert.equal(rows[1].file, 'A.dem');
  assert.equal(migrate(storage({ 'coach.pool.v1': '[]', 'coach.history.q': JSON.stringify(rows) })).length, 0);
});
test('excluded sources and different Steam IDs do not contribute, current analysis is not counted twice', () => {
  const row = {
    key,
    file: 'A.dem',
    state: 'ready',
    players: [
      { steamid: 'x', name: 'same', duels: [1] },
      { steamid: 'y', name: 'same', duels: [2] },
    ],
    enabled: true,
  };
  const items = [row, { ...row, key: k2, enabled: false }];
  assert.deepEqual(
    forPlayer(items, 'x').flatMap((x) => x.duels),
    [1],
  );
  assert.deepEqual(
    forPlayer(items, 'y').flatMap((x) => x.duels),
    [2],
  );
  assert.deepEqual(forPlayer(items, 'z'), []);
  const current = { key, player: 'x', duels: [3] };
  assert.deepEqual(forPlayer(items, 'x', current), [current]);
  row.enabled = false;
  assert.deepEqual(forPlayer(items, 'x', current), []);
});
test('library merges hard links and shows additions absent from recent history', () => {
  const rows = [
    { file: 'one.dem', identity: 'a' },
    { file: 'two.dem', identity: 'b' },
  ];
  const list = merge(
    rows,
    [{ file: 'active.dem', active: true }, { file: 'one.dem' }, { file: 'other.dem' }],
    new Map([['active.dem', 'a']]),
  );
  assert.equal(list.length, 3);
  assert.equal(list[0].active, true);
  assert.equal(list[0].pool, rows[0]);
  assert.equal(list[2].pool, rows[1]);
});
test('the cache rejects nonexistent demos and invalid keys', async () => {
  const { PoolCache } = require('../src/main/pool-cache');
  const c = new PoolCache(__dirname);
  assert.deepEqual(await c.prepare('missing.dem'), { state: 'missing' });
  assert.equal(await c.get('../outside'), null);
});

test('only new, explicitly opened recordings enter the automatic index', () => {
  const { shouldAdd, member } = require('../src/renderer/dashboard/pool');
  const row = { file: 'A.dem', identity: '123', enabled: false };
  const removed = new Set(['456']);
  assert(shouldAdd(row, true, removed));
  assert(!shouldAdd(row, false, removed));
  assert(!shouldAdd({ ...row, restoring: true }, true, removed));
  assert(!shouldAdd({ ...row, identity: '456' }, true, removed));
  assert(!shouldAdd(undefined, true, removed));
  assert.equal(member([row], 'hardlink.dem', '123'), row);
  assert.equal(member([row], 'a.dem'), row);
});
test('removal is idempotent and deletes only one valid summary', async (t) => {
  const fs = require('node:fs/promises'),
    path = require('node:path');
  const { PoolCache } = require('../src/main/pool-cache');
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'cope-cache-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const c = new PoolCache(dir);
  c.verified.set('file', key);
  for (const name of [key + '.json', k2 + '.json', key + '.dem'])
    await fs.writeFile(path.join(dir, name), 'original');
  for (const invalid of ['../bad', key + '.dem', null, [key]]) await assert.rejects(c.remove(invalid), /Bad key/);
  await c.remove(key);
  await c.remove(key);
  assert(!c.verified.has('file'));
  assert.deepEqual((await fs.readdir(dir)).sort(), [key + '.dem', k2 + '.json']);
});

test('bulk actions respect each recording’s availability and tracking preference', () => {
  const { batchTargets } = require('../src/renderer/dashboard/pool');
  const included = { file: 'one.dem', enabled: true, state: 'ready' };
  const excluded = { file: 'two.dem', enabled: false, state: 'ready' };
  const working = { file: 'three.dem', enabled: true, state: 'working' };
  const failed = { file: 'four.dem', enabled: true, state: 'failed' };
  const missing = { file: 'five.dem', enabled: false, state: 'missing' };
  const targets = batchTargets([
    { file: 'new.dem' },
    { file: 'lost.dem', missing: true },
    { pool: included },
    { pool: excluded },
    { pool: working },
    { pool: failed },
    { pool: missing, missing: true },
  ]);
  assert.deepEqual(targets.index, ['new.dem', 'four.dem']);
  assert.deepEqual(targets.exclude, [included, working, failed]);
  assert.deepEqual(targets.include, [excluded, missing]);
  assert.deepEqual(targets.remove, [included, excluded, working, failed, missing]);
});

test('unindexed hard links appear only once in select all and prefer the active path', () => {
  const aliases = new Map([
    ['first.dem', 'same'],
    ['link.dem', 'same'],
  ]);
  const list = merge([], [{ file: 'first.dem' }, { file: 'link.dem', active: true }], aliases);
  assert.deepEqual(
    list.map((i) => i.file),
    ['link.dem'],
  );
});
