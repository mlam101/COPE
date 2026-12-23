'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/renderer/shared/spread');
const { WEAPONS } = require('../src/core/weapons');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);

test('the lab covers every gun, the Zeus, and only selectable secondary modes', () => {
  assert.deepEqual(Object.keys(S.WEAPONS).sort(), [...Object.keys(WEAPONS), 'taser'].sort());
  assert.deepEqual(Object.keys(S.WEAPONS).filter(k => S.WEAPONS[k].alt).sort(),
    ['aug','awp','famas','g3sg1','glock','m4a1_silencer','revolver','scar20','sg556','ssg08','usp_silencer']);
  assert.equal(S.WEAPONS.taser.range, 120);
  assert.equal(S.WEAPONS.nova.pellets, 9);
  assert.equal(S.WEAPONS.xm1014.pellets, 6);
  assert.equal(S.profile('awp', true).maxSpeed, 100);
  assert.equal(S.profile('aug', true).maxSpeed, 150);
  assert.equal(S.profile('sg556', true).maxSpeed, 150);
  assert.equal(S.profile('revolver', true).spread, 68);
});

test('first shot reference points from weapon data and recorded fire_bullets', () => {
  const ak = S.profile('ak47');
  near(S.inaccuracy(ak, 0), 6.41);
  near(S.inaccuracy(ak, 34, true), 4.81);
  near(S.inaccuracy(ak, 100), 181.47);
  near(S.inaccuracy(ak, 52, false, true), 58.06704918032787);
  near(S.inaccuracy(ak, 34 + 61 / 16), 6.41 + 175.06 / 2);
  near(S.inaccuracy(S.profile('m4a1_silencer', true), 100), 126.9);
  near(S.inaccuracy(S.profile('mp9'), 100), 38.04);
  near(S.inaccuracy(S.profile('glock'), 100), 15.6);
  near(S.inaccuracy(S.profile('awp', true), 0, true), 1.5);
  near(S.radiusAt(181.47 + ak.spread, 1000), 182.07);
});

for (const [key, weapon] of Object.entries(S.WEAPONS)) {
  test('spread curve and projected cone for ' + weapon.name, () => {
    for (const alt of weapon.alt ? [false, true] : [false]) {
      const w = S.profile(key, alt);
      assert.ok(w.maxSpeed > 0 && w.move >= 0 && w.spread >= 0);
      for (const [crouched, walking] of [[false,false], [true,false], [false,true]]) {
        const base = crouched ? w.crouch : w.base;
        let previous = base;
        for (let p = 0; p <= (walking ? 52 : 100); p++) {
          const value = S.inaccuracy(w, p, crouched, walking);
          assert.ok(value >= previous);
          previous = value;
          const x = Math.min(1, Math.max(0, (p - 34) / 61));
          near(value, base + w.move * (walking ? x : Math.sqrt(Math.sqrt(x))));
        }
        for (const distance of key === 'taser' ? [40,80,120] : [254,654,1142]) {
          const sim = S.simulate(w, previous, distance);
          assert.ok(0 <= sim.head && sim.head <= sim.hit && sim.hit <= 1);
          near(sim.radius, distance * (previous + w.spread) / 1000);
          assert.ok(sim.pts.every(([x, y]) => Math.hypot(x, y) <= sim.radius));
        }
      }
    }
  });
}
test('intrinsic spread is independent from movement and repeatable', () => {
  const gun = S.profile('glock', true);
  const a = S.simulate(gun, 0, 1000);
  assert.deepEqual(a, S.simulate(gun, 0, 1000));
  assert.ok(a.head > 0.27 && a.head < 0.33);
  assert.equal(S.simulate({...gun, spread: 0}, 0, 1000).head, 1);
});
