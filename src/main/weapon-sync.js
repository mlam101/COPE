'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { crc32 } = require('node:zlib');
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { asset, overviewIndex } = require('./radar-assets');
const { decode } = require('./weapon-resource');
const bundled = require('../renderer/shared/spread-data');

const fields = ['maxSpeed', 'base', 'crouch', 'move', 'spread'];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function check(valid) {
  if (!valid) throw Error('Invalid CS2 weapon catalog');
}

function validate(data) {
  check(typeof data.version === 'string' && /^\d\.\d{2}\.\d\.\d$/.test(data.version));
  check(Object.keys(data.weapons).length === Object.keys(bundled.weapons).length);
  for (const [key, ref] of Object.entries(bundled.weapons)) {
    const w = data.weapons[key];
    check(w.name === ref.name && w.cls === ref.cls && w.mode === ref.mode && !!w.alt === !!ref.alt);
    check(Number.isInteger(w.pellets) && w.pellets > 0 && w.pellets <= 64 && Number.isFinite(w.range) && w.range > 0 && w.range <= 65536);
    for (const stats of w.alt ? [w, w.alt] : [w]) {
      check(stats.maxSpeed >= 1 && fields.every(f => Number.isFinite(stats[f]) && stats[f] >= 0 && stats[f] <= 1000));
    }
  }
  return data;
}

function catalog(root, version) {
  const weapons = {};
  for (const [key, ref] of Object.entries(bundled.weapons)) {
    const row = root['weapon_' + key];
    check(row);
    const mode = row.m_nZoomLevels ? 'Scoped' :
      row.m_eSilencerType === 'WEAPONSILENCER_DETACHABLE' ? 'Silencer' :
      row.m_bHasBurstMode ? 'Burst fire' : row.m_bIsRevolver ? 'Rapid fire' : '';
    function stats(i) {
      function value(field) {
        const pair = row['m_fl' + field];
        const n = Array.isArray(pair) ? pair[i] : pair;
        check(Number.isFinite(n));
        return n;
      }
      const milli = field => Number((value(field) * 1000).toFixed(6));
      return { maxSpeed: value('MaxSpeed'), base: milli('InaccuracyStand'), crouch: milli('InaccuracyCrouch'),
        move: milli('InaccuracyMove'), spread: milli('Spread') };
    }
    weapons[key] = { name: ref.name, cls: ref.cls, pellets: row.m_nNumBullets, range: row.m_flRange,
      ...stats(0), ...(mode && { mode, alt: stats(1) }) };
  }
  return validate({version, weapons});
}

function differences(before, after) {
  const changes = [];
  if (!before) return changes;
  for (const [key, w] of Object.entries(after.weapons)) {
    const old = before.weapons[key];
    for (const alt of w.alt ? [false, true] : [false]) {
      for (const field of alt ? fields : [...fields, 'pellets', 'range']) {
        const from = (alt ? old.alt : old)[field], to = (alt ? w.alt : w)[field];
        if (from !== to) changes.push({ key, mode: alt ? w.mode : '', field, from, to });
      }
    }
  }
  return changes;
}

function stamp(file) {
  const {size, mtimeNs} = fs.statSync(file, {bigint: true});
  return size + '/' + mtimeNs;
}
function identify(dir) {
  const info = fs.readFileSync(path.join(dir, 'steam.inf'), 'utf8');
  const version = /^PatchVersion=(\d\.\d{2}\.\d\.\d)\s*$/m.exec(info)?.[1];
  check(version && /^appID=730\s*$/m.test(info));
  return {version, stamp: digest([info, stamp(path.join(dir, 'pak01_dir.vpk'))])};
}
function loadHistory(dir) {
  const history = [];
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!/^\d{5}\.json$/.test(file)) continue;
      try {
        const location = path.join(dir, file);
        if (fs.statSync(location).size > 128 * 1024) continue;
        const { record, hash } = JSON.parse(fs.readFileSync(location, 'utf8'));
        check(hash === digest(record) && record.data.version.replaceAll('.', '') + '.json' === file);
        validate(record.data);
        history.push(record);
      } catch { /* Ignore only the damaged snapshot. */ }
    }
  } catch { /* First launch. */ }
  return history.sort((a,b) => b.saved - a.saved);
}
function save(dir, record) {
  const file = path.join(dir, record.data.version.replaceAll('.', '') + '.json');
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.mkdirSync(dir, {recursive:true});
  try {
    fs.writeFileSync(temp, JSON.stringify({record, hash: digest(record)}));
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, {force:true}); }
}

function sync(dir, cache, readResource = decode) {
  const history = loadHistory(cache);
  let current = history[0]?.data ?? bundled;
  let source = history.length ? 'cache' : 'bundled';
  let saved = true;
  try {
    const id = identify(dir);
    let record = history.find(r => r.data.version === id.version);
    if (!record || record.stamp !== id.stamp || !/^pak01(?:_dir|_\d+)\.vpk$/.test(record.part) ||
        stamp(path.join(dir, record.part)) !== record.partStamp) {
      const entry = overviewIndex(dir, 'pak01_dir.vpk', true).get('weapons');
      check(entry && entry.size < 4 * 1024 * 1024);
      const partStamp = stamp(entry.file);
      const bytes = asset(entry);
      check(crc32(bytes) === entry.crc);
      const data = catalog(readResource(bytes), id.version);
      check(identify(dir).stamp === id.stamp && stamp(entry.file) === partStamp);
      record = {data, stamp:id.stamp, part:path.basename(entry.file), partStamp};
    }
    if (history[0] !== record) {
      record.saved = Date.now();
      try { save(cache, record); } catch { saved = false; }
    }
    current = record.data;
    source = 'game';
  } catch { /* Steam may be updating. Never replace a good snapshot on failure. */ }
  const versions = { [bundled.version]:bundled };
  for (const r of history) versions[r.data.version] = r.data;
  versions[current.version] = current;
  const previous = history.find(r => r.data.version !== current.version)?.data ??
    (current.version !== bundled.version ? bundled : null);
  return { current, versions, source, saved, previous:previous?.version, changes:differences(previous, current) };
}

function start(cache) {
  return new Promise(resolve => {
    const worker = new Worker(__filename, {workerData:{cache}});
    const timeout = setTimeout(() => worker.terminate(), 8000);
    worker.once('message', resolve);
    worker.once('error', () => resolve(null));
    worker.once('exit', () => { clearTimeout(timeout); resolve(null); });
  });
}
if (parentPort && require.main === module) {
  let cfg;
  try { cfg = require('./gsi-config').findCs2CfgDir(); } catch { /* Offline installation. */ }
  parentPort.postMessage(sync(cfg && path.dirname(cfg), workerData.cache));
}
module.exports = { sync, start, validate, catalog, differences };
