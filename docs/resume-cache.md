# Resume latency on Cache

Measured on 14 December 2026 with Spirit–Nemiga on Cache, following donk in first person at recording tick 18,413 (4:47). This is a 64 Hz demo. At 0.25× the graph should advance by 16 ticks per second. Two position reads 40 ms apart can legitimately report the same tick.

## Live measurements

These timings come from the local integrated build, which also includes immediate pause confirmation and a different renderer clock. This standalone patch targets `prod` at `38eca30`. It keeps the existing renderer and ordinary pause detection. The automated test replays the position samples below against the standalone monitor. The replay checks rate and position, not wall-clock latency.

For a known, unchanged speed of 0.25× the first moving frame was already at the correct rate in all six runs.

| Resume action | Run 1 | Run 2 | Run 3 | Mean |
|---|---:|---:|---:|---:|
| COPE overlay menu | 66.4 ms | 52.0 ms | 76.7 ms | 65.0 ms |
| CS2 `demo_resume` | 76.2 ms | 80.7 ms | 80.2 ms | 79.0 ms |

The six runs averaged **72.0 ms**. Seven earlier command runs on the same PC averaged 190 ms to first movement and 519 ms to the first frame reporting 0.25×. The two series were recorded separately and used different mixes of controls. For a command-only comparison, use the 79.0 ms row above.

### Changes while paused

The timer starts when the overlay control is triggered or the command is sent to CS2. “At target” is the first moving overlay frame at the actual playback rate. Both times exclude input device and monitor latency. The speed was set with `demo_timescale` in CS2 unless noted.

| Before | Actual | Resume action | First movement | At target |
|---|---:|---|---:|---:|
| Unknown | 0.25× | CS2 | 150.1 ms | 150.1 ms |
| 0.25× | 0.5× | COPE | 56.3 ms | 122.3 ms |
| 0.5× | 0.25× | CS2 | 67.1 ms | 132.9 ms |
| 0.25× | 0.1× | CS2 | 62.2 ms | 129.3 ms |
| 0.25× | 1× | COPE | 85.2 ms | 185.0 ms |
| 0.25× | 0.5× | CS2 | 56.9 ms | 207.3 ms |
| 0.5× | 0.25× | COPE | 74.3 ms | 158.0 ms |
| 0.25× | 0.5× set in COPE | COPE | 42.3 ms | 42.3 ms |

Across the 14 command runs, no motion preceded resume and no false pause occurred after motion began. Every final pause matched the recording tick and remained there during the following 800 ms. The integrated build includes the separate pause fix.

### Native CS2 player controls

Timing for these three runs begins **when COPE receives the unpause notification**. This excludes the time between clicking and the game sending the notification. The actual speed was verified from the distance covered in approximately five seconds. In this session the Play button returned playback to 1× and moving the slider during pause started playback directly.

| Control | Before | Actual | Ticks advanced | First movement | At target |
|---|---:|---:|---:|---:|---:|
| Slider click | 0.25× | 0.1× | 32 | 27.9 ms | 161.3 ms |
| Slider drag | 0.25× | 0.25× | 81 | 24.4 ms | 24.4 ms |
| Play button | 0.5× | 1× | 321 | 10.0 ms | 376.9 ms |

### Steady playback

Two 28.3 s runs through the smoke yielded 3,001 frames after excluding the first 3 s and the final 300 ms. No frame stopped or moved backward. The 95th percentile of absolute relative speed error was 0.13% against 16 ticks/s. Comparing the closest rendered frame to each of 193 integer console positions gave a median absolute error of 0.275 tick and a 95th percentile of 0.677 tick.

## Reproduce

1. Run `npm ci`, then `node --test test/resume.test.js test/playback-monitor.test.js test/sync.test.js` and `node test/resumed-overlay.cjs`. These tests run without Steam or a demo file. The 17 traces in `test/resume.test.js` store relative sample times and tick deltas only.
2. For live checks, open the same recording in CS2 and COPE with console sync connected. Select donk and play at 0.25× for about two seconds so the monitor learns the speed. Pause and seek to recording tick 18,413. To exercise the unknown-speed path, start COPE while the demo is paused.
3. Alternate the overlay resume action and `demo_resume`. Repeat after changing speed while paused. Test the native slider separately. Verify actual playback speed from the number of ticks advanced over time.
4. To time a run, record the command timestamp, the unpause event, each position response and the rendered tick and rate on every frame. Compare the first advancing frame and first frame at the requested rate against the same starting timestamp. Confirm that a new pause or seek interrupts the startup checks.
