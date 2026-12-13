'use strict';
/**
 * Deterministic generated match for the tests and scripts/preview.js (screenshots).
 * It is NOT real data and is not part of the app.
 */
const W = require('../../src/core/weapons');

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * spec.duels: [{ round, enemy, at (sec into round), dist, weapon, enemyWeapon,
 *   move: 'counter'|'moving'|'still', shots: [{dt, hit, hs, aimErr}], enemyShots: [{dt, hit}],
 *   result: 'won'|'lost'|'none' }]
 */
function buildMatch(spec) {
  const tr = 64;
  const players = spec.players;
  const me = spec.me;
  const rounds = [];
  for (let i = 0; i < spec.rounds; i++) {
    const startTick = 1000 + i * 150 * tr;
    rounds.push({ index: i, startTick, freezeEndTick: startTick + 15 * tr, timelimit: 115, endTick: null, winner: null, plantTick: null, nextStartTick: startTick + 150 * tr });
  }
  const fires = [], hurts = [], deaths = [];
  const motions = new Map(); // steamid -> [{from,to,fn(tick)->state}]
  const teamOf = (s) => players.find((p) => p.steamid === s).team;
  const addMotion = (s, seg) => { if (!motions.has(s)) motions.set(s, []); motions.get(s).push(seg); };

  for (const d of spec.duels) {
    const r = rounds[d.round];
    const t0 = r.freezeEndTick + Math.round(d.at * tr);
    const myPos = { x: 0, y: 0, z: 0 }, enPos = { x: d.dist, y: 0, z: 0 };
    const yawToEnemy = 0, yawToMe = 180;
    const wk = d.weapon, lim = W.accurateSpeed(wk, false);
    let myHealth = 100, enHealth = 100;
    let deadAt = null, enDeadAt = null;

    const evts = [];
    for (const s of d.shots) evts.push({ who: 'me', tick: t0 + Math.round(s.dt * tr), ...s });
    for (const s of d.enemyShots || []) evts.push({ who: 'en', tick: t0 + Math.round(s.dt * tr), ...s });
    evts.sort((a, b) => a.tick - b.tick);
    for (const e of evts) {
      if (deadAt != null || enDeadAt != null) break;
      if (e.who === 'me') {
        fires.push({ tick: e.tick, steamid: me, team: teamOf(me), weapon: 'weapon_' + wk });
        if (e.hit) {
          const dmg = e.hs ? 110 : 34;
          enHealth = Math.max(0, enHealth - dmg);
          hurts.push({ tick: e.tick, attacker: me, attackerTeam: teamOf(me), victim: d.enemy, victimTeam: teamOf(d.enemy), weapon: wk, dmg: Math.min(dmg, enHealth + dmg), hitgroup: e.hs ? 'head' : 'chest', health: enHealth });
          if (!enHealth) { enDeadAt = e.tick; deaths.push({ tick: e.tick, attacker: me, attackerTeam: teamOf(me), victim: d.enemy, victimTeam: teamOf(d.enemy), weapon: wk, headshot: !!e.hs }); }
        }
      } else {
        fires.push({ tick: e.tick, steamid: d.enemy, team: teamOf(d.enemy), weapon: 'weapon_' + d.enemyWeapon });
        if (e.hit) {
          const dmg = e.hs ? 110 : 30;
          myHealth = Math.max(0, myHealth - dmg);
          hurts.push({ tick: e.tick, attacker: d.enemy, attackerTeam: teamOf(d.enemy), victim: me, victimTeam: teamOf(me), weapon: d.enemyWeapon, dmg, hitgroup: e.hs ? 'head' : 'chest', health: myHealth });
          if (!myHealth) { deadAt = e.tick; deaths.push({ tick: e.tick, attacker: d.enemy, attackerTeam: teamOf(d.enemy), victim: me, victimTeam: teamOf(me), weapon: d.enemyWeapon, headshot: !!e.hs }); }
        }
      }
    }
    const firstShot = t0 + Math.round((d.shots[0] ? d.shots[0].dt : 0) * tr);
    const aimErrs = new Map(d.shots.map((s) => [t0 + Math.round(s.dt * tr), s.aimErr || 0.6]));
    const from = t0 - 3 * tr, to = t0 + 6 * tr;
    const myTagTicks = hurts.filter((h) => h.victim === me && h.tick >= t0 - tr && h.tick <= t0 + 6 * tr).map((h) => h.tick);
    const shotTicks = new Set(d.shots.map((s) => t0 + Math.round(s.dt * tr)));
    addMotion(me, { from, to, fn: (t) => {
      let v;
      if (d.move === 'moving') v = W.maxSpeedFor(wk) * 0.92;
      else if (d.move === 'still') v = 2;
      else { // counter-strafe: full speed until ~90ms before first shot, then decelerate hard
        const stop = firstShot - 6;
        v = t < stop ? W.maxSpeedFor(wk) * 0.95 : Math.max(0, lim * 0.6 - (t - stop) * 4);
        if (t > firstShot + 20) v = 40 + 60 * Math.abs(Math.sin(t / 9)); // re-peek / jiggle
      }
      // CS2 tagging: getting hit slows you down for a moment
      if (myTagTicks.some((h) => t >= h && t < h + 16)) v = Math.min(v, 25);
      // AD-AD spam: lateral direction flips every ~0.2 s
      const dir = d.adad ? (Math.sin((t - from) / 12) >= 0 ? 1 : -1) : 1;
      v *= dir;
      const braking = d.move === 'counter' && t === firstShot - 6;
      const buttons = (braking ? (dir > 0 ? 1024 : 512) : v > 30 ? 512 : v < -30 ? 1024 : 0) | (shotTicks.has(t) ? 1 : 0) | (d.move === 'still' ? 65536 : 0);
      const err = aimErrs.get(t) ?? 3;
      return { x: myPos.x, y: myPos.y + (t - from) * 0.5, z: 0, vx: 0, vy: v, vz: 0, yaw: yawToEnemy + err * 0.5, pitch: err * 0.3 - 3,
        team: teamOf(me), alive: deadAt == null || t < deadAt, health: deadAt != null && t >= deadAt ? 0 : 100, duck: 0, scoped: false, airborne: false, weapon: wk, shotsFired: 0, flash: 0, walking: d.move === 'still', buttons };
    } });
    addMotion(d.enemy, { from, to, fn: (t) => ({ x: enPos.x, y: enPos.y, z: 0, vx: 30, vy: 0, vz: 0, yaw: yawToMe, pitch: -3,
      team: teamOf(d.enemy), alive: enDeadAt == null || t < enDeadAt, health: enDeadAt != null && t >= enDeadAt ? 0 : 100, duck: 0, scoped: false, airborne: false, weapon: d.enemyWeapon, shotsFired: 0, flash: 0 }) });
  }
  // round ends 20 s after the last duel of each round (or 60 s in)
  for (const r of rounds) r.endTick = r.freezeEndTick + 60 * tr;

  const raw = { meta: { file: 'generated-match.dem', map: spec.map || 'de_mirage', tickrate: tr, lastTick: rounds[rounds.length - 1].nextStartTick, hasButtons: true },
    players: players.map((p) => ({ steamid: p.steamid, name: p.name, team: p.team })), rounds, fires, hurts, deaths };

  function tickSource(ticks, steamids) {
    const out = new Map();
    const ids = steamids || players.map((p) => p.steamid);
    for (const t of ticks) {
      const m = new Map();
      for (const s of ids) {
        const seg = (motions.get(s) || []).find((g) => t >= g.from && t <= g.to);
        if (seg) m.set(s, seg.fn(t));
        else m.set(s, { x: 5000 + players.findIndex((p) => p.steamid === s) * 500, y: 5000, z: 0, vx: 0, vy: 0, vz: 0, yaw: 90, pitch: 0, team: teamOf(s), alive: true, health: 100, duck: 0, scoped: false, airborne: false, weapon: 'ak47', shotsFired: 0, flash: 0 });
      }
      out.set(t, m);
    }
    return out;
  }
  return { raw, tickSource };
}

/** A believable 24-round match for tests and screenshots. */
/** skill (0..1, optional) shifts how often duels are taken while moving, for the batch demo groups. */
function generateMatch(seed = 7, skill = null) {
  const r = rng(seed);
  const pCounter = skill == null ? 0.55 : 0.3 + 0.5 * skill;
  const pMoving = skill == null ? 0.6 : 0.8 - 0.5 * skill;
  const pAdad = skill == null ? 0.4 : 0.15 + 0.5 * skill;
  const players = [
    { steamid: '76561198000000001', name: 'You', team: 2 },
    { steamid: '76561198000000002', name: 'mate_one', team: 2 },
    { steamid: '76561198000000011', name: 'Kestrel', team: 3 },
    { steamid: '76561198000000012', name: 'b0ltz', team: 3 },
    { steamid: '76561198000000013', name: 'Viper', team: 3 },
    { steamid: '76561198000000014', name: 'northstar', team: 3 },
  ];
  const enemies = players.filter((p) => p.team === 3).map((p) => p.steamid);
  const duels = [];
  for (let round = 0; round < 24; round++) {
    const n = 1 + Math.floor(r() * 2.4);
    let at = 8 + r() * 20;
    for (let k = 0; k < n; k++) {
      const move = r() < pCounter ? 'counter' : r() < pMoving ? 'moving' : 'still';
      const pistol = round === 0 || round === 12;
      const weapon = pistol ? 'usp_silencer' : r() < 0.15 ? 'awp' : 'm4a1_silencer';
      const hitP = move === 'moving' ? 0.18 : 0.42;
      const shots = [];
      const nShots = weapon === 'awp' ? 1 : 2 + Math.floor(r() * 7);
      for (let i = 0; i < nShots; i++) shots.push({ dt: i * (weapon === 'awp' ? 1 : 0.11) + (r() < 0.3 ? 0.04 : 0), hit: r() < hitP, hs: r() < 0.22, aimErr: 0.5 + r() * 6 });
      if (weapon === 'awp') shots[0].hit = r() < 0.6, shots[0].hs = false;
      const enemyShots = [];
      const nEn = 1 + Math.floor(r() * 6);
      const enDelay = (r() - 0.35) * 0.5;
      for (let i = 0; i < nEn; i++) enemyShots.push({ dt: enDelay + i * 0.1, hit: r() < 0.3, hs: r() < 0.15 });
      if (round % 5 === 3 && k === 0) shots.forEach((s) => (s.hit = false)); // a few full whiffs
      duels.push({ round, enemy: enemies[Math.floor(r() * enemies.length)], at, dist: 600 + r() * 1800, weapon, enemyWeapon: r() < 0.5 ? 'ak47' : 'galilar', move, shots, enemyShots, adad: r() < pAdad });
      at += 6 + r() * 15;
    }
  }
  return buildMatch({ players, me: players[0].steamid, rounds: 24, duels, map: 'de_mirage' });
}

module.exports = { buildMatch, generateMatch };
