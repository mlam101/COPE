# DuelLens 0.4.25 · Progressive loading in the Windows dashboard

The map and the duel table no longer have to appear together. The import first offers a player choice, then publishes completed duels and their charts while the 2D board loads. A failed board has its own Retry button. On Dust2, choosing donk was possible after **2.46 s** and the table was usable **6.40 s** before the full board. On Cache, those figures were **1.60 s** and **3.89 s**.

![Dust2 during a map retry with the sixth duel still selected](review/accuracy/progressive.png)

## First import

Times in seconds from opening the demo. These measurements include the dashboard, overlay delivery and overlapping map preparation. The [0.4.24 worker measurements](performance-0.4.24.md) use a separate timer for the board and cannot be substituted here.

| Demo | Milestone | 0.4.24 | 0.4.24 repeat | 0.4.25 | Change vs first run |
|---|---|---:|---:|---:|---:|
| Cache | Duel table | 34.28 | 66.09 | 40.00 | 16.7% |
| Cache | 2D board | 34.28 | 66.09 | 43.89 | 28.0% |
| Cache | Ten timelines | 41.04 | 75.95 | 61.90 | 50.8% |
| Dust2 | Duel table | 125.66 | — | 64.29 | -48.8% |
| Dust2 | 2D board | 125.66 | — | 70.70 | -43.7% |
| Dust2 | Ten timelines | 163.14 | — | 120.65 | -26.0% |

On Dust2 the duel table arrived 61.37 s earlier. Processing all ten players finished 42.49 s earlier. On Cache, the 0.4.25 result falls **between** the two 0.4.24 observations for every milestone. Compared with the faster run, it took 5.71 s longer to show duels and 20.86 s longer to finish. Compared with the slower run, it saved 26.09 s and 14.05 s respectively. The old header alone took 14.61 s or 27.95 s, compared with 24.06 s in the new run. More samples under controlled load are needed to establish the effect on Cache.

**Incomplete run.** On a separate first import of Cache the ten player analyses were saved, but the board did not become ready within the 240 s test window. The cause was not established. The table above includes completed runs. The benchmark now reports console errors and allows one retry of a failed board. Neither completed 0.4.25 run needed that retry. In a separate Node test run the native parser aborted with an out-of-bounds index in `variants.rs`. There is no evidence tying that failure to the Cache timeout. The reader binary is unchanged. The isolation is designed to keep the dashboard running if a reader stops.

## Reopening a saved match

Median seconds to the board across three launches per version and recording. Each version first reopened its own freshly created profile. Two more launches per version used copies of the saved 0.4.24 analysis, map and session in A/B/B/A order.

| Demo | 0.4.24 | 0.4.25 | Change |
|---|---:|---:|---:|
| Cache | 1.43 | 1.10 | -23.6% |
| Dust2 | 2.15 | 1.68 | -21.6% |

## How to reproduce

- Use the same Windows x64 computer, the two unpacked builds and the same files. Set `DUELLENS_KEEP_BENCH=1` to retain the isolated profiles printed by the benchmark. Each profile is local and can contain demo paths and player names.
- Run `node scripts/bench-dashboard.cjs <executable> <cache.dem> <dust2.dem>` for each build. Use Spirit vs Nemiga map 1 and FURIA vs Spirit map 2. Run again with `DUELLENS_BENCH_SAVED` pointing to one saved profile and pass just its corresponding demo to measure a warm launch.
- The script selects donk at the earliest available player choice. It records the first rendered table row, board readiness and the ten-timeline event from the same clock. A warm load can restore the player automatically. Background indexing is disabled. Imports use the local shot helper. OS disk caches are left intact.
- Compare two isolated profiles with `node scripts/compare-dashboard.cjs <old-profile> <new-profile>`. All 20 player analyses matched exactly for duels, summaries and movement timelines. Round data, shots, tracks, effects and smoke shots also matched. Donk retained 71 duels on Cache and 96 on Dust2.
- Run `node test/progressive.cjs <dust2.dem>` with `COPE_PACKAGED` set to the executable. This intentionally stops the first map reader inside the disposable test app, checks all three tabs, retries, and checks duel 6 is still selected, then stops the isolated analysis reader and reopens the saved match. Set `COPE_TEST_CACHE` to a saved analysis folder to test with restored player data.
- The results describe local demo review. They do not measure CS2 frame rates, total system memory or live replay latency.

## Implementation notes

On first import the helper and the event reader run concurrently. Input probing and bounded position reads can overlap the helper. A later shot that changes the recording extent triggers a new probe, and missing position ticks are filled on demand. The preview never supplies provisional shot counts. Live camera selection retains priority, followed by the chosen or restored player. One movement group runs at a time. The first timeline and final set are saved, and intermediate writes are combined.

Each native reader runs outside Electron’s main process. A small relay forwards camera changes to the worker while it is occupied by a synchronous native call. A saved board can be read in a plain thread without loading the native parser. The renderer waits for visible weapon controls before building distributions. Cumulative-only mode skips density sampling. Short waits leave the skeleton hidden, and reduced motion disables its sweep.
