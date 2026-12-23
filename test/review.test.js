'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/review');
test('unknown speed and unresolved encounters are excluded from their own denominator', () => {
  const a = M.stats([
    { speed: null, outcome: 'lost' },
    { speed: true, outcome: 'unresolved', delay: 50 },
    { speed: false, outcome: 'won', delay: 100 },
  ]);
  assert.equal(a.first, 50);
  assert.equal(a.win, 50);
  assert.equal(a.delay, 75);
  assert.equal(M.stats([]).first, null);
});
function match(delay = 320) {
  const values = (x) => Float32Array.from([x, 0, 0, 0, 2, 100]);
  const m = {
    tr: 64,
    step: 8,
    tracks: { p: values(100), q: values(900) },
    deaths: [
      { tick: 8, victim: 'p', attacker: 'e' },
      { tick: 8 + delay, attacker: 'q', victim: 'e' },
    ],
  };
  const r = {
    n: 1,
    start: 1,
    end: 500,
    winner: 'T',
    roster: ['p', 'q', 'e', 'f'].map((id, i) => ({ id, team: i < 2 ? 2 : 3 })),
  };
  return { r, m };
}
test('trade uses live team, inclusive 5s window and 800 units', () => {
  for (const [delay, expected] of [
    [320, 'q'],
    [321, undefined],
  ]) {
    const { r, m } = match(delay),
      a = M.roundState(m, r);
    assert.deepEqual(a.trades[0].near, ['q']);
    assert.equal(a.trades[0].trader, expected);
    assert.equal(a.result, 2);
    assert.equal(a.advantage.length, 1);
    assert.equal(a.advantage[0].ct, 2);
  }
});
test('simultaneous events do not manufacture a temporary advantage or a trade', () => {
  const { m, r } = match(0);
  delete m.tracks.p;
  const a = M.roundState(m, r);
  assert.equal(a.trades[0].known, false);
  assert.equal(a.trades[0].trader, undefined);
  assert.deepEqual(a.advantage, []);
});
test('threshold crossing requires two adjacent, known speeds', () => {
  const d = {
    firstContactTick: 1,
    startTick: 0,
    endTick: 8,
    shots: [],
    speedTrace: [81, null, 49, 80, 40].map((speed, tick) => ({ speed, tick, limit: 70 })),
  };
  const a = M.events({ fires: [], deaths: [], hurts: [] }, d, 'p');
  assert.deepEqual(
    a.map((e) => e.tick),
    [1, 4],
  );
});
test('ADR ignores overkill and resets health on each new round', () => {
  const damage = M.healthDamage(
    [
      { tick: 1, victim: 'a', dmg: 34, health: 66 },
      { tick: 2, victim: 'a', dmg: 138, health: 0 },
      { tick: 10, victim: 'a', dmg: 119, health: 0 },
    ],
    [
      { n: 1, start: 1, end: 3 },
      { n: 2, start: 10, end: 15 },
    ],
  );
  assert.deepEqual(
    damage.map((e) => e.hpDamage),
    [34, 66, 100],
  );
});

test('material advantage is signed by side and excludes missing equipment', () => {
  const round = (t, ct, result) => ({
    roster: [
      { team: 2, value: t },
      { team: 3, value: ct },
    ],
    result,
  });
  assert.deepEqual(M.economy(round(4000, 6000, 2)), {
    t: 4000,
    ct: 6000,
    share: 40,
    favorite: 3,
    surprise: true,
  });
  assert.equal(M.economy(round(6000, 4000, 2)).surprise, false);
  assert.equal(M.economy(round(5999, 4001, 3)).favorite, null);
  assert.equal(M.economy(round(null, 1000, 3)).share, null);
  assert.equal(M.economy(round(0, 0, 2)).share, null);
});
test('separate throws, missing events and flash follow-up', () => {
  const round = {
    start: 5,
    end: 500,
    roster: [
      { id: 'me', team: 2 },
      { id: 'foe', team: 3 },
    ],
  };
  const m = {
    tr: 64,
    step: 8,
    tracks: {},
    thrown: [10, 90, 120].map((tick) => ({
      tick,
      user_steamid: 'me',
      weapon: tick === 10 ? 'flashbang' : 'hegrenade',
    })),
    effects: [
      { kind: 'flashbang', tick: 35, user_steamid: 'me', estimatedBlind: [{ id: 'foe', duration: 1 }] },
      { kind: 'hegrenade', tick: 105, user_steamid: 'me' },
    ],
    hurts: [{ tick: 105, weapon: 'hegrenade', attacker: 'me', hpDamage: 20 }],
    deaths: [
      { tick: 55, attacker: 'me', victim: 'foe' },
      { tick: 180, attacker: 'me', victim: 'foe' },
    ],
  };
  const rows = M.throwsFor(m, round);
  assert.equal(rows[0].followUps, 1);
  assert.equal(rows[0].estimated, true);
  assert.equal(rows[1].hits[0].hpDamage, 20);
  assert.equal(rows[2].effect, undefined);
});
test('overlapping fires do not double count damage', () => {
  const m = {
    tr: 64,
    step: 8,
    tracks: {},
    effects: [10, 20].map((tick) => ({ kind: 'inferno', tick, user_steamid: 'a' })),
    hurts: [{ tick: 40, weapon: 'inferno', attacker: 'a', hpDamage: 10 }],
  };
  assert(M.throwsFor(m, { start: 0, end: 500, roster: [] }).every((u) => u.ambiguous && !u.hits));
});

test('match cache roundtrip preserves tracks, handles invalid files and evicts old keys', () => {
  const cache = require('../src/main/review-cache');
  const fs = require('node:fs'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cope-cache-test-'));
  const m = {
    tr: 64,
    step: 8,
    effects: [],
    players: [{ steamid: 'x' }],
    rounds: [{ n: 1 }],
    tracks: { x: new Float32Array([0.25, 8, 2, 80, 2, 100]) },
  };
  const key = 'a'.repeat(64);
  try {
    cache.save(dir, key, m);
    assert.deepEqual(cache.read(dir, key), m);
    fs.writeFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'invalid');
    assert.equal(cache.read(dir, key), undefined);
    for (let i = 0; i < 9; i++) cache.save(dir, String(i).repeat(64), m);
    assert.equal(fs.readdirSync(dir).length, 8);
    const paths = [[10, 'x', 21, 'CFlashbangProjectile', 10, 20, 30]];
    cache.save(dir, key, paths, true);
    assert.deepEqual(cache.read(dir, key, true), paths);
    assert.deepEqual(cache.read(dir, '8'.repeat(64)), m);
    cache.save(dir, key, [[0]], true);
    assert.equal(cache.read(dir, key, true), undefined);
  } finally {
    cache.clear(dir);
    fs.rmdirSync(dir);
  }
});

test('smoke distinguishes shots in line, damage beyond the cloud and nearby explosions', () => {
  const tracks = { b: new Float32Array(400) };
  tracks.b.set([560, 0, 0, 0, 3, 100], 19 * 6);
  const f = { id: 'a', tick: 20, x: 0, y: 0, z: 64, pitch: 0, yaw: 0 };
  const m = {
    tracks,
    step: 1,
    tr: 64,
    effects: [
      { kind: 'smokegrenade', tick: 10, end: 32, user_steamid: 'a', x: 340, y: 0, z: 0 },
      { kind: 'hegrenade', tick: 21, user_steamid: 'b', x: 360, y: 0, z: 0 },
      { kind: 'hegrenade', tick: 22, user_steamid: 'b', x: 800, y: 0, z: 0 },
    ],
    smokeShots: [f, { ...f, tick: 21 }, { ...f, tick: 22, yaw: 180 }, { ...f, tick: 33 }],
    hurts: [{ attacker: 'a', victim: 'b', tick: 20, weapon: 'ak47' }],
  };
  const r = { start: 0, end: 40, roster: [] };
  const u = M.throwsFor(m, r)[0];
  assert.deepEqual(
    u.smoke.shots.map((s) => s.hit),
    [true, false],
  );
  assert.equal(u.smoke.nearbyHE.length, 1);
  tracks.b[19 * 6] = 120;
  assert.equal(M.throwsFor(m, r)[0].smoke.shots[0].hit, false);
  delete m.smokeShots;
  assert.equal(M.throwsFor(m, r)[0].smoke.shots, null);
});
test('both fire grenades retain their original weapon when matched with fire events', () => {
  const m = {
    tr: 64,
    step: 8,
    hurts: [],
    thrown: ['molotov', 'incgrenade'].map((weapon, i) => ({ weapon, tick: i + 1, user_steamid: String(i) })),
    effects: ['0', '1'].map((id) => ({ user_steamid: id, kind: 'inferno', tick: 4 })),
  };
  assert.deepEqual(
    M.throwsFor(m, { start: 0, end: 40, roster: [] }).map((u) => u.weapon),
    ['molotov', 'incgrenade'],
  );
});
