'use strict';
// node scripts/bench-storage.cjs <dashboard profile>...
// Isolate compression from parsing, disk throughput and the age of the cache.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');

for (const profile of process.argv.slice(2)) {
  const dir = path.join(profile, 'analysis-cache');
  const files = fs.readdirSync(dir).filter(name => /^[a-f0-9]{40}\.json\.gz$/.test(name));
  assert.equal(files.length, 1, 'Expected one analysis per profile');
  const raw = zlib.gunzipSync(fs.readFileSync(path.join(dir, files[0])));
  const { header } = JSON.parse(raw);
  for (const level of [6, 1, 1, 6]) {
    const start = performance.now();
    const data = zlib.gzipSync(raw, {level});
    const ms = Math.round(performance.now() - start);
    assert.ok(zlib.gunzipSync(data).equals(raw));
    console.log(JSON.stringify({ map:header.meta.map, level, ms, bytes:data.byteLength }));
  }
}
