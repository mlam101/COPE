'use strict';

const path = require('node:path');
const basename = (file) => path.win32.basename(file).toLowerCase();

// A bare demo_goto asks CS2 for the current tick without moving the playhead.
function currentRecording(output) {
  const match = /^\s*Currently playing (\d+) of (\d+) ticks\..*? File:(.+)$/mi.exec(output);
  if (!match) return null;
  const tick = Number(match[1]), total = Number(match[2]);
  return Number.isSafeInteger(tick) && Number.isSafeInteger(total) && tick <= total ? { tick, total, file: match[3].trim() } : null;
}
function readPosition(output, file) {
  const pos = currentRecording(output);
  return pos && basename(pos.file) === basename(file) ? { tick: pos.tick, total: pos.total } : null;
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
      if (paused && this.pauseHint) return;
      // A quick pause/resume can happen entirely during a single console read.
      this.transportRevision++;
      this.pauseHint = paused;
      if (paused && !this.busy) void this.poll(this.file);
    });
  }
  reset() {
    this.generation++;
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
      const pos = readPosition(text, file);
      if (!pos) { this.reset(); this.publish(); return; }
      const now = Date.now();
      if (this.pending) {
        const { target, completed } = this.pending;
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
      if (!this.pauseHint && prev && now > prev.time && pos.tick > prev.tick) {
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
          const rates = [0.1, 0.125, 0.25, 0.5, 1, 1.5, 2, 4, 8];
          const best = rates.reduce((a, b) => Math.abs(a - measured) <= Math.abs(b - measured) ? a : b);
          rate = Math.abs(best * span - moved) <= 0.55 ? best : measured;
          if (!this.pending && span >= this.clock.tr * 0.2 && prev.tick !== pos.tick) {
            this.lastSpeed = Math.abs(best - measured) <= Math.max(0.04, best * 0.14) ? best : Math.round(measured * 100) / 100;
          }
          // The engine reports a whole tick. Preserve sub-tick phase inside that tick.
          if (this.clock.rate > 0) anchor = Math.max(pos.tick, Math.min(pos.tick + 0.99, this.clock.rawTick(now)));
        } else this.rateBase = null;
      } else this.rateBase = null;
      this.clock.set(anchor, now, rate);
      this.previous = { tick: pos.tick, time: now };
      this.finish(true);
      this.publish();
    } finally {
      this.busy = false;
      // A regular read sent before the pause may still report a moving tick.
      // Serialize the new request behind it, without waiting for the timer.
      if (revision === this.transportRevision) this.pauseHint = false;
      else if (this.pauseHint) void this.poll(this.file);
    }
  }
}

module.exports = { PlaybackMonitor, readPosition, currentRecording };
