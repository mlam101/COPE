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

test('steady motion caps do not leak into transitional or demo samples', () => {
  const ak = S.profile('ak47');
  assert.deepEqual(S.steady(39, true, true), { cap:34, pct:34 });
  assert.deepEqual(S.steady(99, false, true), { cap:52, pct:52 });
  assert.deepEqual(S.steady(39, false, false), { cap:100, pct:39 });
  near(S.transition(ak,39,0,true).error,S.inaccuracy(ak,39,false,true));
  near(S.transition(ak,39,50,true).pct,36.5);
  assert.ok(S.transition(ak,39,50,true).move > S.transition(ak,39,50,false).move);
  for (const release of [false,true]) {
    const end = S.transition(ak,52,100,release);
    near(end.error,4.81);
    near(end.move,0);
    near(end.pct,34);
  }
});

test('lab uses ground shots from live rounds, signed movement slopes and full precision speed', () => {
  const engine = require('../src/core/shot-engine');
  const raw = { steamid:'42', weapon:'weapon_ak47', accuracy_mode:'0', on_ground:'1',
    speed:'73.10', sample_speed:'73.102', game_inaccuracy:'0.041', game_move_term:'0.002719',
    ducking:'1', stable_stance:'1', game_extra:'0' };
  const rows = [{},{},{ game_extra:'1',game_move_term:'0' }, {game_move_term:'-0.0001'},
    {on_ground:'0'},{game_move_term:''},{}].map((r,i)=>({...raw,...r,tick:String(i)}));
  const fires = [];
  engine.annotate(fires,{rows,index:engine.indexRows(rows)},[{steamid:'42'}]);
  const shots = engine.spreadShots({fires,rounds:[{freezeEndTick:1,endTick:5}]});
  assert.deepEqual(shots.map(s=>s.tick),[1,2,3]);
  assert.deepEqual(shots.map(s=>s.direct),[false,true,false]);
  near(shots[0].move,2.719);
  near(shots[0].total,41);
  near(shots[2].move,-0.1);
  assert.ok(shots[0].stable);
  const sample = S.comparison(S.profile('ak47'),shots,'42','duck',true)[0];
  assert.ok(sample.pct > 34 && sample.expected > 10);
  near(sample.delta,2.719-sample.expected);
  assert.equal(S.comparison(S.profile('ak47'),shots,'42','walk').length,0);
  assert.equal(S.comparison(S.profile('ak47'),shots,'43','duck').length,0);
});

test('comparison matches the firing mode and uses the Shift curve independently of total inaccuracy', () => {
  const w = S.profile('awp',true);
  const shot = { weapon:'awp',mode:1,walking:true,speed:39,move:4,total:200 };
  const shots = [shot,{...shot,mode:0},{...shot,weapon:'aug'}];
  const matches = S.comparison(w,shots);
  assert.equal(matches.length,1);
  near(matches[0].expected,w.move*5/61);
  near(matches[0].delta,4-w.move*5/61);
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
