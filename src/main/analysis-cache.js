'use strict';
const versions = require('../core/weapon-versions');
// Saved analyses, so a demo opened again (also after a restart) does not have
// to be parsed and analyzed again. One gzipped JSON file per demo, keyed by the
// demo's path, size and modified time, plus a fingerprint of the analysis code:
// an update to the analysis invalidates old results automatically.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const CORE = ['analyze.js', 'coach.js', 'shot-engine.js', 'demo-loader.js', 'movement-samples.js', 'batch.js', 'weapons.js', 'weapon-limits.js', 'weapon-versions.js', 'stats.js'];
const MAX_DEMOS = 60;

// all is set only after every shooter has been analyzed.
function batchSummary(entry) {
  if (!entry?.header || !Array.isArray(entry.all)) return null;
  const analyses = [];
  for (const { steamid, name, counters } of entry.all) {
    if (!entry.players?.[steamid] || !counters?.all || !counters?.cope) return null;
    analyses.push({ player: { steamid, name }, summary: { counters } });
  }
  const weaponData = versions.identity(entry.header.meta.weaponData);
  return { map: entry.header.meta.map, analyses, ...(weaponData && { weaponData }) };
}

class AnalysisCache {
  constructor(dir, coreDir = path.join(__dirname, '..', 'core')) {
    this.dir = dir;
    const h = crypto.createHash('sha1');
    for (const f of CORE) { try { h.update(fs.readFileSync(path.join(coreDir, f))); } catch { /* packaged without it */ } }
    const fingerprint = h.digest('hex').slice(0, 12);
    // These Windows builds produce identical stored analyses. Keep
    // existing curves after the switch to columnar reads. Future edits get a new key.
    // The optional event batch for goals leaves regular analyses unchanged.
    this.version = ({
      // 0.4.27 shares snapshots and changes transfer and storage only.
      '5322ee18c487': '7c2045d682ba', '25346dd2ff91': '7c2045d682ba', '947d51e1688f': '7c2045d682ba',
      // 0.4.25 schedules the input probe earlier, using the same final tick extent.
      '93baf19df314': '7c2045d682ba', '389c4b318daf': '7c2045d682ba', 'a2832431febd': '7c2045d682ba',
      // 0.4.24 overlaps parsing and changes gzip levels, not the saved analysis.
      c2be3eff962d: '7c2045d682ba', '3116131f4023': '7c2045d682ba', '43e350a4d544': '7c2045d682ba',
      // 0.4.21 only exports the existing tick reader for partial checkpoints.
      '1dab03098410': '7d25263ba36b',
      '8fd2c006645a': '15edd098009d', '2b7f3242eff3': '15edd098009d',
      ffdc728701e0: 'b3226dfd7253',
    })[fingerprint] ?? fingerprint;
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* read-only: cache just misses */ }
  }

  keyFor(file) {
    const abs = path.resolve(file);
    const st = fs.statSync(abs);
    return { abs, size: st.size, mtimeMs: Math.round(st.mtimeMs), key: crypto.createHash('sha1').update(`${abs}|${st.size}|${Math.round(st.mtimeMs)}|${this.version}`).digest('hex') };
  }

  fileOf(key) { return path.join(this.dir, key + '.json.gz'); }

  // Match review needs the annotated events but none of the movement curves.
  // Keep this small companion under the same validity and eviction rules.
  reviewFile(key) { return path.join(this.dir, key + '.review.json.gz'); }

  saveReview(file, { meta, players, rounds, fires, hurts, deaths }) {
    if (meta.shotEngine?.status !== 'ready') return;
    try {
      const { key } = this.keyFor(file);
      if (!fs.existsSync(this.fileOf(key))) return;
      const target = this.reviewFile(key);
      const data = { key, meta, players, rounds, fires, hurts, deaths };
      fs.writeFileSync(target + '.tmp', zlib.gzipSync(JSON.stringify(data), { level: 1 }));
      fs.renameSync(target + '.tmp', target);
    } catch { /* Optional, the review worker can read the original. */ }
  }

  readReview(file) {
    try {
      const { key } = this.keyFor(file);
      const bytes = fs.readFileSync(this.reviewFile(key));
      const data = JSON.parse(zlib.gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }));
      if (data.key !== key || data.meta?.shotEngine?.status !== 'ready' ||
          !versions.compatible(data.meta.weaponData) ||
          ![data.players, data.rounds, data.fires, data.hurts, data.deaths].every(Array.isArray)) return;
      if (data.meta.weaponData) data.meta.weaponData = versions.resolve(data.meta.weaponData.patch);
      return data;
    } catch { return undefined; }
  }

  summaryFile(key) { return path.join(this.dir, key + '.batch.json'); }

  readSummary(file) {
    try {
      const { key } = this.keyFor(file);
      const data = JSON.parse(fs.readFileSync(this.summaryFile(key), 'utf8'));
      if (data.key === key && versions.compatible(data.summary?.weaponData) && Array.isArray(data.summary?.analyses) &&
          data.summary.analyses.every(a => a?.player?.steamid && a.summary?.counters?.all && a.summary.counters.cope))
        return data.summary;
    } catch { /* missing, obsolete or incomplete */ }
    return null;
  }

  writeSummary(key, summary) {
    const target = this.summaryFile(key);
    if (!summary) { fs.rmSync(target, { force: true }); return; }
    fs.writeFileSync(target + '.tmp', JSON.stringify({ key, summary }));
    fs.renameSync(target + '.tmp', target);
  }

  read(file) {
    let id;
    try { id = this.keyFor(file); } catch { return null; }
    try {
      const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(this.fileOf(id.key))).toString('utf8'));
      const meta = data.header?.meta;
      if (data.version !== this.version || !versions.compatible(meta?.weaponData)) return null;
      if (meta?.weaponData) meta.weaponData = versions.resolve(meta.weaponData.patch);
      return { ...data, key: id.key };
    } catch { return null; }
  }

  // entry: { header, players: { steamid: analysis }, all }
  write(file, entry) {
    if (entry.header?.meta?.shotEngine?.status === 'failed') return false;
    let id;
    try { id = this.keyFor(file); } catch { return false; }
    const data = { version: this.version, file: id.abs, size: id.size, mtimeMs: id.mtimeMs, savedAt: Date.now(), ...entry };
    try {
      const tmp = this.fileOf(id.key) + '.tmp';
      fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(data), { level: 1 }));
      fs.renameSync(tmp, this.fileOf(id.key));
      this.writeSummary(id.key, batchSummary(data));
      this.updateIndex(id.key, data);
      return true;
    } catch { return false; }
  }

  indexFile() { return path.join(this.dir, 'index.json'); }
  readIndex() { try { return JSON.parse(fs.readFileSync(this.indexFile(), 'utf8')); } catch { return []; } }

  updateIndex(key, data) {
    const h = data.header || {};
    const existing = this.readIndex();
    const replaced = existing.filter(e => e.file === data.file && e.key !== key);
    let idx = existing.filter((e) => e.key !== key && e.file !== data.file);
    idx.unshift({ key, file: data.file, map: h.meta && h.meta.map, coverage: h.meta?.coverage,
      rounds: (h.rounds || []).length, players: Object.keys(data.players || {}).length, savedAt: data.savedAt });
    const drop = idx.slice(MAX_DEMOS); idx = idx.slice(0, MAX_DEMOS);
    for (const e of [...replaced, ...drop]) {
      for (const file of [this.fileOf(e.key), this.summaryFile(e.key), this.reviewFile(e.key)]) {
        try { fs.unlinkSync(file); } catch { /* gone */ }
      }
    }
    fs.writeFileSync(this.indexFile(), JSON.stringify(idx));
  }

  // most recent first, only demos whose saved analysis is still valid
  recent(limit = 8) {
    const out = [];
    for (const e of this.readIndex()) {
      if (out.length >= limit) break;
      try { if (this.keyFor(e.file).key === e.key && fs.existsSync(this.fileOf(e.key))) out.push(e); } catch { /* demo moved or deleted */ }
    }
    return out;
  }

  clear() {
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.json.gz') || f.endsWith('.batch.json') || f === 'index.json') { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* ignore */ } }
  }
}

module.exports = { AnalysisCache, batchSummary };
