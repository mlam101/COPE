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

// GSI countdowns have 0.1 s resolution: at slow timescales a new value only arrives every
// 0.1 / rate s (0.4 s at 0.25x, 1 s at 0.1x). Treating each packet as a fresh fix made the
// clock step back and forth there. Instead:
//  - only packets where the countdown CHANGED are measurements (that is when the true tick
//    sits at the bucket edge); repeats carry no new information,
//  - the rate comes from a few seconds of those change points, not from the last pair,
//  - "paused" waits longer than a slow timescale's normal gap between changes,
//  - once the same countdown value repeats, the clock may run at most one bucket (plus packet
//    slack) past the last change (maxTick), so it stops instead of overshooting and snapping back.
const QUANTUM_SEC = 0.1;
const RATE_WINDOW_MS = 4000;

class DemoClock {
  constructor(tickrate = 64) {
    this.tr = tickrate;
    this.anchorTick = null;
    this.anchorTime = 0;
    this.rate = 1;
    this.lastRate = 1;        // last non-zero rate, used when playback resumes
    this.offsetTicks = 0;     // user nudges
    this.last = null;         // last raw estimate {tick, time}
    this.stillSince = null;
    this.changes = [];        // recent change points [{tick, time}]
  }

  /** feed a fresh estimate; now = ms timestamp */
  update(tick, now) {
    // no countdown in this packet (warmup, timeout...): keep extrapolating, unclamped
    if (tick == null) { this.stillSince = null; return; }
    const Q = QUANTUM_SEC * this.tr;
    const predicted = this.anchorTick == null ? null : this.rawTick(now);
    if (this.last && tick === this.last.tick) {
      // unchanged countdown: playing slowly, or paused
      if (this.stillSince == null) this.stillSince = this.last.time;
      // maxTick already stops the clock within one bucket, so "paused" can wait well past the
      // normal gap between changes at slow timescales (1 s at 0.1x) without overshooting
      const gap = this.rate > 0 ? (QUANTUM_SEC / this.rate) * 1000 : 0;
      if (this.rate !== 0 && now - this.stillSince > Math.max(1200, gap * 2.5)) {
        this.lastRate = this.rate; this.rate = 0;
        this.anchor(Math.round(Math.min(Math.max(predicted ?? tick, tick), tick + Q)), now);
        this.changes = [];
      }
      return;
    }
    this.stillSince = null;
    const first = !this.last; // first packet after a hard set (seek / step / Watch)
    // a seek: the countdown went backwards, or moved further than any timescale could since the
    // last packet. A far-off value at a believable pace is a timescale change, measured below.
    const dtLast = this.last ? (now - this.last.time) / 1000 : 0;
    const pace = this.last && dtLast > 0 ? (tick - this.last.tick) / this.tr / dtLast : Infinity;
    const jumped = predicted == null || (this.last && tick < this.last.tick)
      || (Math.abs(predicted - tick) > this.tr * 0.5 && !(pace > 0 && pace <= 10));
    this.last = { tick, time: now };
    if (jumped) {
      // seek / round skip: snap, keep the rate we had
      this.changes = [{ tick, time: now }];
      if (this.rate === 0 && predicted == null) this.rate = this.lastRate;
      this.anchor(tick, now);
      return;
    }
    // a hard set already knows the tick better than a mid-bucket packet: wait for a change
    if (first) return;
    this.changes.push({ tick, time: now });
    while (this.changes.length > 2 && now - this.changes[0].time > RATE_WINDOW_MS) this.changes.shift();
    const n = this.changes.length;
    if (this.rate === 0) this.rate = this.lastRate; // resumed: assume the old timescale until measured
    if (n >= 2) {
      const a = this.changes[0], b = this.changes[n - 1];
      const dt = (b.time - a.time) / 1000;
      if (dt >= 0.3 && b.tick > a.tick) {
        let r = (b.tick - a.tick) / this.tr / dt;
        // timescale changed: the last two change points disagree with the window -> restart it
        const p = this.changes[n - 2], pdt = (b.time - p.time) / 1000;
        if (pdt >= 0.3) {
          const short = (b.tick - p.tick) / this.tr / pdt;
          if (Math.abs(short - r) / Math.max(r, 0.1) > 0.3) { r = short; this.changes = [p, b]; }
        }
        const snap = RATE_SNAPS.find((s) => s > 0 && Math.abs(r - s) / s < 0.08);
        if (snap) r = snap;
        if (r > 0 && r < 20) { this.rate = Math.min(10, r); this.lastRate = this.rate; }
      }
    }
    // inside the bucket the countdown names, keep the running clock (no step back);
    // outside it, move to the nearest edge
    const half = Q / 2;
    const at = predicted == null ? tick : Math.min(tick + half, Math.max(tick - half, predicted));
    this.anchor(at, now);
  }

  anchor(tick, now) { this.anchorTick = tick; this.anchorTime = now; }
  /** the furthest the clock may run before the next countdown change must have arrived */
  maxTick() {
    if (this.anchorTick == null) return null;
    // only once a repeated countdown shows the clock may be getting ahead of the demo
    if (this.rate === 0 || !this.last || this.stillSince == null) return null;
    return this.last.tick + QUANTUM_SEC * this.tr + this.rate * this.tr * 0.3;
  }
  rawTick(now) {
    const t = this.anchorTick + ((now - this.anchorTime) / 1000) * this.rate * this.tr;
    const mx = this.maxTick();
    return mx == null ? t : Math.min(t, mx);
  }
  tick(now) { return this.anchorTick == null ? null : Math.round(this.rawTick(now) + this.offsetTicks); }
  nudge(seconds) { this.offsetTicks += Math.round(seconds * this.tr); }
  /** hard set (e.g. after demo_gototick via netcon) */
  set(tick, now, rate = this.rate) {
    this.anchor(tick, now); this.rate = rate; if (rate > 0) this.lastRate = rate;
    this.last = null; this.changes = []; this.stillSince = null;
  }
}

// The renderer follows the confirmed console position when available. With
// only GSI, the same easing absorbs the larger countdown corrections.
class DisplayClock {
  tick(s, now, tr) {
    if (s?.anchorTick == null || s.awaitingSeek) {
      this.last = null;
      return null;
    }
    const prev = this.last;
    const elapsed = (now - s.anchorTime) / 1000;
    const offset = s.offsetTicks || 0;
    const continuous = prev && prev.generation === s.generation && prev.offset === offset &&
      prev.netcon === s.netcon && prev.tr === tr && now >= prev.time && now - prev.time <= 250;
    let rate = s.rate || 0;
    // Integer console samples can differ by one tick even at a constant
    // timescale. Keep a known rate while the new position still agrees.
    if (continuous && s.netcon && rate > 0 && !RATE_SNAPS.includes(rate) &&
        RATE_SNAPS.includes(prev.rate) && Math.abs(rate - prev.rate) <= prev.rate * 0.25) {
      const expected = prev.tick + (s.anchorTime - prev.time) * prev.rate * tr / 1000;
      if (Math.abs(s.anchorTick + offset - expected) <= 1.5) rate = prev.rate;
    }
    let target = s.anchorTick + elapsed * rate * tr;
    if (s.maxTick != null) target = Math.min(target, s.maxTick);
    target += offset;
    let tick = target;
    // A lower speed discovered just after resume may put the new estimate
    // a fraction of a tick behind the last frame. Ease that correction too.
    const slowing = continuous && rate < prev.rate && target < prev.tick && prev.tick - target < 1;
    if (continuous && rate && prev.rate && (!s.netcon || slowing || Math.abs(rate - prev.rate) <= prev.rate * 0.25)) {
      const dt = (now - prev.time) / 1000;
      const predicted = prev.tick + rate * tr * dt;
      const error = target - predicted;
      // Small console seeks must snap too, even when triggered outside DuelLens.
      if (Math.abs(error) <= (s.netcon ? 2 : 0.5 * tr)) {
        const correction = s.netcon ? Math.sign(error) * Math.max(0, Math.abs(error) - 0.6) : error;
        tick = Math.max(prev.tick, predicted + correction * (1 - Math.exp(-dt / 0.3)));
        if (s.maxTick != null) tick = Math.min(tick, s.maxTick + offset);
      }
    }
    this.last = { tick, time: now, rate, tr, offset, generation: s.generation, netcon: s.netcon };
    return tick;
  }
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
  let active = null, recent = null, previous = null, next = null;
  for (const d of duels) {
    if (d.endTick < tick) previous = d;
    const start = Math.max(d.startTick, d.firstContactTick - 2 * tickrate);
    if (tick >= start && tick <= d.endTick) active = d;
    else if (tick > d.endTick && tick <= d.endTick + 3 * tickrate) recent = d;
    else if (start > tick && !next) next = d;
  }
  return { active, recent, previous, next };
}

if (typeof module !== 'undefined') module.exports = { estimateTickFromGsi, DemoClock, DisplayClock, duelAt, duelCardAt };
if (typeof window !== 'undefined') window.DemoSync = { DisplayClock, duelCardAt };
