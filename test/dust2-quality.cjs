'use strict';
// Regression recording: FURIA vs Spirit, map 2 (Dust2). No CS2 process required.
const assert = require('node:assert/strict');
const engine = require('../src/core/shot-engine');
const { loadDemo } = require('../src/core/demo-loader');
const { analyzePlayer, matchShotsToHits, DEFAULTS } = require('../src/core/analyze');
const { weaponKey } = require('../src/core/weapons');

async function run(file) {
  const { raw, tickSource } = await loadDemo(file, undefined, null, engine.readShotsAsync(file));
  assert.equal(raw.meta.map, 'de_dust2');
  console.log('Dust2', raw.meta.coverage);
  assert.equal(raw.meta.coverage.total, 3199);
  assert.equal(raw.meta.coverage.measured, 3198);
  assert.equal(raw.meta.coverage.judged, 3198);
  const live = f => raw.rounds.some(r => f.tick >= r.freezeEndTick && f.tick <= r.endTick);
  const shots = raw.players.flatMap(p => matchShotsToHits(raw.fires, raw.hurts, p.steamid, DEFAULTS)).filter(live);
  assert.equal(shots.length, 3199);
  for (const s of shots) if (s.measurement)
    assert.equal(s.measurement.reportHit, s.hits.length > 0, 'hit at ' + s.tick);

  const awp = raw.fires.filter(f => live(f) && weaponKey(f.weapon) === 'awp');
  assert.equal(awp.length, 105);
  const frames = tickSource([...new Set(awp.flatMap(f => [f.tick - 1, f.tick]))].sort((a,b) => a-b), null);
  // Use real shot frames and no engine annotations. Duel traces are covered
  // separately by the generated match tests, so only retain AWP frames here.
  const fallback = { ...raw, fires: awp.map(({ measurement, ...f }) => f), hurts: [], deaths: [] };
  let compared = 0, kills = 0;
  const corrected = [];
  for (const id of new Set(awp.map(f => f.steamid))) {
    const marks = analyzePlayer(fallback, id, ticks => new Map(ticks.map(t => [t, frames.get(t)]))).fireMarks;
    for (const shot of marks) {
      const official = awp.find(f => f.steamid === id && f.tick === shot.tick).measurement;
      assert.equal(shot.verdictSource, 'local');
      assert.equal(shot.limit, official.limit, 'AWP threshold at ' + shot.tick);
      assert.equal(shot.scoped, official.scoped, 'AWP scope at ' + shot.tick);
      if ([67007, 90405].includes(shot.tick)) {
        assert.equal(shot.withinLimit, false);
        corrected.push(shot.tick);
        console.log('Fixed speed verdict', shot.tick, shot.speed, shot.limit);
      }
      if (raw.deaths.some(d => d.tick === shot.tick && d.attacker === id && weaponKey(d.weapon) === 'awp')) kills++;
      compared++;
    }
  }
  assert.equal(compared, 105);
  assert.deepEqual(corrected.sort((a,b) => a-b), [67007, 90405]);
  assert.equal(kills, 32);
  console.log({ compared, kills });
}
run(process.argv[2] || process.env.DUELLENS_TEST_DEMO).catch(e => { console.error(e); process.exitCode = 1; });
