'use strict';
// Pure calculations shared by the review worker and the dashboard.
const ReviewMetrics = (() => {
  const ratio = (a, b) => (b ? Math.round((100 * a) / b) : null);
  const median = (values) => {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b),
      m = Math.floor(v.length / 2);
    return v.length ? Math.round((v[m] + v[(v.length - 1) >> 1]) / 2) : null;
  };
  function sample(match, id, tick) {
    const track = match.tracks[id],
      i = Math.floor(tick / match.step) * 6;
    if (!track?.[i + 4]) return null;
    return {
      x: track[i],
      y: track[i + 1],
      z: track[i + 2],
      yaw: track[i + 3],
      team: track[i + 4],
      hp: track[i + 5],
    };
  }
  function roundState(m, r) {
    const team = Object.fromEntries(r.roster.map((p) => [p.id, p.team]));
    const alive = new Set(Object.keys(team));
    const steps = [],
      trades = [],
      seen = new Set(),
      advantage = [];
    const result = r.winner === 'CT' ? 3 : r.winner === 'T' ? 2 : Number(r.winner) || null;
    const tally = (tick) => {
      const ct = [...alive].filter((id) => team[id] === 3).length,
        t = alive.size - ct;
      steps.push({ tick, t, ct });
      const key = t + 'v' + ct;
      if (t && ct && t !== ct && !seen.has(key) && [2, 3].includes(result)) {
        seen.add(key);
        advantage.push({ tick, t, ct, result });
      }
    };
    tally(r.start);
    const deaths = m.deaths
      .filter((e) => e.tick >= r.start && e.tick <= r.end)
      .sort((a, b) => a.tick - b.tick);
    for (const [index, d] of deaths.entries()) {
      if (!alive.delete(d.victim)) continue;
      if (deaths[index + 1]?.tick !== d.tick) tally(d.tick);
      if (!team[d.attacker] || team[d.victim] === team[d.attacker]) continue;
      const reply = deaths.find(
        (e) =>
          e.tick > d.tick &&
          e.tick - d.tick <= 5 * m.tr &&
          e.victim === d.attacker &&
          team[e.attacker] === team[d.victim],
      );
      const origin = sample(m, d.victim, d.tick - 1),
        near = [];
      let known = !!origin;
      for (const id of alive) {
        if (team[id] !== team[d.victim]) continue;
        const p = sample(m, id, d.tick - 1);
        if (!p || !origin) {
          known = false;
          continue;
        }
        if (Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z) <= 800) near.push(id);
      }
      trades.push({
        tick: d.tick,
        round: r.n,
        victim: d.victim,
        killer: d.attacker,
        near,
        known,
        trader: reply?.attacker,
        delay: reply ? Math.round(((reply.tick - d.tick) * 1000) / m.tr) : null,
      });
    }
    return { steps, trades, advantage, result };
  }
  function compact(d, side) {
    return {
      id: d.id,
      r: d.round,
      t: d.firstContactTick,
      side,
      enemy: d.enemyName,
      outcome: d.outcome,
      speed: d.firstShotAccurate,
      move: d.shots[0]?.movementInputsMissing ? null : d.counterStrafe,
      shots: d.shotsFired,
      hits: d.hits,
      heads: d.headshots,
      weapon: d.weapon,
      opening: d.opening,
      damage: d.damageDealt,
      delay: d.timeToDamageMs,
      flash: d.shots[0]?.flashed,
      dist: d.distance,
      angle: d.crosshairErrorDeg,
    };
  }
  function stats(list) {
    const won = list.filter((d) => d.outcome === 'won').length,
      lost = list.filter((d) => d.outcome === 'lost').length;
    const measured = list.filter((d) => typeof d.speed === 'boolean'),
      stable = measured.filter((d) => d.speed).length;
    return {
      won,
      lost,
      total: list.length,
      measured: measured.length,
      stable,
      win: ratio(won, won + lost),
      first: ratio(stable, measured.length),
      delay: median(list.map((d) => d.delay)),
    };
  }
  function events(m, d, me) {
    const hit = (e, a, b) => e.attacker === a && e.victim === b;
    const list = [{ tick: d.firstContactTick, type: 'contact' }];
    for (const s of d.shots)
      list.push({ tick: s.tick, type: 'shot', id: me, speed: s.speed, limit: s.limit });
    const inside = (e) => e.tick >= d.startTick && e.tick <= d.endTick;
    for (const f of m.fires.filter(inside))
      if (f.steamid === d.enemy) list.push({ tick: f.tick, type: 'fire', id: f.steamid });
    for (const e of m.hurts.filter(inside))
      if (hit(e, me, d.enemy) || hit(e, d.enemy, me))
        list.push({ tick: e.tick, type: 'hit', id: e.attacker, dmg: e.hpDamage ?? e.dmg });
    for (const e of m.deaths.filter(inside))
      if ([me, d.enemy].includes(e.victim)) list.push({ tick: e.tick, type: 'out', id: e.victim });
    let last;
    for (const row of d.speedTrace) {
      if (
        last &&
        row.tick === last.tick + 1 &&
        row.speed != null &&
        last.speed != null &&
        row.speed <= row.limit &&
        last.speed > last.limit
      )
        list.push({ tick: row.tick, type: 'threshold', id: me });
      last = row;
    }
    return list.sort((a, b) => a.tick - b.tick);
  }
  // The demo can report damage beyond the victim's remaining HP.
  function healthDamage(hurts, rounds) {
    const health = new Map();
    return hurts
      .slice()
      .sort((a, b) => a.tick - b.tick)
      .map((e) => {
        const r = rounds.find((r) => e.tick >= r.start && e.tick <= r.end);
        if (!r) return { ...e, hpDamage: 0 };
        const key = r.n + '_' + e.victim,
          before = health.get(key) ?? 100;
        const after = Number.isFinite(e.health) ? Math.max(0, e.health) : Math.max(0, before - e.dmg);
        health.set(key, after);
        return { ...e, hpDamage: Math.max(0, Math.min(e.dmg, before - after)) };
      });
  }
  // Compare initial loadouts. This is a material gap, not a win probability.
  function economy(r) {
    const total = (team) => {
      const players = r.roster.filter((p) => p.team === team);
      return players.length && players.every((p) => Number.isFinite(p.value) && p.value >= 0)
        ? players.reduce((sum, p) => sum + p.value, 0)
        : null;
    };
    const t = total(2),
      ct = total(3),
      known = t != null && ct != null && t + ct > 0;
    const favorite = known && Math.abs(t - ct) / (t + ct) >= 0.2 ? (t > ct ? 2 : 3) : null;
    return {
      t,
      ct,
      share: known ? (100 * t) / (t + ct) : null,
      favorite,
      surprise: !!favorite && [2, 3].includes(r.result) && favorite !== r.result,
    };
  }
  const grenadeKind = (weapon) =>
    /molotov|incgrenade|inferno/i.test(weapon)
      ? 'inferno'
      : /flash/i.test(weapon)
        ? 'flashbang'
        : /smoke/i.test(weapon)
          ? 'smokegrenade'
          : /decoy/i.test(weapon)
            ? 'decoy'
            : /hegrenade/i.test(weapon)
              ? 'hegrenade'
              : '';
  // A direction test, not a ballistic trace. Geometry, spread and gaps in smoke
  // are not observable in every demo. Only count hits with the victim behind it.
  function smokeActivity(m, e, end) {
    const shots = [],
      nearbyHE = m.effects.filter(
        (h) =>
          h.kind === 'hegrenade' &&
          h.tick >= e.tick &&
          h.tick <= end &&
          Math.hypot(h.x - e.x, h.y - e.y, h.z - e.z) < 180,
      );
    let known = false;
    for (const f of m.smokeShots || []) {
      if (f.tick < e.tick || f.tick > end) continue;
      known = true;
      const pitch = (f.pitch * Math.PI) / 180,
        yaw = (f.yaw * Math.PI) / 180;
      const dx = Math.cos(yaw) * Math.cos(pitch),
        dy = Math.sin(yaw) * Math.cos(pitch),
        dz = -Math.sin(pitch);
      const x = e.x - f.x,
        y = e.y - f.y,
        z = e.z + 64 - f.z;
      const distance = x * dx + y * dy + z * dz;
      if (distance <= 0 || Math.hypot(x - distance * dx, y - distance * dy, z - distance * dz) > 144)
        continue;
      const hit = m.hurts.some((h) => {
        if (!f.id || h.attacker !== f.id || h.tick !== f.tick || /inferno|molotov|hegrenade/.test(h.weapon))
          return false;
        const p = sample(m, h.victim, h.tick - 1);
        return p && (p.x - f.x) * dx + (p.y - f.y) * dy + (p.z + 48 - f.z) * dz > distance;
      });
      shots.push({ tick: f.tick, id: f.id, hit });
    }
    return { nearbyHE, shots: known ? shots : null };
  }
  function throwsFor(m, r, activity = true) {
    const inside = (e) => e.tick >= r.start && e.tick <= r.end;
    const available = new Set(m.effects.filter(inside));
    const list = (m.thrown || [])
      .filter(inside)
      .sort((a, b) => a.tick - b.tick)
      .map((event) => {
        const kind = grenadeKind(event.weapon);
        const effect = [...available].find(
          (x) =>
            x.kind === kind &&
            x.user_steamid === event.user_steamid &&
            x.tick >= event.tick &&
            x.tick - event.tick <= 10 * m.tr,
        );
        available.delete(effect);
        return { id: event.user_steamid, start: event.tick, weapon: event.weapon, kind, effect };
      });
    for (const e of available) list.push({ id: e.user_steamid, kind: e.kind, effect: e });
    const team = (id) => r.roster.find((p) => p.id === id)?.team;
    for (const item of list) {
      const e = item.effect;
      item.tick = e?.tick ?? item.start;
      if (!e) continue;
      const end = Math.min(r.end, e.end ?? e.tick + (e.kind === 'inferno' ? 7 : 20) * m.tr);
      item.end = end;
      if (activity && e.kind === 'smokegrenade' && [e.x, e.y, e.z].every(Number.isFinite))
        item.smoke = smokeActivity(m, e, end);
      if (e.kind === 'flashbang') {
        const direct = (m.blind || []).filter(
          (b) =>
            b.attacker_steamid === item.id &&
            Math.abs(b.tick - e.tick) <= 1 &&
            Number.isFinite(b.blind_duration) &&
            b.blind_duration > 0,
        );
        item.estimated = !direct.length;
        item.blinds = direct.length
          ? direct.map((b) => ({ id: b.user_steamid, duration: b.blind_duration }))
          : e.estimatedBlind;
        if (item.blinds)
          item.followUps = m.deaths.filter(
            (d) =>
              d.tick >= e.tick &&
              team(d.attacker) === team(item.id) &&
              team(d.victim) !== team(item.id) &&
              item.blinds.some((b) => b.id === d.victim && d.tick - e.tick <= b.duration * m.tr),
          ).length;
      }
      if (activity && ['inferno', 'smokegrenade'].includes(e.kind) && [e.x, e.y, e.z].every(Number.isFinite)) {
        const retreats = [],
          passes = [];
        let observed = false;
        for (const p of r.roster) {
          if (!team(item.id) || p.team === team(item.id)) continue;
          let origin,
            closest = Infinity,
            approach = false;
          for (let t = e.tick; t <= end; t += m.step) {
            const pos = sample(m, p.id, t);
            if (!pos || Math.abs(pos.z - e.z) > 145) continue;
            observed = true;
            const x = pos.x - e.x,
              y = pos.y - e.y,
              d = Math.hypot(x, y);
            if (d <= 150) {
              origin ??= { x, y };
              if (x * origin.x + y * origin.y < 0 && Math.hypot(x - origin.x, y - origin.y) > 150)
                passes.push(p.id);
            }
            if (d <= 280 && closest !== Infinity && d < closest - 5) approach = true;
            if (approach && closest <= 220 && d > closest + 105) retreats.push(p.id);
            closest = Math.min(closest, d);
          }
        }
        if (observed) {
          item.retreats = [...new Set(retreats)].filter((id) => !passes.includes(id));
          item.passes = [...new Set(passes)];
        }
      }
    }
    // Avoid attributing the same damage to two overlapping fires.
    for (const h of m.hurts.filter(inside)) {
      const kind = grenadeKind(h.weapon);
      if (!['hegrenade', 'inferno'].includes(kind)) continue;
      const candidates = list.filter(
        (u) =>
          u.effect &&
          u.kind === kind &&
          u.id === h.attacker &&
          (kind === 'hegrenade' ? Math.abs(h.tick - u.tick) <= 2 : h.tick >= u.tick - 1 && h.tick <= u.end),
      );
      if (candidates.length === 1) (candidates[0].hits ??= []).push(h);
      else for (const u of candidates) u.ambiguous = true;
    }
    return list.sort((a, b) => a.tick - b.tick);
  }
  return { economy, throwsFor, sample, ratio, median, roundState, compact, stats, events, healthDamage };
})();
if (typeof module !== 'undefined') module.exports = ReviewMetrics;
