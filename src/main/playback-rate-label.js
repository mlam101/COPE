'use strict';
const rates = [0.1, 0.125, 0.25, 0.5, 1, 1.5, 2, 4, 8];
const nearestRate = value => rates.reduce((a, b) => Math.abs(a - value) <= Math.abs(b - value) ? a : b);

// Labels only. The playhead, seeks and bookmarks still use the original measurements.
// A 250 ms poll at 64 Hz covers just 16 ticks at 1×. Rounding one tick
// changes the estimate by ~6%, even when CS2 never changes speed.
class PlaybackRateLabel {
  read(rate, time) {
    if (!(rate > 0) || rates.includes(rate)) {
      this.since = null;
      this.value = rate || 0;
      return this.value;
    }
    const nearest = nearestRate(rate);
    const error = (rate - nearest) / nearest;
    const rounded = Math.max(0.01, Math.round(rate * 100) / 100);
    // Allow a sustained custom speed (e.g. 0.95×). Repeated GSI packets for
    // the same console reading must not count as additional measurements.
    if (this.since == null || time < this.since || this.nearest !== nearest ||
        this.direction !== Math.sign(error)) {
      this.since = time;
      this.nearest = nearest;
      this.direction = Math.sign(error);
    }
    const tolerance = this.value === nearest ? 0.14 : 0.08;
    this.value = Math.abs(error) <= tolerance && time - this.since < 1000 ? nearest : rounded;
    return this.value;
  }
}

module.exports = { PlaybackRateLabel };
