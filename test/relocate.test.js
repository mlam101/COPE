'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { stamp, digest } = require('../src/main/pool-cache');
const { findRecordings } = require('../src/main/relocate');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cope-lookup-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const file = path.join(dir,'source.dem'), root = path.join(dir,'new');
  await fs.mkdir(root);
  await fs.writeFile(file, Buffer.alloc(4096, 1));
  const original = {file, identity:await stamp(file), key:await digest(file)};
  await fs.rename(file, path.join(root,'renamed.DEM'));
  return {root, original};
}

test('rejects a same-name same-size impostor, ignores duplicate copies and keeps missing rows separate', async t => {
  const {root, original} = await fixture(t);
  await fs.writeFile(path.join(root,'source.dem'), Buffer.alloc(4096, 2));
  await fs.copyFile(path.join(root,'renamed.DEM'), path.join(root,'duplicate.dem'));
  const other = {file:path.join(root,'absent.dem'), key:'a'.repeat(64)};
  const {matches, checked} = await findRecordings(root, [original, other], new AbortController().signal);
  assert.equal(checked, 3);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].key, original.key);
  assert.notEqual(path.basename(matches[0].file), 'source.dem');
});

test('a cancelled scan returns no changes and a restored source is left in place', async t => {
  const {root, original} = await fixture(t);
  const controller = new AbortController();
  await assert.rejects(findRecordings(root, [original], controller.signal, () => controller.abort()),
    {name:'AbortError'});
  await fs.copyFile(path.join(root,'renamed.DEM'), original.file);
  assert.deepEqual((await findRecordings(root, [original], new AbortController().signal)).matches, []);
});
