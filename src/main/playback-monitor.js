'use strict';

const path = require('node:path');
const normalize = file => path.win32.normalize(file).toLowerCase();

// CS2 may return an absolute path, a path relative to game/csgo, or just
// the filename. Never discard directory evidence or silently switch length.
function recordingIdentity(file, root, others = []) {
  const full = normalize(file), name = path.win32.basename(full);
  const ambiguous = others.some(other => other && normalize(other) !== full &&
    path.win32.basename(normalize(other)) === name);
  return { full, name, root, ambiguous, total: null };
}

function matchesRecording(pos, identity) {
  if (!pos || !identity || !pos.total) return false;
  const ref = typeof identity === 'string' ? recordingIdentity(identity) : identity;
  if (ref.total != null && pos.total !== ref.total) return false;
  const actual = normalize(pos.file);
  if (actual === ref.full) return true;
  if (actual === ref.name) return !ref.ambiguous;
  return !!ref.root && !path.win32.isAbsolute(actual) &&
    normalize(path.win32.resolve(ref.root, actual)) === ref.full;
}
const rates = [0.1, 0.125, 0.25, 0.5, 1, 1.5, 2, 4, 8];
const nearestRate = value => rates.reduce((a, b) => Math.abs(a - value) <= Math.abs(b - value) ? a : b);

const { PlaybackRateLabel } = require('./playback-rate-label');

// A bare demo_goto asks CS2 for the current tick without moving the playhead.
function currentRecording(output) {
  const match = /^\s*Currently playing (\d+) of (\d+) ticks\..*? File:(.+)$/mi.exec(output);
  if (!match) return null;
  const tick = Number(match[1]), total = Number(match[2]);
  return Number.isSafeInteger(tick) && Number.isSafeInteger(total) && tick <= total ? { tick, total, file: match[3].trim() } : null;
}
function readPosition(output, file) {
  const pos = currentRecording(output);
  return matchesRecording(pos, file) ? { tick: pos.tick, total: pos.total } : null;
}

class PlaybackMonitor {
  constructor(consoleClient, clock, publish) {
    this.client = consoleClient;
    this.clock = clock;
    this.publish = publish;
    this.generation = 0;
    this.transportRevision = 0;
    this.pauseHint = false;
    this.client.on('seek-complete', (tick) => {
      if (this.pending?.target === tick) this.pending.completed = true;
    });
    this.client.on('line', line => {
      // Netcon sometimes joins this warning to the next line without a newline.
      // This is a match tick. Read the recording position separately.
      const event = /^(?:Ignoring CSVCMsg_UserCommands_t with no command data)*CGameRules - (paused|unpaused) on tick \d+(?:, pause duration was \d+ ticks?)?$/i.exec(line);
      if (!event || !this.file || this.pending || !this.client.connected) return;
      const paused = event[1].toLowerCase() === 'paused';
      // Confirm a new pause immediately, and let it interrupt the short
      // resume window.
      if (paused && this.pauseHint && !this.resumeBase) return;
      if (!paused && (this.resumeBase || (!this.pauseHint && this.clock.rate !== 0))) return;
      // A quick pause/resume can happen entirely during a single console read.
      this.transportRevision++;
      this.pauseHint = paused;
      if (paused) this.cancelResume();
      else if (this.previous && this.clock.rate === 0) {
        // Measure from the resume event, excluding time spent paused.
        this.resumeBase = { tick: this.previous.tick, time: Date.now(), rate: this.lastSpeed };
      }
      if ((paused || this.resumeBase) && !this.busy) void this.poll(this.file);
    });
  }
  cancelResume() {
    clearTimeout(this.resumeTimer);
    this.resumeBase = null;
  }
  resumeRate(tick, now) {
    const base = this.resumeBase;
    const ms = now - base.time;
    const moved = tick - base.tick;
    const span = ms * this.clock.tr / 1000;
    // At 0.1x one tick can last 156 ms. A repeated integer position just
    // after resume is normal. Bound the grace period if playback never moves.
    if (ms < 0 || moved < 0 || moved > span * 10 + 2 || (!moved && ms >= 220)) {
      this.cancelResume();
      this.rateBase = null;
      return 0;
    }
    // The viewer may have changed speed in CS2 while paused. Use the
    // remembered speed only while consistent with the new whole-tick samples.
    // CS2 can start advancing a frame or two after the notification. For
    // faster rates also check the slope since the first verified read.
    if (!base.first) base.first = { time: now, tick };
    const sinceFirst = (now - base.first.time) * this.clock.tr / 1000;
    const delta = tick - base.first.tick;
    const fits = rate => Math.abs(moved - rate * span) <= 1.1 ||
      (sinceFirst > 0 && delta > 0 && Math.abs(delta - rate * sinceFirst) <= 1.1 &&
       Math.abs(moved - rate * span) <= 1.1 + rate * this.clock.tr * 0.04);
    // At the first tick boundary a zero can still mean 0.25x. Wait for
    // another sample before switching to a very slow rate on that alone.
    if (ms >= 40 && (moved || (base.rate && ms >= 90)) && (!base.rate || !fits(base.rate))) {
      // The integer readback can be partway through its current tick.
      const observed = (moved + 0.5) / span;
      const best = nearestRate(delta >= 3 && sinceFirst > 0 ? delta / sinceFirst : observed);
      // The slowest slider setting is 0.1x. One tick does not yet
      // distinguish it from a custom 0.125x set through the console.
      if (best === 0.125 && moved <= 1 && fits(0.1)) base.rate = 0.1;
      else base.rate = fits(best) ? best : Math.min(10, observed);
    }
    clearTimeout(this.resumeTimer);
    if (ms < 170) {
      this.resumeTimer = setTimeout(() => this.poll(this.file), 40);
    }
    if (moved && ms >= 170) this.lastSpeed = base.rate;
    // Exclude the startup delay from subsequent periodic rate estimates.
    if (ms >= 350) {
      this.rateBase = { time: now, tick };
      this.cancelResume();
    }
    return base.rate || 0;
  }
  reset() {
    this.generation++;
    this.cancelResume();
    this.pauseHint = false;
    this.file = null;
    this.previous = null;
    this.rateBase = null;
    this.clock.anchorTick = null;
    this.clock.last = null;
    this.clock.rate = 0;
    this.finish(false);
  }
  finish(ok) {
    const seek = this.pending;
    if (!seek) return;
    this.pending = null;
    clearTimeout(seek.timer);
    seek.resolve({ ok, tick: ok ? this.clock.anchorTick : null, requestedTick: seek.target });
  }
  seek(target, { pauseAtTarget = false } = {}) {
    this.reset();
    if (!this.client.connected || !Number.isSafeInteger(target) || !this.client.gotoTick(target, pauseAtTarget)) {
      this.publish();
      return Promise.resolve({ ok: false, tick: null });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.reset(); this.publish(); }, 5000);
      this.pending = { target, pauseAtTarget, retried: false, completed: false, resolve, timer };
      this.publish();
    });
  }
  async poll(file) {
    if (this.busy || !file || !this.client.connected) return;
    this.file = file;
    this.busy = true;
    const generation = this.generation;
    const revision = this.transportRevision;
    try {
      const text = await this.client.readDemoPosition();
      if (generation !== this.generation || revision !== this.transportRevision) return;
      // A round transition may temporarily suppress the console readback.
      // Keep the seek pending for the next poll, without accepting a tick or
      // extending its timeout. An explicit error or another file still fails.
      if (!text && this.pending?.pauseAtTarget && !this.pending.missedRead) {
        this.pending.missedRead = true;
        return;
      }
      const pos = readPosition(text, file);
      if (!pos) { this.lastSpeed = null; this.reset(); this.publish(); return; }
      if (typeof file === 'object' && pos.tick > 0) file.total ??= pos.total;
      const now = Date.now();
      if (this.pending) {
        const { target, completed } = this.pending;
        // A pause just before the requested frame can leave CS2 stuck one
        // tick short without a completion message. Retry once after a second
        // identical position, without publishing that neighbouring tick.
        if (this.pending.pauseAtTarget && !this.pending.retriedShort) {
          const short = pos.tick === target - 1;
          if (short && this.pending.short) {
            this.pending.retriedShort = true;
            this.pending.completed = false;
            this.client.gotoTick(target, true);
            return;
          }
          this.pending.short = short;
        }
        // An exact readback also confirms a no-op seek. While playing, accept
        // a later tick only after the engine reports completion for this target.
        if (pos.tick !== target && !(completed && pos.tick > target)) return;
        // CS2 sometimes consumes a full packet when stepping forward one tick.
        // Seeking back from that paused position lets it stop at the exact tick.
        if (this.pending.pauseAtTarget && pos.tick !== target) {
          if (!this.pending.retried) {
            this.pending.retried = true;
            this.pending.completed = false;
            this.client.gotoTick(target, true);
          }
          return;
        }
      }
      const prev = this.previous;
      let rate = 0, anchor = pos.tick;
      if (this.resumeBase) {
        rate = this.resumeRate(pos.tick, now);
      } else if (!this.pauseHint && prev && now > prev.time && pos.tick > prev.tick) {
        const elapsed = (now - prev.time) / 1000;
        const delta = pos.tick - prev.tick;
        const observed = delta / (elapsed * this.clock.tr);
        if (observed <= 10) {
          // A single interval at 0.1x is often just one or two integer ticks.
          // Average over several reads while following speed changes and seeks promptly.
          if (!this.rateBase || now - this.rateBase.time > 1000 ||
              Math.abs(delta - elapsed * this.clock.tr * this.clock.rate) > 1.5) this.rateBase = prev;
          const base = this.rateBase;
          const span = (now - base.time) * this.clock.tr / 1000;
          const moved = pos.tick - base.tick;
          const measured = moved / span;
          const best = nearestRate(measured);
          // Two integer positions can differ by nearly a full tick from
          // the expected distance. Preserve an established slow rate in
          // that range instead of speeding up for a single rounded sample.
          const current = this.clock.rate;
          const consistent = current <= 0.5 && rates.includes(current) &&
            Math.abs(current * span - moved) <= 1;
          rate = consistent ? current : Math.abs(best * span - moved) <= 0.55 ? best : measured;
          if (!this.pending && span >= this.clock.tr * 0.2 && prev.tick !== pos.tick) {
            this.lastSpeed = consistent ? current :
              Math.abs(best - measured) <= Math.max(0.04, best * 0.14) ? best : Math.round(measured * 100) / 100;
          }
        } else this.rateBase = null;
      } else this.rateBase = null;
      // The engine reports a whole tick. Preserve sub-tick phase inside that tick.
      if (rate > 0 && this.clock.rate > 0) anchor = Math.max(pos.tick, Math.min(pos.tick + 0.99, this.clock.rawTick(now)));
      this.clock.set(anchor, now, rate);
      this.previous = { tick: pos.tick, time: now };
      this.finish(true);
      this.publish();
    } finally {
      this.busy = false;
      // Serialize a fresh read behind any request sent before the event.
      if (revision === this.transportRevision) this.pauseHint = false;
      else if (this.pauseHint || this.resumeBase) void this.poll(this.file);
    }
  }
}

module.exports = { PlaybackRateLabel, PlaybackMonitor, readPosition, currentRecording, recordingIdentity, matchesRecording };
