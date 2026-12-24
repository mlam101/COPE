'use strict';
// node scripts/bench-reader.cjs <old .node> <new .node> <Cache.dem> <Dust2.dem>
// Same first full board request as review-worker.js. Isolate each native call
// so an abort in the older module cannot silently discard the rest of the run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function probe(moduleFile, demo) {
  const reader = require(path.resolve(moduleFile));
  const buffer = fs.readFileSync(demo);
  const props = ['X', 'Y', 'Z', 'yaw', 'team_num', 'is_alive', 'health'];
  const ticks = Array.from({ length: 12000 }, (_, i) => 8 * i);
  const start = performance.now();
  const rows = reader.parseTicks(buffer, props, ticks);
  const elapsed = Math.round(performance.now() - start);
  const expected = new Set(ticks);
  assert.ok(rows.length);
  for (const row of rows) assert.ok(expected.has(row.tick), 'Unexpected tick ' + row.tick);
  const sample = rows.find(row => row.tick === 10856 && row.steamid === '76561198200982290');
  console.log(JSON.stringify({ elapsed, rows: rows.length, ticks: new Set(rows.map(r => r.tick)).size,
    sample: sample && [sample.X, sample.Y, sample.Z, sample.yaw, sample.team_num, sample.health, sample.is_alive] }));
}

if (process.argv[2] === '--probe') {
  probe(process.argv[3], process.argv[4]);
} else {
  const [before, after, ...files] = process.argv.slice(2);
  assert.ok(files.length && before && after, 'Expected two native modules and at least one demo');
  for (const demo of files) {
    for (const index of [0, 1, 1, 0, 1, 0, 0, 1]) {
      const file = [before, after][index];
      const result = spawnSync(process.execPath, [__filename, '--probe', file, demo],
        { encoding: 'utf8', timeout: 120000, env: { ...process.env, CS2_PROF: '1' } });
      const label = { demo: path.basename(demo), version: index ? 'after' : 'before' };
      if (result.status !== 0) {
        console.error(JSON.stringify({ ...label, error: result.error?.message || result.stderr.slice(0, 500), status: result.status }));
        process.exitCode = 1;
        continue;
      }
      const replay = result.stderr.split(/\r?\n/).find(line => line.includes('sequential replay:'));
      const retry = result.stderr.split(/\r?\n/).find(line => line.includes('retry range '));
      console.log(JSON.stringify({ ...label, ...JSON.parse(result.stdout), retry, replay }));
    }
  }
}
