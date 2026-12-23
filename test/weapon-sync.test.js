'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { crc32 } = require('node:zlib');
const { sync, validate, differences } = require('../src/main/weapon-sync');
const { decode } = require('../src/main/weapon-resource');
const { AnalysisCache } = require('../src/main/analysis-cache');
const { PoolCache } = require('../src/main/pool-cache');
const versions = require('../src/core/weapon-versions');
const limits = require('../src/core/weapon-limits');
const { accurateSpeed } = require('../src/core/weapons');
const spread = require('../src/renderer/shared/spread');
const bundled = require('../src/renderer/shared/spread-data');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-weapon-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

// Only the test resource is synthetic. Exercise the real VPK entry, CRC and snapshot checks.
function fixture(dir, version) {
  fs.writeFileSync(path.join(dir, 'steam.inf'), 'appID=730\nPatchVersion=' + version + '\n');
  const bytes = Buffer.from(version);
  const entry = Buffer.alloc(18);
  entry.writeUInt32LE(crc32(bytes));
  entry.writeUInt32LE(bytes.length, 12);
  entry.writeUInt16LE(65535, 16);
  const tree = Buffer.concat([Buffer.from('vdata_c\0scripts\0weapons\0'), entry, Buffer.alloc(3)]);
  const header = Buffer.alloc(28);
  header.writeUInt32LE(0x55aa1234);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(tree.length, 8);
  fs.writeFileSync(path.join(dir, 'pak01_dir.vpk'), Buffer.concat([header, tree]));
  fs.writeFileSync(path.join(dir, 'pak01_000.vpk'), bytes);
  const raw = {};
  for (const [key, w] of Object.entries(bundled.weapons)) {
    const pair = (k, scale = 1) => [w[k] / scale, (w.alt ?? w)[k] / scale];
    raw['weapon_' + key] = {
      m_nZoomLevels: +(w.mode === 'Scoped'), m_bIsRevolver: w.mode === 'Rapid fire',
      m_bHasBurstMode: w.mode === 'Burst fire', m_eSilencerType: w.mode === 'Silencer' ? 'WEAPONSILENCER_DETACHABLE' : '',
      m_flRange: w.range, m_nNumBullets: w.pellets, m_flMaxSpeed: pair('maxSpeed'),
      m_flInaccuracyStand: pair('base', 1000), m_flInaccuracyCrouch: pair('crouch', 1000),
      m_flInaccuracyMove: pair('move', 1000), m_flSpread: pair('spread', 1000),
    };
  }
  return raw;
}

test('read once per patch, list individual changes and preserve earlier demo values', t => {
  const dir = temp(t), cache = path.join(dir,'cache');
  const old = fixture(dir, '1.42.0.5');
  const first = sync(dir, cache, () => old);
  assert.equal(first.source, 'game');
  assert.deepEqual(first.changes, []);
  const warm = sync(dir, cache, () => { throw Error('unnecessary parse'); });
  assert.equal(warm.source, 'game');
  const next = fixture(dir, '1.42.0.6');
  next.weapon_awp.m_flMaxSpeed[1] = 90;
  next.weapon_ak47.m_flInaccuracyStand[0] = 0.02;
  const result = sync(dir, cache, () => next);
  assert.equal(result.previous, '1.42.0.5');
  assert.equal(result.changes.length, 2);
  assert(result.changes.some(c => c.mode === 'Scoped' && c.key === 'awp' && c.to === 90));
  assert.equal(spread.profile('ak47', false, result.current.weapons).base, 20);
  const bank = versions.profiles(result.current, result.versions);
  const prior = versions.resolve('14205', bank), now = versions.resolve(14206, bank);
  assert.equal(prior.exact, true);
  assert.equal(accurateSpeed('AWP', true, prior.speeds), 34);
  assert.equal(limits.limit('weapon_awp', true, now.speeds), 90 * limits.ratio);
  assert.equal(versions.resolve(14200, bank).exact, false);
  assert.equal(versions.resolve(undefined, bank).version, now.version);
  assert.deepEqual(sync(null, cache).current, result.current);
});

test('reject incomplete updates, corrupted archives and invalid snapshots without overwriting good data', t => {
  const dir = temp(t), cache = path.join(dir,'cache');
  assert.equal(sync(null, cache).source, 'bundled');
  const original = fixture(dir, '1.42.0.5');
  assert.equal(sync(dir, cache, () => original).saved, true);
  const partial = fixture(dir, '1.42.0.6');
  delete partial.weapon_ak47;
  assert.equal(sync(dir, cache, () => partial).source, 'cache');
  fs.writeFileSync(path.join(dir, 'pak01_000.vpk'), 'not a vpk');
  assert.equal(sync(dir, cache, () => original).current.version, '1.42.0.5');
  assert.deepEqual(fs.readdirSync(cache), ['14205.json']);
  fs.writeFileSync(path.join(cache, '14205.json'), '{}');
  assert.equal(sync(null, cache).source, 'bundled');
  assert.throws(() => decode(Buffer.alloc(128)));
  const bad = structuredClone(bundled);
  bad.weapons.awp.alt.maxSpeed = Infinity;
  assert.throws(() => validate(bad));
  const fresh = fixture(dir, '1.42.0.6');
  const readOnly = sync(dir, path.join(dir, 'steam.inf'), () => fresh);
  assert.equal(readOnly.source, 'game');
  assert.equal(readOnly.saved, false);
});

test('invalidate only results whose movement limits changed, including batch and progress', async t => {
  const dir = temp(t), file = path.join(dir, 'demo.dem');
  const cache = new AnalysisCache(dir), pool = new PoolCache(dir), key = 'a'.repeat(64);
  const initial = versions.active();
  t.after(() => versions.install(initial));
  fs.writeFileSync(file, 'demo');
  const weaponData = versions.resolve(14200);
  const entry = { header:{meta:{weaponData, map:'de_cache'}}, all:[], players:{} };
  assert(cache.write(file, entry));
  fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify({ key, players:[{duels:[]}], weaponData:versions.identity(weaponData) }));
  const next = structuredClone(bundled);
  next.version = '1.42.0.9';
  next.weapons.ak47.move++;
  versions.install(versions.profiles(next, [next]));
  assert.equal(cache.read(file).header.meta.weaponData.version, next.version);
  assert(cache.readSummary(file));
  assert(await pool.get(key));
  next.weapons.ak47.maxSpeed++;
  versions.install(versions.profiles(next, [next]));
  assert.equal(cache.read(file), null);
  assert.equal(cache.readSummary(file), null);
  assert.equal(await pool.get(key), null);
});

test('match and overlay use the same weapon names, aliases and scoped speed limits', () => {
  for (const [key, w] of Object.entries(bundled.weapons)) {
    if (w.cls === 'equipment') continue;
    for (const scoped of [false, true]) {
      const expected = (scoped && w.mode === 'Scoped' ? w.alt.maxSpeed : w.maxSpeed) * limits.ratio;
      assert.equal(accurateSpeed('weapon_' + key, scoped), expected);
      assert.equal(limits.limit(w.name, scoped), expected);
    }
  }
  assert.equal(limits.limit('weapon_knife', false), null);
});

test('installed game resource matches the reference for the same patch', t => {
  const cfg = require('../src/main/gsi-config').findCs2CfgDir();
  if (!cfg) return t.skip('CS2 not installed');
  const data = sync(path.dirname(cfg), temp(t));
  assert.equal(data.source, 'game');
  if (data.current.version === bundled.version) assert.deepEqual(differences(bundled, data.current), []);
});
