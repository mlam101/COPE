'use strict';
/**
 * Duel analysis. Pure functions over normalized demo data (see demo-loader.js).
 *
 * raw = {
 *   meta:    { map, tickrate, ... },
 *   players: [{ steamid, name }],
 *   rounds:  [{ index, startTick, freezeEndTick, endTick, timelimit, plantTick, winner }],
 *   fires:   [{ tick, steamid, team, weapon }],
 *   hurts:   [{ tick, attacker, attackerTeam, victim, victimTeam, weapon, dmg, hitgroup, health }],
 *   deaths:  [{ tick, attacker, attackerTeam, victim, victimTeam, weapon, headshot, assister,
 *               penetrated, thrusmoke, attackerblind, noscope }],
 * }
 * tickSource(ticks, steamids|null) -> Map<tick, Map<steamid, state>>
 *   state = { x, y, z, vx, vy, vz, yaw, pitch, team, alive, health, duck, scoped,
 *             airborne, weapon, shotsFired, flash }
 */
const W = require('./weapons');
const Stats = require('./stats');
const Coach = require('./coach');

const DEFAULTS = {
  aimConeDeg: 12,          // a shot counts as "at" an enemy when crosshair is within this cone
  maxAimDistance: 4000,
  duelGapSec: 2.5,         // contacts further apart than this start a new duel
  hitWindowTicks: 4,       // player_hurt within N ticks after weapon_fire = that shot hit
  prePadSec: 5.0,          // speed trace padding before first contact (how far back each duel's data goes)
  postPadSec: 0.5,
  counterStrafeLookbackSec: 0.35,
  tradeWindowSec: 3.0,
  preShotWindowSec: 2.0,   // DuelLens "avg speed 2s": window before the first shot
  stoppedRatio: 0.1,       // "stopped" = speed <= 10% of the weapon's max speed
  tagWindowSec: 0.25,      // got hit this recently and slowed below the limit => tagging slowdown
  adadMinSpeed: 40,        // lateral speed (u/s) that counts as moving left / right
};

const HITGROUPS = { 0: 'generic', 1: 'head', 2: 'chest', 3: 'stomach', 4: 'left arm', 5: 'right arm', 6: 'left leg', 7: 'right leg', 8: 'neck', 10: 'gear' };

function hitgroupName(hg) {
  if (typeof hg === 'string') return hg.toLowerCase();
  return HITGROUPS[hg] || 'generic';
}
const isHead = (hg) => hitgroupName(hg) === 'head';

const speed2d = (s) => (s && Number.isFinite(s.vx) && Number.isFinite(s.vy) ? Math.hypot(s.vx, s.vy) : null);

// Only classify a key press when it opposes measured motion in the player's
// view coordinates. A short gap in button data must not manufacture an edge.
function firstShotMovement(shot, trace, traceAt, getState, incoming, look, tr) {
  if (!shot || shot.speed == null) return null;
  if (!shot.accurate) return 'moving';
  const window = trace.filter(p => p.tick >= shot.tick - look && p.tick <= shot.tick);
  const lastPeak = window.findLast(p => p.speed > shot.limit * 1.5);
  if (!lastPeak) return window.length === look + 1 && window.every(p => p.speed != null) ? 'stationary' : null;
  const lastFast = window.findLast(p => p.speed > shot.limit);
  const cross = lastFast.tick + 1;
  const segment = window.filter(p => p.tick >= lastPeak.tick);
  if (segment.length !== shot.tick - lastPeak.tick + 1 || segment.some(p => p.speed == null)) return null;
  shot.stopTimeMs = Math.round((shot.tick - lastFast.tick) * 1000 / tr);
  const tagged = incoming.some(h => h.tick >= lastPeak.tick && h.tick <= cross &&
    traceAt.get(h.tick - 1)?.speed > shot.limit && W.isGun(h.weapon));
  // Include the start of a deceleration that takes several ticks above the peak threshold.
  let start = lastPeak.tick;
  while (start > shot.tick - look && traceAt.get(start - 1)?.speed >= traceAt.get(start).speed) start--;
  let completeInputs = true, opposite = false;
  for (let t = start; t <= cross; t++) {
    const prev = getState(t - 1), cur = getState(t);
    if (prev?.buttons == null || cur?.buttons == null || !Number.isFinite(cur.yaw) ||
        !Number.isFinite(prev.vx) || !Number.isFinite(prev.vy)) { completeInputs = false; continue; }
    const speeds = [traceAt.get(t)?.speed, t < cross ? traceAt.get(t + 1)?.speed : null].filter(Number.isFinite);
    if (prev.airborne || cur.airborne || !speeds.some(v => v < traceAt.get(t - 1)?.speed)) continue;
    const mask = Number(cur.buttons), pressed = mask & ~Number(prev.buttons);
    const yaw = cur.yaw * Math.PI / 180;
    const lateral = -prev.vx * Math.sin(yaw) + prev.vy * Math.cos(yaw);
    const forward = prev.vx * Math.cos(yaw) + prev.vy * Math.sin(yaw);
    const against = (component, positive, negative) => Math.abs(component) > shot.limit / 2 &&
      (component > 0 ? (pressed & negative) && !(mask & positive) : (pressed & positive) && !(mask & negative));
    if (against(lateral, 512, 1024) || against(forward, 8, 16)) opposite = true;
  }
  shot.movementInputsMissing = !completeInputs;
  if (opposite && tagged) return 'braked-mixed';
  if (opposite) return 'counter-strafed';
  if (tagged) return 'braked-hit';
  return completeInputs ? 'braked' : 'braked-no-input';
}

function eyePos(s) {
  const crouch = s.duck || 0; // 0..1
  return [s.x, s.y, s.z + 64 - 18 * crouch];
}

function viewVec(s) {
  const p = (s.pitch * Math.PI) / 180, y = (s.yaw * Math.PI) / 180;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
}

/** Angle (deg) between shooter's crosshair and the target's upper chest / head. */
function aimError(shooter, target, aimAt = 'chest') {
  const e = eyePos(shooter);
  const tz = target.z + (aimAt === 'head' ? 64 - 18 * (target.duck || 0) : 50 - 14 * (target.duck || 0));
  const d = [target.x - e[0], target.y - e[1], tz - e[2]];
  const len = Math.hypot(...d);
  if (!len) return { deg: 0, dist: 0 };
  const v = viewVec(shooter);
  const dot = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / len;
  return { deg: (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI, dist: len };
}

function roundForTick(rounds, tick) {
  let r = null;
  for (const rd of rounds) if (rd.startTick <= tick) r = rd; else break;
  return r;
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pct = (n, d) => (d ? n / d : null);

/** Pair each gun shot with the damage events it caused. */
function matchShotsToHits(fires, hurts, steamid, opts) {
  const shots = fires
    .filter((f) => f.steamid === steamid && W.isGun(f.weapon))
    .sort((a, b) => a.tick - b.tick)
    .map((f) => ({ tick: f.tick, weapon: W.weaponKey(f.weapon), measurement: f.measurement, fam: W.weaponFamily(f.weapon), hits: [] }));
  const myHurts = hurts
    .filter((h) => h.attacker === steamid && W.isGun(h.weapon) && h.dmg !== 0 &&
      (h.attackerTeam == null || h.attackerTeam !== h.victimTeam))
    .sort((a, b) => a.tick - b.tick);
  let lo = 0;
  for (const h of myHurts) {
    const wk = W.weaponFamily(h.weapon);
    while (lo < shots.length && shots[lo].tick < h.tick - opts.hitWindowTicks) lo++;
    let best = null;
    for (let i = lo; i < shots.length && shots[i].tick <= h.tick; i++) {
      const s = shots[i];
      // Use the most recent matching shot, including multiple victims or pellets.
      if (s.fam === wk) best = s;
    }
    if (best) best.hits.push(h);
  }
  return shots;
}

/**
 * Analyze every duel of one player.
 * @returns analysis object consumed by the dashboard and overlay.
 */
function analyzePlayer(raw, steamid, tickSource, userOpts = {}) {
  const opts = { ...DEFAULTS, ...userOpts };
  const speeds = raw.meta.weaponData?.speeds;
  const tr = raw.meta.tickrate || 64;
  const nameOf = new Map(raw.players.map((p) => [p.steamid, p.name]));
  const me = String(steamid);
  const incoming = raw.hurts.filter(h => h.victim === me && h.attackerTeam !== h.victimTeam);
  const latency = {prediction:raw.prediction?.[me]};

  // --- 1. shots of the player, with hits ------------------------------------
  const myShots = matchShotsToHits(raw.fires, raw.hurts, me, opts);
  const enemyShots = raw.fires.filter((f) => f.steamid !== me && W.isGun(f.weapon));

  // positions of everyone at every relevant shot tick, for target attribution
  // Bolt-action rifles can leave the scope on the firing tick. Only request
  // the extra sample when the shot record cannot supply the weapon limit.
  const needsScope = s => (s.weapon === 'awp' || s.weapon === 'ssg08') && s.measurement?.limit == null && s.tick > 0;
  const shotTicks = [...new Set([...myShots.flatMap(s => needsScope(s) ? [s.tick - 1, s.tick] : [s.tick]),
    ...enemyShots.map(s => s.tick)])].sort((a, b) => a - b);
  const atShot = tickSource(shotTicks, null);

  const contacts = []; // { tick, enemy, kind }
  const enemyOf = (myTeam, st) => st && st.alive !== false && st.team !== myTeam && (st.team === 2 || st.team === 3);

  for (const s of myShots) {
    const frame = atShot.get(s.tick);
    const self = frame && frame.get(me);
    s.state = self || null;
    const reading = s.measurement;
    const rawSpeed = reading?.speed ?? speed2d(self);
    const before = needsScope(s) && atShot.get(s.tick - 1)?.get(me);
    const priorScope = before && before.alive !== false && W.weaponKey(before.weapon) === s.weapon && before.scoped;
    const scoped = !!(priorScope || (reading?.scoped ?? self?.scoped));
    const maxSpeed = reading?.maxSpeed || W.maxSpeedFor(s.weapon, scoped, speeds);
    const rawLimit = reading?.limit ?? W.accurateSpeed(s.weapon, scoped, speeds);
    const accurate = reading?.withinLimit ?? (rawSpeed == null ? null : rawSpeed <= rawLimit);
    // Keep speed-only training metrics independent of the mechanical verdict.
    s.metrics = {
      ...reading, withinLimit: accurate, speed: reading?.speed ?? round1(rawSpeed), limit: reading?.limit ?? round1(rawLimit),
      maxSpeed, accurate, speedRatio: rawSpeed == null ? null : round1(rawSpeed / maxSpeed * 100) / 100,
      scoped, airborne: reading?.airborne ?? !!self?.airborne,
      ...(!reading && { verdictSource: 'local', verdict: null, shotAccurate: accurate }),
    };
    const enemyHit = s.hits.find((h) => h.victimTeam !== h.attackerTeam);
    let target = enemyHit ? enemyHit.victim : null;
    if (self && frame) {
      if (!target) {
        let bestDeg = Infinity;
        for (const [sid, st] of frame) {
          if (sid === me || !enemyOf(self.team, st)) continue;
          const { deg, dist } = aimError(self, st);
          if (deg < bestDeg && deg <= opts.aimConeDeg && dist <= opts.maxAimDistance) { bestDeg = deg; target = sid; }
        }
      }
      if (target && frame.get(target)) {
        const t = frame.get(target);
        s.aimErrorDeg = aimError(self, t, 'head').deg;
        s.distance = aimError(self, t).dist;
      }
    }
    s.target = target;
    if (target) contacts.push({ tick: s.tick, enemy: target, kind: 'myShot' });
  }

  for (const f of enemyShots) {
    const frame = atShot.get(f.tick);
    const shooter = frame && frame.get(f.steamid);
    const meSt = frame && frame.get(me);
    if (!shooter || !meSt || meSt.alive === false || shooter.team === meSt.team) continue;
    const { deg, dist } = aimError(shooter, meSt);
    if (deg <= opts.aimConeDeg && dist <= opts.maxAimDistance) contacts.push({ tick: f.tick, enemy: f.steamid, kind: 'enemyShot' });
  }
  for (const h of raw.hurts) {
    if (h.attackerTeam === h.victimTeam) continue;
    if (h.attacker === me && h.victim) contacts.push({ tick: h.tick, enemy: h.victim, kind: 'myHit', ev: h });
    else if (h.victim === me && h.attacker) contacts.push({ tick: h.tick, enemy: h.attacker, kind: 'enemyHit', ev: h });
  }
  for (const d of raw.deaths) {
    if (!d.attacker || d.attackerTeam === d.victimTeam) continue;
    if (d.attacker === me) contacts.push({ tick: d.tick, enemy: d.victim, kind: 'myKill', ev: d });
    else if (d.victim === me) contacts.push({ tick: d.tick, enemy: d.attacker, kind: 'enemyKill', ev: d });
  }

  // --- 2. group contacts into duels -----------------------------------------
  const byEnemy = new Map();
  for (const c of contacts.sort((a, b) => a.tick - b.tick)) {
    if (!byEnemy.has(c.enemy)) byEnemy.set(c.enemy, []);
    byEnemy.get(c.enemy).push(c);
  }
  const gap = opts.duelGapSec * tr;
  let duels = [];
  for (const [enemy, list] of byEnemy) {
    let cur = null;
    for (const c of list) {
      const rd = roundForTick(raw.rounds, c.tick);
      if (!rd) continue; // warmup / before the first real round ("round 0"): not a duel
      const ri = rd.index;
      if (!cur || c.tick - cur.lastTick > gap || ri !== cur.roundIndex || cur.ended) {
        cur = { enemy, contacts: [], firstTick: c.tick, lastTick: c.tick, roundIndex: ri, ended: false };
        duels.push(cur);
      }
      cur.contacts.push(c);
      cur.lastTick = c.tick;
      if (c.kind === 'myKill' || c.kind === 'enemyKill') cur.ended = true;
    }
  }
  // a duel needs the player to have engaged (shot/hit) or to have been hit
  duels = duels.filter((d) => d.contacts.some((c) => c.kind !== 'enemyShot'));
  duels.sort((a, b) => a.firstTick - b.firstTick);

  // --- 3. dense tick data around each duel ----------------------------------
  const pre = Math.round(opts.prePadSec * tr), post = Math.round(opts.postPadSec * tr);
  const wanted = new Set();
  for (const d of duels) {
    d.startTick = d.firstTick - pre;
    d.endTick = d.lastTick + post;
    for (let t = Math.max(0, d.startTick); t <= d.endTick; t++) wanted.add(t);
  }
  const duelEnemies = [...new Set(duels.map((d) => d.enemy).filter(Boolean))];
  const dense = tickSource([...wanted].sort((a, b) => a - b), [me, ...duelEnemies]);

  // --- 4. per-duel metrics ---------------------------------------------------
  const firstKillTickOfRound = new Map();
  for (const d of raw.deaths) {
    const rd = roundForTick(raw.rounds, d.tick);
    if (rd && rd.freezeEndTick != null && d.tick >= rd.freezeEndTick && !firstKillTickOfRound.has(rd.index)) firstKillTickOfRound.set(rd.index, d);
  }

  const out = duels.map((d, i) => buildDuel(d, i));

  function buildDuel(d, idx) {
    const enemy = d.enemy;
    const shots = myShots
      .filter((s) => s.tick >= d.firstTick - Math.round(0.05 * tr) && s.tick <= d.lastTick && ((enemy != null && s.target === enemy) || s.hits.some((h) => h.victim === enemy)))
      .map((s) => shotRecord(s, d));
    const killC = d.contacts.find((c) => c.kind === 'myKill');
    const deathC = d.contacts.find((c) => c.kind === 'enemyKill');
    const dmgDealt = d.contacts.filter((c) => c.kind === 'myHit').reduce((a, c) => a + (c.ev.dmg || 0), 0);
    const dmgTaken = d.contacts.filter((c) => c.kind === 'enemyHit').reduce((a, c) => a + (c.ev.dmg || 0), 0);
    const enemyShotCount = d.contacts.filter((c) => c.kind === 'enemyShot').length;
    const enemyHits = d.contacts.filter((c) => c.kind === 'enemyHit');

    // outcome; also look shortly after the duel for the enemy / player dying to someone else
    let outcome = 'unresolved';
    if (killC && deathC) outcome = 'traded';
    else if (killC) outcome = 'won';
    else if (deathC) outcome = 'lost';
    else {
      const later = raw.deaths.find((x) => x.tick >= d.firstTick && x.tick <= d.lastTick + post && (x.victim === enemy || x.victim === me));
      if (later) outcome = later.victim === enemy ? 'enemy_killed_by_other' : 'died_to_other';
    }
    // traded afterwards?
    let tradedBy = null;
    if (outcome === 'lost') {
      const t = raw.deaths.find((x) => x.victim === enemy && x.tick > deathC.tick && x.tick <= deathC.tick + opts.tradeWindowSec * tr);
      if (t) tradedBy = t.attacker;
    }

    const firstMy = d.contacts.find((c) => c.kind === 'myShot' || c.kind === 'myHit');
    const firstEn = d.contacts.find((c) => c.kind === 'enemyShot' || c.kind === 'enemyHit');
    const shotFirst = firstMy ? (!firstEn || firstMy.tick <= firstEn.tick) : false;
    const firstHit = shots.find((s) => s.hit);
    const firstEnemyHit = enemyHits[0];

    const hits = shots.filter((s) => s.hit).length;
    const hs = shots.filter((s) => s.headshot).length;
    const measured = shots.filter((s) => s.speed != null);
    const accShots = shots.filter((s) => s.accurate).length;
    const s0 = shots[0];

    // speed / position traces
    const speedTrace = [], meTrail = [], enTrail = [];
    for (let t = Math.max(0, d.startTick); t <= d.endTick; t++) {
      const f = dense.get(t);
      if (!f) continue;
      const m = f.get(me), e = f.get(enemy);
      if (m && m.alive !== false) {
        const wk = W.weaponKey(m.weapon);
        const yr = (m.yaw * Math.PI) / 180;
        speedTrace.push({ tick: t, speed: round1(speed2d(m)), limit: round1(W.accurateSpeed(wk, m.scoped, speeds)), crouch: (m.duck || 0) > 0.5, air: !!m.airborne,
          lat: speed2d(m) == null ? null : round1(-m.vx * Math.sin(yr) + m.vy * Math.cos(yr)), // + = moving left (A), - = right (D)
          walk: !!m.walking, buttons: m.buttons ?? null });
        if ((t - d.startTick) % 4 === 0) meTrail.push([round1(m.x), round1(m.y), round1(m.yaw)]);
      }
      if (e && e.alive !== false && (t - d.startTick) % 4 === 0) enTrail.push([round1(e.x), round1(e.y), round1(e.yaw)]);
    }

    const traceAt = new Map(speedTrace.map(p => [p.tick, p]));
    for (const shot of shots) {
      const sample = traceAt.get(shot.tick);
      if (sample && shot.limit != null) sample.limit = shot.limit;
      if (sample && shot.verdict && shot.speed != null)
        Object.assign(sample, { speed: shot.speed, air: shot.airborne });
    }
    const counterStrafe = firstShotMovement(s0, speedTrace, traceAt, t => dense.get(t)?.get(me),
      incoming, Math.round(opts.counterStrafeLookbackSec * tr), tr);
    let deathView = null;
    if (deathC && W.isGun(deathC.ev.weapon)) {
      const fire = enemyShots.findLast(f=>f.steamid===enemy && f.tick<=deathC.tick &&
        f.tick>=deathC.tick-1 && W.weaponFamily(f.weapon)===W.weaponFamily(deathC.ev.weapon));
      const lead = fire && Coach.lead(latency,fire.tick);
      if (lead && fire.measurement?.speed!=null) {
        const seen = fire.tick-lead;
        const a = speed2d(dense.get(Math.floor(seen))?.get(enemy));
        const b = speed2d(dense.get(Math.ceil(seen))?.get(enemy));
        if (a!=null && b!=null) deathView={tick:fire.tick,leadMs:round1(lead*1000/tr),
          fired:fire.measurement.speed,seen:round1(a+(b-a)*(seen-Math.floor(seen)))};
      }
    }
    const enemyHitTicks = enemyHits.map((c) => c.tick);
    for (const s of shots) {
      // how long the player had been continuously at accurate speed when the bullet left the gun ("+42 ms")
      if (s.accurate) {
        let t = s.tick - 1;
        while (traceAt.get(t)?.speed != null && traceAt.get(t).speed <= traceAt.get(t).limit) t--;
        s.accurateForMs = traceAt.get(t)?.speed != null ? Math.round(((s.tick - 1 - t) / tr) * 1000) : null; // null = accurate for the whole window
      } else s.accurateForMs = null;
      s.overLimit = s.speed == null ? null : Math.round(s.speed - s.limit);
      // accurate only because an enemy bullet slowed the player down ("the T counter-strafed for him")
      const tagged = enemyHitTicks.filter((t) => t <= s.tick && t >= s.tick - opts.tagWindowSec * tr);
      if (s.accurate && tagged.length) {
        const pre = traceAt.get(Math.min(...tagged) - 1);
        s.taggedSlowdown = !!(pre && pre.speed > pre.limit);
      } else s.taggedSlowdown = false;
      s.lucky = s.accurate === false && s.hit; // inaccurate (running) shot that still did damage
    }
    let avgSpeed2s = null, firstShotStopped = null, stillBeforeShotMs = null;
    if (s0) {
      const w2 = speedTrace.filter((p) => p.speed != null && p.tick >= s0.tick - opts.preShotWindowSec * tr && p.tick < s0.tick);
      avgSpeed2s = w2.length ? round1(mean(w2.map((p) => p.speed))) : null;
      firstShotStopped = s0.speed == null ? null : s0.speed <= s0.maxSpeed * opts.stoppedRatio;
      stillBeforeShotMs = s0.speed == null ? null : s0.accurate ? s0.accurateForMs : 0;
    }
    // AD-AD: lateral direction reversals while engaging (from 1 s before first contact to the end)
    let adadReversals = 0, lastDir = 0;
    for (const p of speedTrace) {
      if (p.tick < d.firstTick - tr || p.tick > d.lastTick) continue;
      const dir = p.lat > opts.adadMinSpeed ? 1 : p.lat < -opts.adadMinSpeed ? -1 : 0;
      if (dir && lastDir && dir !== lastDir) adadReversals++;
      if (dir) lastDir = dir;
    }
    // APM from recorded key presses (only demos that carry button data)
    let apm = null;
    const withButtons = speedTrace.filter((p) => p.buttons != null);
    if (withButtons.length > tr / 2) {
      let presses = 0;
      for (let i = 1; i < withButtons.length; i++) presses += popcount(withButtons[i].buttons & ~withButtons[i - 1].buttons);
      apm = Math.round(presses / ((withButtons.length / tr) / 60));
    }

    const rd = raw.rounds.find((r) => r.index === d.roundIndex);
    const fk = firstKillTickOfRound.get(d.roundIndex);
    const isOpening = !!fk && ((killC && fk === killC.ev) || (deathC && fk === deathC.ev));
    const startState = dense.get(d.firstTick) && dense.get(d.firstTick).get(me);
    const enStart = dense.get(d.firstTick) && dense.get(d.firstTick).get(enemy);

    return {
      id: idx + 1,
      round: d.roundIndex + 1,
      roundIndex: d.roundIndex,
      enemy, enemyName: nameOf.get(enemy) || enemy || 'Unidentified opponent',
      startTick: d.startTick, endTick: d.endTick, firstContactTick: d.firstTick, lastContactTick: d.lastTick,
      roundTime: rd && rd.freezeEndTick != null ? round1((d.firstTick - rd.freezeEndTick) / tr) : null,
      outcome, tradedBy, tradedByName: tradedBy ? nameOf.get(tradedBy) : null,
      opening: isOpening,
      weapon: s0 ? s0.weapon : startState ? W.weaponKey(startState.weapon) : null,
      enemyWeapon: enStart ? W.weaponKey(enStart.weapon) : deathC ? W.weaponKey(deathC.ev.weapon) : null,
      healthStart: startState ? startState.health : null,
      enemyHealthStart: enStart ? enStart.health : null,
      distance: s0 && s0.distance ? Math.round(s0.distance) : null,
      shots, shotsFired: shots.length, hits, headshots: hs,
      accuracy: pct(hits, shots.length), hsRate: pct(hs, hits),
      damageDealt: dmgDealt, damageTaken: dmgTaken,
      enemyShots: enemyShotCount, enemyHits: enemyHits.length,
      shotFirst, firstShotHit: s0 ? s0.hit : null,
      firstShotSpeed: s0 ? s0.speed : null, firstShotAccurate: s0 ? s0.accurate : null,
      avgShotSpeed: round1(mean(measured.map((s) => s.speed))),
      accurateShotPct: pct(accShots, measured.length),
      counterStrafe, stopTimeMs: s0 ? s0.stopTimeMs ?? null : null,
      crosshairErrorDeg: s0 && s0.aimErrorDeg != null ? round1(s0.aimErrorDeg) : null,
      timeToDamageMs: firstHit ? Math.round(((firstHit.tick - d.firstTick) / tr) * 1000) : null,
      timeToKillMs: killC && s0 ? Math.round(((killC.tick - s0.tick) / tr) * 1000) : null,
      enemyTimeToDamageMs: firstEnemyHit ? Math.round(((firstEnemyHit.tick - d.firstTick) / tr) * 1000) : null,
      killHeadshot: killC ? !!killC.ev.headshot : null,
      killTick: killC ? killC.tick : null, deathTick: deathC ? deathC.tick : null,
      killFlags: killC ? flags(killC.ev) : deathC ? flags(deathC.ev) : [],
      avgSpeed2s, firstShotStopped, stillBeforeShotMs, adadReversals, adad: adadReversals >= 2, apm,
      luckyShots: shots.filter((x) => x.lucky).length, taggedShots: shots.filter((x) => x.taggedSlowdown).length,
      inaccurateShots: shots.filter((x) => x.accurate === false).length,
      copeWeapon: s0 ? W.isCopeWeapon(s0.weapon) : false,
      killWindowShots: killC ? shots.filter((x) => x.tick >= killC.tick - 2 * tr).length : null,
      speedTrace, meTrail, enTrail, deathView,
    };
  }

  function shotRecord(s, d) {
    const st = s.state || {};
    const enemyHits = s.hits.filter((h) => h.victim === d.enemy);
    return {
      tick: s.tick,
      t: round1((s.tick - d.firstTick) / tr * 1000) / 1000,
      weapon: s.weapon,
      ...s.metrics, crouched: (st.duck || 0) > 0.5,
      flashed: (st.flash || 0) > 0,
      sprayIndex: st.shotsFired ?? null,
      hit: enemyHits.length > 0,
      otherHit: s.hits.length > enemyHits.length,
      targetEvidence: enemyHits.length ? 'damage' : 'aim',
      headshot: enemyHits.some((h) => isHead(h.hitgroup)),
      damage: enemyHits.reduce((a, h) => a + (h.dmg || 0), 0),
      hitgroups: enemyHits.map((h) => hitgroupName(h.hitgroup)),
      aimErrorDeg: s.aimErrorDeg != null ? round1(s.aimErrorDeg) : null,
      distance: s.distance != null ? Math.round(s.distance) : null,
    };
  }

  const summary = summarize(out, myShots);
  // DuelLens table columns: all guns, and the video's rule (rifles + Deagle only)
  summary.counters = { all: Stats.countersFromDuels(out, 'all', tr), cope: Stats.countersFromDuels(out, 'cope', tr) };
  summary.cope = { all: Stats.rates(summary.counters.all), cope: Stats.rates(summary.counters.cope) };
  return {
    player: { steamid: me, name: nameOf.get(me) || me },
    prediction: raw.prediction?.[me] || null,
    tickrate: tr,
    hasButtons: !!raw.meta.hasButtons,
    summary,
    duels: out,
    // every gun shot of the match, in or out of a duel (the overlay graph marks them all)
    fireMarks: myShots.map((s) => ({
      tick: s.tick, weapon: s.weapon, ...s.metrics,
      hit: s.hits.length > 0, headshot: s.hits.some((h) => isHead(h.hitgroup)),
    })),
    // every enemy bullet that hit the player (the overlay graph shows the tagging slowdown after each)
    hurtMarks: raw.hurts.filter((h) => h.victim === me && h.attacker && h.attacker !== me && h.attackerTeam !== h.victimTeam)
      .map((h) => ({ tick: h.tick, dmg: h.dmg || 0, hitgroup: hitgroupName(h.hitgroup), attacker: nameOf.get(h.attacker) || h.attacker })),
  };
}

function popcount(n) { n >>>= 0; let c = 0; while (n) { n &= n - 1; c++; } return c; }

function flags(ev) {
  const f = [];
  if (ev.headshot) f.push('headshot');
  if (ev.penetrated) f.push('wallbang');
  if (ev.thrusmoke) f.push('through smoke');
  if (ev.attackerblind) f.push('blind');
  if (ev.noscope) f.push('noscope');
  return f;
}

function summarize(duels, allShots) {
  const shots = duels.flatMap((d) => d.shots);
  const measured = shots.filter((s) => s.speed != null);
  const won = duels.filter((d) => d.outcome === 'won').length;
  const lost = duels.filter((d) => d.outcome === 'lost').length;
  const traded = duels.filter((d) => d.outcome === 'traded').length;
  const decided = won + lost + traded;
  const opening = duels.filter((d) => d.opening);
  const firsts = duels.filter((d) => d.shots.length);
  const byWeapon = {};
  for (const s of shots) {
    const w = (byWeapon[s.weapon] = byWeapon[s.weapon] || { weapon: s.weapon, shots: 0, hits: 0, hs: 0, accurate: 0, measured: 0, speedSum: 0 });
    w.shots++; w.hits += s.hit ? 1 : 0; w.hs += s.headshot ? 1 : 0; w.accurate += s.accurate ? 1 : 0;
    if (s.speed != null) { w.measured++; w.speedSum += s.speed; }
  }
  const accAcc = shots.filter((s) => s.accurate), accMov = shots.filter((s) => s.accurate === false);
  const cs = firsts.filter((d) => ['counter-strafed', 'braked-mixed'].includes(d.counterStrafe));
  return {
    duels: duels.length, won, lost, traded,
    unresolved: duels.length - decided,
    winRate: pct(won + traded * 0.5, decided),
    openingDuels: opening.length,
    openingWon: opening.filter((d) => d.outcome === 'won' || d.outcome === 'traded').length,
    shotFirstRate: pct(duels.filter((d) => d.shotFirst).length, firsts.length),
    winRateWhenShotFirst: pct(duels.filter((d) => d.shotFirst && d.outcome === 'won').length, duels.filter((d) => d.shotFirst && d.outcome !== 'unresolved').length),
    shots: shots.length,
    totalShotsFired: allShots.length,
    hits: shots.filter((s) => s.hit).length,
    headshots: shots.filter((s) => s.headshot).length,
    accuracy: pct(shots.filter((s) => s.hit).length, shots.length),
    hsRate: pct(shots.filter((s) => s.headshot).length, shots.filter((s) => s.hit).length),
    firstShotAccuracy: pct(firsts.filter((d) => d.firstShotHit).length, firsts.length),
    accurateShotPct: pct(accAcc.length, measured.length),
    accuracyWhenStill: pct(accAcc.filter((s) => s.hit).length, accAcc.length),
    accuracyWhenMoving: pct(accMov.filter((s) => s.hit).length, accMov.length),
    avgShotSpeed: round1(mean(measured.map((s) => s.speed))),
    medianFirstShotSpeed: round1(median(firsts.map((d) => d.firstShotSpeed).filter(Number.isFinite))),
    counterStrafeRate: pct(cs.length, firsts.filter(d => d.counterStrafe && d.counterStrafe !== 'braked-no-input' && !(d.counterStrafe === 'braked-hit' && d.shots[0]?.movementInputsMissing)).length),
    movingFirstShotRate: pct(firsts.filter((d) => d.counterStrafe === 'moving').length, firsts.filter((d) => d.counterStrafe != null).length),
    medianStopTimeMs: median(cs.map((d) => d.stopTimeMs).filter((x) => x != null)),
    medianTimeToKillMs: median(duels.map((d) => d.timeToKillMs).filter((x) => x != null)),
    medianTimeToDamageMs: median(duels.map((d) => d.timeToDamageMs).filter((x) => x != null)),
    medianCrosshairErrorDeg: round1(median(duels.map((d) => d.crosshairErrorDeg).filter((x) => x != null))),
    damageDealt: duels.reduce((a, d) => a + d.damageDealt, 0),
    damageTaken: duels.reduce((a, d) => a + d.damageTaken, 0),
    byWeapon: Object.values(byWeapon).map((w) => ({ weapon: w.weapon, shots: w.shots, hits: w.hits, headshots: w.hs,
      accuracy: pct(w.hits, w.shots), accurateShotPct: pct(w.accurate, w.measured), avgSpeed: round1(pct(w.speedSum, w.measured)) }))
      .sort((a, b) => b.shots - a.shots),
    speedBuckets: speedBuckets(shots),
  };
}

/** Accuracy by movement-speed bucket (as % of the weapon's max speed). */
function speedBuckets(shots) {
  const edges = [0, 0.1, 0.2, 0.34, 0.5, 0.75, 1.01];
  const b = edges.slice(0, -1).map((lo, i) => ({ lo, hi: edges[i + 1], shots: 0, hits: 0 }));
  for (const s of shots) {
    if (s.speedRatio == null) continue;
    const x = Math.min(1, s.speedRatio);
    const k = b.find((q) => x >= q.lo && x < q.hi) || b[b.length - 1];
    k.shots++; if (s.hit) k.hits++;
  }
  return b.map((q) => ({ ...q, accuracy: pct(q.hits, q.shots) }));
}

function round1(x) { return x == null || Number.isNaN(x) ? null : Math.round(x * 10) / 10; }

module.exports = { analyzePlayer, matchShotsToHits, aimError, summarize, roundForTick, DEFAULTS, hitgroupName };
