'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMatch, generateMatch } = require('./fixtures/match-generator');
const { analyzePlayer, matchShotsToHits, aimError, DEFAULTS } = require('../src/core/analyze');

const players = [
  { steamid: 'me', name: 'Me', team: 2 },
  { steamid: 'a', name: 'Alpha', team: 3 },
  { steamid: 'b', name: 'Bravo', team: 3 },
];

function twoDuels() {
  return buildMatch({ players, me: 'me', rounds: 2, duels: [
    { round: 0, enemy: 'a', at: 10, dist: 1000, weapon: 'ak47', enemyWeapon: 'm4a1', move: 'counter',
      shots: [{ dt: 0, hit: true }, { dt: 0.12, hit: false }, { dt: 0.24, hit: true, hs: true }],
      enemyShots: [{ dt: 0.1, hit: false }] },
    { round: 1, enemy: 'b', at: 20, dist: 800, weapon: 'ak47', enemyWeapon: 'ak47', move: 'moving',
      shots: [{ dt: 0, hit: false }, { dt: 0.1, hit: false }, { dt: 0.2, hit: false }],
      enemyShots: [{ dt: 0.05, hit: true, hs: true }] },
  ] });
}

test('finds both duels with correct outcomes', () => {
  const { raw, tickSource } = twoDuels();
  const res = analyzePlayer(raw, 'me', tickSource);
  assert.equal(res.duels.length, 2);
  const [d1, d2] = res.duels;
  assert.equal(d1.enemyName, 'Alpha');
  assert.equal(d1.outcome, 'won');
  assert.equal(d1.round, 1);
  assert.equal(d1.shotsFired, 3);
  assert.equal(d1.hits, 2);
  assert.equal(d1.headshots, 1);
  assert.equal(d1.killHeadshot, true);
  assert.equal(d1.shotFirst, true);
  assert.equal(d2.outcome, 'lost');
  assert.equal(d2.enemyName, 'Bravo');
  // enemy killed us on the first enemy bullet, after our first shot only
  assert.equal(d2.shotsFired, 1);
  assert.equal(d2.hits, 0);
});

test('movement classification: counter-strafe vs moving', () => {
  const { raw, tickSource } = twoDuels();
  const [d1, d2] = analyzePlayer(raw, 'me', tickSource).duels;
  assert.equal(d1.counterStrafe, 'counter-strafed');
  assert.equal(d1.firstShotAccurate, true);
  assert.ok(d1.firstShotSpeed <= 215 * 0.34);
  assert.ok(d1.stopTimeMs > 0 && d1.stopTimeMs < 200, `stop time ${d1.stopTimeMs}`);
  assert.equal(d2.counterStrafe, 'moving');
  assert.equal(d2.firstShotAccurate, false);
  assert.ok(d2.firstShotSpeed > 150);
});

test('speed trace covers the duel and carries the accurate-speed limit', () => {
  const { raw, tickSource } = twoDuels();
  const [d1] = analyzePlayer(raw, 'me', tickSource).duels;
  assert.ok(d1.speedTrace.length > 64);
  assert.equal(d1.speedTrace[0].tick, d1.startTick);
  assert.ok(Math.abs(d1.speedTrace[0].limit - 215 * 0.34) < 0.2);
});

test('summary aggregates', () => {
  const { raw, tickSource } = twoDuels();
  const { summary: s } = analyzePlayer(raw, 'me', tickSource);
  assert.equal(s.duels, 2);
  assert.equal(s.won, 1);
  assert.equal(s.lost, 1);
  assert.equal(s.winRate, 0.5);
  assert.equal(s.shots, 4);
  assert.equal(s.hits, 2);
  assert.equal(s.accuracy, 0.5);
  assert.equal(s.firstShotAccuracy, 0.5);
  assert.equal(s.accuracyWhenMoving, 0);
});

test('shot/hit matching tolerates same-tick damage and ignores grenades', () => {
  const fires = [
    { tick: 100, steamid: 'me', weapon: 'weapon_ak47' },
    { tick: 108, steamid: 'me', weapon: 'weapon_ak47' },
    { tick: 110, steamid: 'me', weapon: 'weapon_hegrenade' },
  ];
  const hurts = [
    { tick: 100, attacker: 'me', victim: 'a', weapon: 'ak47', dmg: 27 },
    { tick: 111, attacker: 'me', victim: 'a', weapon: 'ak47', dmg: 27 },
    { tick: 140, attacker: 'me', victim: 'a', weapon: 'hegrenade', dmg: 40 },
  ];
  const shots = matchShotsToHits(fires, hurts, 'me', DEFAULTS);
  assert.equal(shots.length, 2);
  assert.equal(shots[0].hits.length, 1);
  assert.equal(shots[1].hits.length, 1);
});

test('aimError is ~0 when looking straight at chest height', () => {
  const shooter = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, duck: 0 };
  const target = { x: 1000, y: 0, z: 14, duck: 0 }; // chest at z+50 = 64 = eye height
  assert.ok(aimError(shooter, target).deg < 0.01);
  const off = aimError({ ...shooter, yaw: 10 }, target).deg;
  assert.ok(Math.abs(off - 10) < 0.01);
});

test('generated match produces a realistic number of duels', () => {
  const { raw, tickSource } = generateMatch();
  const res = analyzePlayer(raw, raw.players[0].steamid, tickSource);
  assert.ok(res.duels.length >= 24, `got ${res.duels.length}`);
  assert.ok(res.summary.accuracy > 0 && res.summary.accuracy < 1);
});

test('fights before the first real round (warmup, "round 0") are not duels', () => {
  const { raw, tickSource } = generateMatch();
  const sid = raw.players[0].steamid;
  const all = analyzePlayer(raw, sid, tickSource);
  const inFirst = all.duels.filter((d) => d.round === 1).length;
  assert.ok(inFirst > 0);
  const noFirst = { ...raw, rounds: raw.rounds.slice(1) }; // round 1's fights now fall before any round
  const res = analyzePlayer(noFirst, sid, tickSource);
  assert.equal(res.duels.length, all.duels.length - inFirst);
  assert.ok(res.duels.every((d) => d.round >= 1));
});
