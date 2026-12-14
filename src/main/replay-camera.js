'use strict';

// A matching filename can appear at tick 0 while CS2 is still building the
// recording. Use the existing playback monitor and GSI, never a second poller.
class ReplayCamera {
  constructor(aim, warn) {
    this.aim = aim;
    this.warn = warn;
    this.pending = null;
  }
  request(player, alreadyPlaying = false, now = Date.now()) {
    this.pending = player?.name ? { player, alreadyPlaying, until: now + 60000,
      first: null, sent: null, attempts: 0 } : null;
  }
  cancel() { this.pending = null; }
  update({ selected, position, camera, seen, now = Date.now() }) {
    const p = this.pending;
    if (!p) return;
    if (selected !== p.player.steamid) return this.cancel();
    if (p.sent != null && seen >= p.sent && camera === selected && now - seen < 3000)
      return this.cancel();
    if (now >= p.until) {
      this.cancel();
      return this.warn(p.player);
    }
    if (!position || position.tick <= 0) return;
    if (!p.alreadyPlaying) {
      if (p.first == null) p.first = position.tick;
      if (position.tick <= p.first) return;
      p.alreadyPlaying = true;
    }
    if (p.attempts >= 4 || p.sent != null && now - p.sent < 1000) return;
    if (!p.attempts) p.until = now + 5500;
    p.attempts++;
    p.sent = now;
    if (!this.aim(p.player.name)) {
      this.cancel();
      this.warn(p.player);
    }
  }
}
module.exports = { ReplayCamera };
