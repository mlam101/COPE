# DuelLens 0.4.26 · Windows reader reliability

## What failed

The 0.4.25 Node log records a panic at `variants.rs:192`. A float column had 55,626 values and the tick selector requested index 55,626. That access aborts the native host before JavaScript can catch an error. The exact property in that old log is unknown.

We observed the same failure condition on Cache with the new reader. **A parallel range had 5,280 tick rows and 5,279 Y coordinates** (property 100000017). This places the discrepancy before the final merge. The reader detected it, replayed the recording in order and returned 131,989 rows successfully. We have not established why that particular range lost a coordinate. Neither the old 240-second board timeout nor every historical reader exit can be attributed to this panic.

The [reader patch](../src/native/column-alignment.patch) validates the individual ranges and the merged columns, both flat and grouped by player. Sequential replay uses the same final check. A persistent error fails the request explicitly. Truncating a short array or padding its end would risk shifting positions onto the wrong shots. Reader process isolation, the dashboard retry controls, UI and existing cache format are unchanged.

The collector already applies a hash set of requested ticks. The old second selection searched a list per row and copied the selected values again. Removing that pass eliminates the failing indexed slice. The Node binding now moves the resulting table into the serializer.

## First board read

`node scripts/bench-reader.cjs <0.4.25.node> <0.4.26.node> <Cache.dem> <Dust2.dem>`

The first 12,000 requested ticks at stride 8 use the seven properties from the 2D board. Each sample runs in a new Node process. Only parseTicks is timed, including conversion to JS. Order per demo was A B B A B A A B. Four samples per version are a small sample. Replays are included.

| Recording | 0.4.25 ms | 0.4.26 ms | Median change |
|---|---|---|---|
| Spirit vs Nemiga · Cache | 765, 779, 777, 784 | 612, 635, 1354, 619 | 778 → 627 ms (−19.4%) |
| FURIA vs Spirit · Dust2 | 803, 809, 795, 796 | 650, 650, 653, 1819 | 799.5 → 651.5 ms (−18.5%) |

All 16 requests completed. The slowest 0.4.26 reads were sequential recoveries, once for the missing coordinate on Cache and once for a malformed packet on Dust2. Including those two reads, the **means** rose from 776 to 805 ms and from 801 to 943 ms respectively. The fast path is cheaper. Recovery can still dominate latency.

## Dashboard

Packaged x64 app, separate empty profiles, default thread count, donk selected at roster preview. Times in seconds from opening the file. One paired run per map, with no board retry. These measurements include work that overlaps with the Go shot report and background timelines. They are observations, not estimates of a general speedup.

| Map | Version | Roster | Duels | Board | All ten timelines |
|---|---|---:|---:|---:|---:|
| Cache | 0.4.25 | 1.49 | 39.23 | 43.04 | 60.00 |
| Cache | 0.4.26 | 1.26 | 21.72 | 23.94 | 32.90 |
| Dust2 | 0.4.25 | 1.77 | 35.61 | 41.38 | 63.63 |
| Dust2 | 0.4.26 | 2.60 | 32.90 | 37.28 | 63.57 |

Cache varied greatly even before the native change, as seen in the [previous runs](performance-0.4.25.md). The measured reader savings alone cannot explain the entire Cache difference. Total preparation on Dust2 was effectively flat.

On the first immediate reopen the board took 1.19 → 1.95 s on Cache and 1.72 → 2.98 s on Dust2. We repeated with copies of the **same saved 0.4.25 profile** in A B B A order. Cache then took 2.11, 1.90, 1.99, 1.99 s and Dust2 took 3.11, 2.97, 2.96, 2.95 s. There is no consistent reopening regression or improvement in this sample. Saved matches normally bypass the changed tick reader.

Reproduce with `DUELLENS_KEEP_BENCH=1` and `node scripts/bench-dashboard.cjs <DuelLens.exe> <Cache.dem> <Dust2.dem>` on each version. For reopens set `DUELLENS_BENCH_SAVED` to one saved profile and pass just its corresponding demo.

## Correctness

- Compared fresh 0.4.25 and 0.4.26 profiles with `scripts/compare-dashboard.cjs`. Duels, summaries and timelines matched for all ten players on both demos. Donk had 71 duels on Cache and 96 on Dust2. All checked map data matched on Cache.
- Dust2 differed at a single 2D sample. The fresh 0.4.25 profile had an empty position for molodoy at tick 10856. The 0.4.26 result matched the complete archived 0.4.25 profile. All eight direct reads across both versions returned the same position, with 100 HP. Its Y coordinate of 828.24 lies between the adjacent samples at 815.78 and 837.61.
- Three Rust tests passed, including a short float column in both data layouts, nulls and repeated ticks. In a separate test-only build, deleting the second X value in a parallel range triggered the expected error. Automatic replay matched forced sequential parsing for all sampled (tick, Steam ID, X) values, 8,448 on Cache and 7,680 on Dust2. The shipped build has no fault injection.
- All 252 Node tests passed with no skips and no Rayon override. Go tests, Electron smoke, packaged Focus review on both maps and the Dust2 progressive loading and recovery tests passed. These tests cover the dashboard, HUD, replay controls and saved profiles. Live CS2 playback and FPS were outside this run.

## Next measurements

Instrument per-range decoding and replay frequency before changing parallelism. Benchmark sharing the board's repeated position scans with the movement timeline, keeping sample resolution and peak memory bounded. Measure the cost of serializing native rows into JS objects before adopting a column-oriented transfer. The current measurements do not justify rewriting the app in another language.
