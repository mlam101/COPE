'use strict';
/**
 * Demo-tick synchronisation from CS2 Game State Integration.
 *
 * GSI does not expose the demo tick, but while a demo plays it reports the
 * round number (map.round) and the phase countdown (phase_countdowns), e.g.
 * { phase: "live", phase_ends_in: "83.4" }. Every phase ends at a tick we know
 * from the demo, so:   tick = phaseEndTick - phase_ends_in * tickrate.
 * Between GSI packets the DemoClock extrapolates using the observed playback
 * rate (so demo_timescale and pause are picked up automatically).
 */

const C4_TIMER = 40;

function estimateTickFromGsi(rounds, gsi, tickrate = 64, hintTick = null) {
  if (!gsi || !gsi.map || !gsi.phase_countdowns) return null;
  const pc = gsi.phase_countdowns;
  const endsIn = parseFloat(pc.phase_ends_in);
  if (!Number.isFinite(endsIn)) return null;
  const n = Number(gsi.map.round);
  const byIdx = (i) => rounds.find((r) => r.index === i);
  const r = byIdx(n);
  const tr = tickrate;
  switch (pc.phase) {
    case 'freezetime':
      return r ? { tick: Math.round(r.freezeEndTick - endsIn * tr), round: r.index, phase: pc.phase } : null;
    case 'live':
      return r ? { tick: Math.round(r.freezeEndTick + (r.timelimit || 115) * tr - endsIn * tr), round: r.index, phase: pc.phase } : null;
    case 'bomb':
      return r && r.plantTick != null ? { tick: Math.round(r.plantTick + C4_TIMER * tr - endsIn * tr), round: r.index, phase: pc.phase } : null;
    case 'over': {
      // GSI normally counts the finished round already (map.round = n -> round n-1 is over),
      // but accept either convention: keep candidates that land inside their own
      // after-round window and, given a hint (current clock), take the closest.
      const cands = [];
      for (const cand of [byIdx(n - 1), byIdx(n)]) {
        if (!cand || cand.endTick == null || cand.nextStartTick == null) continue;
        const t = Math.round(cand.nextStartTick - endsIn * tr);
        if (t >= cand.endTick - tr && t <= cand.nextStartTick) cands.push({ tick: t, round: cand.index, phase: pc.phase });
      }
      if (hintTick != null) cands.sort((a, b) => Math.abs(a.tick - hintTick) - Math.abs(b.tick - hintTick));
      return cands[0] || null;
    }
    default:
      return null; // warmup, defuse, timeouts: keep extrapolating
  }
}

const RATE_SNAPS = [0, 0.1, 0.25, 0.5, 1, 1.5, 2, 4, 8];

class DemoClock {
  constructor(tickrate = 64) {
    this.tr = tickrate;
    this.anchorTick = null;
    this.anchorTime = 0;
    this.rate = 1;
    this.offsetTicks = 0;     // user nudges
    this.last = null;         // last raw estimate {tick, time}
    this.stillSince = null;
  }

  /** feed a fresh estimate; now = ms timestamp */
  update(tick, now) {
    if (tick == null) return;
    const predicted = this.anchorTick == null ? null : this.rawTick(now);
    if (this.last) {
      const dt = (now - this.last.time) / 1000;
      const dTick = tick - this.last.tick;
      if (dTick === 0) {
        // GSI countdowns have 0.1 s resolution; unchanged for a while => paused
        if (this.stillSince == null) this.stillSince = this.last.time;
        if (now - this.stillSince > 450) { this.rate = 0; this.anchor(tick, now); }
        return;
      }
      this.stillSince = null;
      if (dt >= 0.15 && dTick > 0 && dTick / this.tr / dt < 20) {
        const measured = dTick / this.tr / dt;
        // a big change means demo_timescale changed: jump; otherwise smooth out GSI jitter
        let r = this.rate === 0 || Math.abs(measured - this.rate) / Math.max(this.rate, 0.1) > 0.25
          ? measured : this.rate * 0.6 + measured * 0.4;
        const snap = RATE_SNAPS.find((s) => s > 0 && Math.abs(r - s) / s < 0.08);
        if (snap) r = snap;
        this.rate = Math.max(0, Math.min(10, r));
      }
    }
    this.last = { tick, time: now };
    // big jump (seek / round skip) -> snap, otherwise blend to avoid jitter
    if (predicted == null || Math.abs(predicted - tick) > this.tr * 0.5) this.anchor(tick, now);
    else this.anchor(Math.round(predicted + (tick - predicted) * 0.35), now);
  }

  anchor(tick, now) { this.anchorTick = tick; this.anchorTime = now; }
  rawTick(now) { return this.anchorTick + ((now - this.anchorTime) / 1000) * this.rate * this.tr; }
  tick(now) { return this.anchorTick == null ? null : Math.round(this.rawTick(now) + this.offsetTicks); }
  nudge(seconds) { this.offsetTicks += Math.round(seconds * this.tr); }
  /** hard set (e.g. after demo_gototick via netcon) */
  set(tick, now, rate = this.rate) { this.anchor(tick, now); this.rate = rate; this.last = { tick, time: now }; }
}

/** Find the duel active at a tick (or the next one). */
function duelAt(duels, tick) {
  let active = null, next = null;
  for (const d of duels) {
    if (tick >= d.startTick && tick <= d.endTick) { active = d; }
    else if (d.startTick > tick && !next) next = d;
  }
  return { active, next };
}

function duelCardAt(duels, tick, tickrate) {
  let active = null, recent = null, next = null;
  for (const d of duels) {
    const start = Math.max(d.startTick, d.firstContactTick - 2 * tickrate);
    if (tick >= start && tick <= d.endTick) active = d;
    else if (tick > d.endTick && tick <= d.endTick + 3 * tickrate) recent = d;
    else if (start > tick && !next) next = d;
  }
  return { active, recent, next };
}

if (typeof module !== 'undefined') module.exports = { estimateTickFromGsi, DemoClock, duelAt, duelCardAt };
if (typeof window !== 'undefined') window.DemoSync = { duelCardAt };
