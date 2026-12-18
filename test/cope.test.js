'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMatch } = require('./fixtures/match-generator');
const { analyzePlayer } = require('../src/core/analyze');
const Stats = require('../src/core/stats');

const players = [{ steamid: 'me', name: 'Me', team: 2 }, { steamid: 'a', name: 'Alpha', team: 3 }];
const match = (duel) => buildMatch({ players, me: 'me', rounds: 1, duels: [{ round: 0, enemy: 'a', at: 10, dist: 900, weapon: 'ak47', enemyWeapon: 'ak47', ...duel }] });

test('tagging slowdown: running player becomes accurate only because he was hit', () => {
  const { raw, tickSource } = match({ move: 'moving', shots: [{ dt: 0.15, hit: true }], enemyShots: [{ dt: 0.05, hit: true }] });
  const [d] = analyzePlayer(raw, 'me', tickSource).duels;
  const s = d.shots[0];
  assert.equal(s.accurate, true);
  assert.equal(s.taggedSlowdown, true);
  assert.equal(d.taggedShots, 1);
  assert.equal(d.counterStrafe, 'braked-hit');
});

test('braking with released or missing inputs does not count as a confirmed counter-strafe', () => {
  const { raw, tickSource } = match({ move: 'counter', shots: [{ dt: 0, hit: true }], enemyShots: [] });
  for (const [buttons, label] of [[0, 'braked'], [null, 'braked-no-input']]) {
    const result = analyzePlayer(raw, 'me', (ticks, ids) => {
      const frames = tickSource(ticks, ids);
      for (const frame of frames.values()) if (frame.has('me')) frame.get('me').buttons = buttons;
      return frames;
    });
    assert.equal(result.duels[0].counterStrafe, label);
    assert.equal(result.summary.counterStrafeRate, buttons == null ? null : 0);
  }
});

test('accurate-for-ms and over-limit per shot', () => {
  const { raw, tickSource } = match({ move: 'counter', shots: [{ dt: 0, hit: false }], enemyShots: [] });
  const [d] = analyzePlayer(raw, 'me', tickSource).duels;
  const s = d.shots[0];
  assert.equal(s.accurate, true);
  assert.ok(s.accurateForMs > 0 && s.accurateForMs < 150, `accurateFor ${s.accurateForMs}`);
  assert.ok(s.overLimit < 0);
  assert.equal(d.stillBeforeShotMs, s.accurateForMs);
  assert.ok(d.avgSpeed2s > 150, 'was running before the shot');
});

test('AD-AD detection and running shots that hit are lucky', () => {
  const { raw, tickSource } = match({ move: 'moving', adad: true, shots: [{ dt: 0, hit: true }, { dt: 0.1, hit: false }], enemyShots: [] });
  const [d] = analyzePlayer(raw, 'me', tickSource).duels;
  assert.ok(d.adadReversals >= 2, `reversals ${d.adadReversals}`);
  assert.equal(d.adad, true);
  assert.equal(d.luckyShots, 1);
  assert.ok(d.apm > 0);
});

test('counters merge across demos and the COPE weapon filter excludes SMGs', () => {
  const a = match({ move: 'moving', shots: [{ dt: 0, hit: true }], enemyShots: [] });
  const b = buildMatch({ players, me: 'me', rounds: 1, duels: [{ round: 0, enemy: 'a', at: 10, dist: 900, weapon: 'mp9', enemyWeapon: 'ak47', move: 'still', shots: [{ dt: 0, hit: false }], enemyShots: [] }] });
  const ra = analyzePlayer(a.raw, 'me', a.tickSource), rb = analyzePlayer(b.raw, 'me', b.tickSource);
  const all = Stats.rates(Stats.mergeCounters(ra.summary.counters.all, rb.summary.counters.all));
  assert.equal(all.duels, 2);
  assert.equal(all.shotsFired, 2);
  assert.equal(all.inaccuratePct, 0.5);
  assert.equal(all.inaccurateHitPct, 1);
  const cope = Stats.rates(Stats.mergeCounters(ra.summary.counters.cope, rb.summary.counters.cope));
  assert.equal(cope.duels, 0, 'no kill happened, so COPE rules count nothing');
  const csv = Stats.toCsv([{ player: 'Me', ...all }], ['player']);
  assert.match(csv.split('\n')[0], /^player,Duels,Won/);
});

test('analyzeAllPlayers + aggregate by group', () => {
  const { generateMatch } = require('./fixtures/match-generator');
  const B = require('../src/core/batch');
  const m = generateMatch();
  let calls = 0;
  const counting = (t, s) => { calls++; return m.tickSource(t, s); };
  const analyses = B.analyzeAllPlayers(m.raw, counting);
  assert.ok(analyses.length >= 2);
  const agg = B.aggregate([{ file: 'a.dem', group: 'lvl10', analyses }, { file: 'b.dem', group: 'lvl10', analyses }, { file: 'c.dem', group: 'pro', analyses }]);
  const g10 = agg.groups.find((g) => g.group === 'lvl10'), gp = agg.groups.find((g) => g.group === 'pro');
  assert.equal(g10.demos, 2);
  assert.equal(g10.all.shotsFired, gp.all.shotsFired * 2);
  assert.ok(Math.abs(g10.all.inaccuratePct - gp.all.inaccuratePct) < 1e-9);
  const you = agg.players.find((p) => p.name === 'You' && p.group === 'lvl10');
  assert.equal(you.demos, 2);
});

test('COPE rules: only bullets in the 2 s before a kill', () => {
  const { raw, tickSource } = match({ move: 'still', shots: [{ dt: 0, hit: false }, { dt: 1.5, hit: false }, { dt: 2.2, hit: true, hs: true }], enemyShots: [] });
  const a = analyzePlayer(raw, 'me', tickSource);
  assert.equal(a.duels.length, 1);
  assert.equal(a.summary.cope.all.shotsFired, 3);
  const c = a.summary.cope.cope;
  assert.equal(c.duels, 1);
  assert.equal(c.shotsFired, 2);
});

test('spread model reproduces the reference numbers (AK-47 at shift-walk speed)', () => {
  const S = require('../src/renderer/shared/spread');
  const ak = S.WEAPONS.ak47;
  assert.equal(S.inaccuracy(ak, 30, false), ak.base, 'no penalty below 34%');
  const mrad = S.inaccuracy(ak, 52, false);
  const radii = S.RANGES.map((r) => S.radiusAt(mrad, r.units));
  assert.ok(Math.abs(radii[0] - 33) < 3 && Math.abs(radii[1] - 85) < 6 && Math.abs(radii[2] - 149) < 10, radii.join(','));
  const close = S.simulate(radii[0]);
  assert.ok(Math.abs(close.head - 0.16) < 0.04, `head ${close.head}`);
  assert.ok(S.penaltyFraction(35) > 0.2, 'penalty is front-loaded');
});

test('speed distribution of first bullets and every bullet, in 5% steps', () => {
  const a = match({ move: 'moving', shots: [{ dt: 0, hit: true }, { dt: 0.1, hit: false }], enemyShots: [] });
  const b = match({ move: 'still', shots: [{ dt: 0, hit: false }], enemyShots: [] });
  const ra = analyzePlayer(a.raw, 'me', a.tickSource), rb = analyzePlayer(b.raw, 'me', b.tickSource);
  const c = Stats.mergeCounters(ra.summary.counters.all, rb.summary.counters.all);
  assert.equal(c.firstSpeedDist.length, Stats.DIST_BUCKETS);
  assert.equal(c.firstSpeedDist.reduce((x, y) => x + y, 0), 2, 'one first bullet per duel');
  assert.equal(c.shotSpeedDist.reduce((x, y) => x + y, 0), 3, 'every bullet');
  const r = Stats.rates(c);
  assert.ok(Math.abs(r.firstSpeedDist.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.ok(Math.abs(r.shotSpeedDist.reduce((x, y) => x + y, 0) - 1) < 1e-9);
  const still = Stats.rates(rb.summary.counters.all);
  assert.ok(still.firstSpeedDist.slice(0, 2).reduce((x, y) => x + y, 0) === 1, 'standing shot lands in the 0-10% buckets');
  // counters saved before this field existed still merge
  const old = { ...ra.summary.counters.all }; delete old.firstSpeedDist; delete old.shotSpeedDist;
  assert.equal(Stats.mergeCounters(old, rb.summary.counters.all).firstSpeedDist.reduce((x, y) => x + y, 0), 1);
});

test('pro reference speed distributions line up with the COPE buckets', () => {
  const Ref = require('../src/renderer/shared/pro-speed-reference');
  assert.ok(Ref.sets.some((s) => s.id === 'donk') && Ref.sets.some((s) => s.id === 'cs2-pro'));
  for (const s of Ref.sets) {
    for (const k of ['first', 'every']) {
      assert.equal(s[k].length, Stats.DIST_BUCKETS, `${s.id} ${k} has one value per bucket`);
      assert.ok(Math.abs(s[k].reduce((a, b) => a + b, 0) - 1) < 0.01, `${s.id} ${k} shares add up to 1`);
    }
  }
});

test('hurtMarks: every enemy bullet that hit the player, for the overlay tagging marker', () => {
  const { raw, tickSource } = match({ move: 'moving', shots: [{ dt: 0.15, hit: true }], enemyShots: [{ dt: 0.05, hit: true }] });
  const a = analyzePlayer(raw, 'me', tickSource);
  assert.equal(a.hurtMarks.length, 1);
  const [h] = a.hurtMarks;
  assert.equal(h.attacker, raw.players.find((p) => p.steamid === 'a').name);
  assert.ok(h.dmg > 0);
  assert.ok(a.duels[0].shots[0].taggedSlowdown, 'the same hit is the one that slowed the player');
});

test('hits named by the slot base gun (M4A1-S hit says "m4a1") still count as hits', () => {
  const W = require('../src/core/weapons');
  assert.equal(W.weaponFamily('weapon_m4a1_silencer'), W.weaponFamily('m4a1'));
  assert.equal(W.weaponFamily('weapon_usp_silencer'), W.weaponFamily('hkp2000'));
  assert.equal(W.weaponFamily('weapon_cz75a'), W.weaponFamily('p250'));
  assert.equal(W.weaponFamily('weapon_revolver'), W.weaponFamily('deagle'));
  assert.notEqual(W.weaponFamily('m4a1'), W.weaponFamily('ak47'));
  const { raw, tickSource } = match({ weapon: 'm4a1_silencer', move: 'stopped', shots: [{ dt: 0.1, hit: true }] });
  for (const h of raw.hurts) if (h.attacker === 'me') h.weapon = 'm4a1'; // what CS2 actually writes
  const a = analyzePlayer(raw, 'me', tickSource);
  assert.ok(a.fireMarks.some((f) => f.hit), 'the M4A1-S shot is marked as a hit');
  assert.ok(a.duels[0].shots[0].hit);
});

test('unknown movement is distinct from a measured stop, including group statistics', () => {
  const { velocityBetween, timelineRow } = require('../src/core/demo-loader');
  const pos = { X: 0, Y: 2, Z: 4 };
  assert.deepEqual(velocityBetween(pos, pos, 64), [0, 0, 0]);
  for (const previous of [undefined, { ...pos, Y: null }, { ...pos, X: 1000 }]) {
    const [vx, vy] = velocityBetween(previous, pos, 64);
    assert.equal(timelineRow(1, { vx, vy })[1], null);
  }

  const { raw, tickSource } = match({ move: 'still', shots: [{ dt: 0, hit: true }, { dt: 0.15, hit: true }] });
  const firstTick = raw.fires[0].tick;
  const analysis = analyzePlayer(raw, 'me', (ticks, players) => {
    const frames = tickSource(ticks, players);
    for (const [tick, frame] of frames) {
      const me = frame.get('me');
      if (me) frame.set('me', { ...me, vx: tick === firstTick ? null : 0, vy: 0 });
    }
    return frames;
  });
  const duel = analysis.duels[0];
  const [unknown, stopped] = duel.shots;
  assert.equal(unknown.speed, null);
  assert.equal(unknown.accurate, null);
  assert.equal(unknown.speedRatio, null);
  assert.equal(unknown.hit, true);
  assert.equal(unknown.damage, 34);
  assert.equal(duel.firstShotStopped, null);
  assert.equal(duel.counterStrafe, null);
  assert.equal(stopped.speed, 0);
  assert.equal(stopped.accurate, true);
  const c = analysis.summary.counters.all;
  assert.equal(c.shotsFired, 2);
  assert.equal(c.shotsHit, 2);
  assert.equal(c.firstShots, 0);
  assert.equal(c.speedHist[0], 1);
  assert.equal(analysis.summary.cope.all.unknownSpeedShots, 1);
  assert.equal(analysis.summary.accurateShotPct, 1);
  assert.equal(analysis.summary.byWeapon[0].accurateShotPct, 1);
  assert.equal(analysis.summary.speedBuckets[0].shots, 1);
  assert.equal(analysis.fireMarks[0].speed, null);
});
