# DuelLens 0.4.24 · Import and review performance

**First imports still cost more than in 0.4.17.** The detailed shot pass runs on the initial import, adding about 12 seconds on Cache and 19 seconds on Dust2 for all ten players. Saved matches reopen within a few tens of milliseconds of the earlier timings. Opening the 2D map for the first time is now faster than in both earlier builds.

## Results in seconds

| Map and operation | 0.4.17 before shotreport | 0.4.23 | 0.4.24 |
|---|---:|---:|---:|
| Cache · first curve, fresh import | 12.23 | 24.86 | 24.07 |
| Cache · ten curves, fresh import | 24.09 | 37.14 | 36.22 |
| Cache · first curve, saved | 0.67 | 0.67 | 0.68 |
| Cache · ten curves, saved | 0.91 | 0.92 | 0.92 |
| Cache · first 2D map after analysis | 5.68 | 18.54 | 2.20 |
| Dust2 · first curve, fresh import | 20.44 | 39.74 | 38.58 |
| Dust2 · ten curves, fresh import | 49.56 | 69.83 | 68.46 |
| Dust2 · first curve, saved | 1.05 | 1.07 | 1.09 |
| Dust2 · ten curves, saved | 1.42 | 1.45 | 1.47 |
| Dust2 · first 2D map after analysis | 10.96 | 32.48 | 4.57 |

Each row starts its own timer. The time to the first curve is included in the time to all ten. The map worker was measured separately with no saved map. Actual UI tasks can overlap.

## What changed

- The shot helper runs alongside the local event reader. The worker waits for the full shot report before publishing the roster or a verdict.
- Partial checkpoints use faster compression. Completed analyses retain their existing compression and can be reopened after the update.
- When a recording is analyzed, a small file alongside the analysis stores the events needed to build the map. A missing, invalid or obsolete file falls back to the original parser. Clearing or evicting the analysis also removes the extra file. A previously saved analysis without this file can still pay the full first-map cost.
- Shot navigation now reuses the plotted paths. With the four comparison panels visible on Dust2, the median time per click and synchronous layout fell from 6.0 to 0.9 ms. The 95th percentile fell from 6.9 to 1.1 ms. This measures the chart interaction in headless Chrome at 720 px, with five warm-up clicks and 60 measured clicks. It does not measure painting, CS2 frame rate or overlay latency.

## Scope and reproducibility

Windows x64, Node 24, same native parser, same recordings, donk selected first. Spirit–Nemiga on Cache has 21 rounds and 71 duels for donk. FURIA–Spirit on Dust2 has 30 rounds and 96 duels. Run `node scripts/bench-import.cjs match.dem donk` with the helper built. An optional third argument selects another source directory. Use the same Node installation for all builds.

A fresh import starts with an empty application cache. Saved times are the median of three new workers reopening that cache. The first map was measured by starting the review worker after analysis with an empty map cache. The new build had access to the events prepared by its import. Fresh import and first-map times are individual observations on a shared machine with normal OS caching. Small differences can reflect other activity.

Peak Node working set during import was 1,609 / 1,641 / 1,708 MiB on Cache and 2,315 / 2,222 / 2,345 MiB on Dust2 in version order. This excludes the separate Go process, Electron and CS2. These figures cannot establish total memory usage or an FPS impact.

## Correctness

- Compared 0.4.24 fresh results against saved 0.4.23 results for all ten players on both recordings. Duel arrays, summaries and timelines matched exactly. The two map workers also returned identical serialized shots and rounds per recording.
- All 252 Node tests passed with the real demo fixtures enabled. Go tests passed. Packaged Electron smoke and review checks passed on Windows. The review checks used saved analyses and exercised replay controls without sending commands to a live CS2 session.
- The installer and portable packages contained the same application archive, executable and shot helper as the tested unpacked build.
