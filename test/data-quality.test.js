'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { profileStore } = require('../src/main/profile-store');
const { coverage } = require('../src/core/shot-engine');
const { buildMatch } = require('./fixtures/match-generator');
const { analyzePlayer } = require('../src/core/analyze');

test('shot coverage counts both verdicts once, excludes warmup, grenades and missing measurements', () => {
  const rounds = [{ freezeEndTick: 10, endTick: 20 }];
  const complete = { speed: 0, limit: 34, shotAccurate: true };
  const fire = (tick, measurement = complete, weapon = 'awp') => ({ tick, weapon, measurement });
  const fires = [fire(8), fire(10), fire(12, null), fire(13, { ...complete, shotAccurate: null }),
    fire(14, { ...complete, speed: null }), fire(15, complete, 'hegrenade'),
    fire(20, { ...complete, shotAccurate: false }), fire(21)];
  assert.deepEqual(coverage(fires, rounds, 'ready'), { total: 5, measured: 3, judged: 2, status: 'ready' });
  assert.deepEqual(coverage([], [], 'ready'), { total: 0, measured: 0, judged: 0, status: 'ready' });
  assert.deepEqual(coverage([fire(11, null)], rounds, 'failed'), { total: 1, measured: 0, judged: 0, status: 'failed' });
});

test('scope fallback requires the same rifle on the preceding tick and preserves the official mode', () => {
  const { raw, tickSource } = buildMatch({ players: [{ steamid:'me', name:'Me', team:2 }, { steamid:'a', name:'Enemy', team:3 }],
    me:'me', rounds:1, duels:[{round:0, enemy:'a', at:10, dist:900, weapon:'awp', enemyWeapon:'ak47',
      move:'still', shots:[{dt:0,hit:true}], enemyShots:[]}] });
  const fire = raw.fires.find(f => f.steamid === 'me');
  for (const [weapon, official, limit] of [['awp',false,34], ['ssg08',false,68], [null,false,68], ['awp',true,68]]) {
    fire.measurement = official ? { limit:68, scoped:false, speed:50, withinLimit:true, verdict:'accurate' } : null;
    const a = analyzePlayer(raw, 'me', (ticks, ids) => {
      const frames = tickSource(ticks, ids);
      if (frames.has(fire.tick - 1)) {
        if (weapon) Object.assign(frames.get(fire.tick - 1).get('me'), { scoped:true, weapon });
        else frames.delete(fire.tick - 1);
      }
      Object.assign(frames.get(fire.tick).get('me'), { scoped:false, vx:50, vy:0 });
      return frames;
    });
    const d = a.duels[0];
    for (const s of [d.shots[0], a.fireMarks[0]]) {
      assert.equal(s.limit, limit);
      assert.equal(s.withinLimit, limit === 68);
    }
    assert.equal(d.speedTrace.find(p => p.tick === fire.tick).limit, limit);
  }
});

for (const name of ['settings.json', 'session.json']) {
  test(name + ' preserves damaged bytes across repeated recoveries and writes a valid replacement', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duellens-profile-'));
    t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
    const file = path.join(dir, name);
    const store = profileStore(file);
    assert.deepEqual(store.load(), {});
    assert.equal(store.save({ test:1 }), true);
    assert.deepEqual(store.load(), { test:1 });
    assert.equal(fs.existsSync(file + '.bak'), false);
    fs.writeFileSync(file, '{"unfinished":');
    assert.deepEqual(store.load(), {});
    assert.equal(store.save({ a:2 }), true);
    fs.writeFileSync(file, 'null');
    assert.deepEqual(store.load(), {});
    assert.equal(store.save({ a:3 }), true);
    assert.equal(fs.readFileSync(file + '.bak', 'utf8'), '{"unfinished":');
    assert.equal(fs.readFileSync(file + '.1.bak', 'utf8'), 'null');
    assert.deepEqual(store.load(), { a:3 });
    assert.equal(fs.existsSync(file + '.tmp'), false);
  });
}
