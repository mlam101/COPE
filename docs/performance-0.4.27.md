# DuelLens 0.4.27 · Shared demo reads and native transfer

## Changes

1. **Fewer scans.** Batch the dashboard's seven event queries with a fallback for older recordings. Combine the replay grid, shot positions, preceding ticks and freeze-end snapshots in one bounded request. The map receives only the completed grid for this load. If the shot helper extends the match, the grid is discarded and the board reads its own data. Newly recovered shots can still request missing positions. One sparse economy scan covers both starting equipment and inventory before deaths.
2. **Less conversion.** The Windows reader returns typed numeric columns and per-column dictionaries for names and 64-bit masks. The selected player's duel view materializes just the states it uses. The general reader remains available for unhandled property types and older binaries.
3. **CPU and memory budgets.** Reader processes set their Rayon pool sizes at launch based on available logical processors, free memory and their task. An explicit `RAYON_NUM_THREADS` takes precedence. Large machines prioritize the first player's small read and widen subsequent movement groups, keeping one group in flight. Low-memory devices keep the older group limit. The total retained movement sample limit is unchanged.
4. **Retry a range before replaying a demo.** A fresh decoder may retry one failed range once. A second bad range, a failed retry or an invalid merge still triggers sequential replay. The 0.4.26 row-count checks, process isolation and dashboard recovery controls remain in place.
5. **Less compression work.** Coalesce intermediate writes within the existing ten-second checkpoint window. Keep the header, first ready player and final result durable. Use gzip level 1 for the completed analysis as well as partial checkpoints. The old cache format and lookup keys remain valid.

## Packaged Windows measurements

Spirit vs Nemiga on Cache and FURIA vs Spirit on Dust2. The benchmark selects donk at roster preview and waits for the full shot report. Seconds from opening the file, with an empty application profile for each first import. Reopen is the time to the 2D board immediately after closing and reopening the same saved profile. The OS file cache was not cleared.

| Map | Milestone | 0.4.26 mean | 0.4.27 mean | Time saved |
|---|---|---:|---:|---:|
| Cache | Roster | 1.22 s | 0.53 s | 56.6% |
| Cache | Header | 17.72 s | 23.55 s | −32.8% |
| Cache | Duels | 30.31 s | 30.55 s | −0.8% |
| Cache | Board | 33.63 s | 31.78 s | 5.5% |
| Cache | Ten timelines | 51.84 s | 42.02 s | 18.9% |
| Cache | Reopen board | 1.63 s | 1.69 s | −3.4% |
| Dust2 | Roster | 2.51 s | 0.86 s | 65.5% |
| Dust2 | Header | 31.23 s | 38.36 s | −22.8% |
| Dust2 | Duels | 57.11 s | 50.30 s | 11.9% |
| Dust2 | Board | 62.59 s | 52.31 s | 16.4% |
| Dust2 | Ten timelines | 112.69 s | 78.61 s | 30.2% |
| Dust2 | Reopen board | 3.33 s | 3.17 s | 4.8% |

The individual runs below show the spread. We ran 0.4.26 (Cache then Dust2), 0.4.27 (Dust2 then Cache), 0.4.26 (Dust2 then Cache), and 0.4.27 (Cache then Dust2) in sequence. No board retries were required.

| Map | Build | Run | Roster | Header | Duels | Board | All ten | Reopen board |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Cache | 0.4.26 | 1 | 0.999 | 11.956 | 21.638 | 24.957 | 43.026 | 1.209 |
| Cache | 0.4.26 | 2 | 1.435 | 23.493 | 38.981 | 42.308 | 60.651 | 2.060 |
| Cache | 0.4.27 | 1 | 0.530 | 23.605 | 30.516 | 31.737 | 42.096 | 1.159 |
| Cache | 0.4.27 | 2 | 0.527 | 23.485 | 30.583 | 31.816 | 41.942 | 2.221 |
| Dust2 | 0.4.26 | 1 | 2.494 | 32.904 | 58.488 | 64.069 | 114.327 | 3.169 |
| Dust2 | 0.4.26 | 2 | 2.516 | 29.552 | 55.740 | 61.120 | 111.045 | 3.494 |
| Dust2 | 0.4.27 | 1 | 0.890 | 38.087 | 49.662 | 51.670 | 78.273 | 3.161 |
| Dust2 | 0.4.27 | 2 | 0.838 | 38.634 | 50.936 | 52.942 | 78.948 | 3.181 |

The roster appeared earlier on both maps. The header includes the shot report and now waits for a larger shared position read. It arrived later on both maps. From the header to usable duels, the average wait fell from 12.59 to 7.00 seconds on Cache and from 25.89 to 11.94 seconds on Dust2. End to end, Cache duels took 0.24 s longer on average. One 0.4.26 Cache run was faster than either 0.4.27 run for both duels and board. Dust2 duels arrived 6.82 s earlier on average. Two samples per version are insufficient to establish a general speedup or a change in reopen time.

An earlier development build took 54.92 s for all ten players on Cache and 111.09 s on Dust2. Those observations prompted the smaller first read, wider background groups, batched events and on-demand duel samples. They are excluded from the final comparisons.

## Storage

The same uncompressed final analysis was compressed with gzip levels 6, 1, 1 and 6. Each result was decompressed and verified. Times cover compression only, with other tests running. Disk writes, JSON encoding and the map cache are excluded.

| Map | Level 6 mean | Level 1 mean | Level 6 bytes | Level 1 bytes | Size increase |
|---|---:|---:|---:|---:|---:|
| Cache | 976.5 ms | 270.5 ms | 12,929,936 | 15,401,602 | 19.1% |
| Dust2 | 1,591 ms | 516.5 ms | 20,357,283 | 24,414,976 | 19.9% |

The trade-off was 2.47 MB more per completed Cache analysis and 4.06 MB more for Dust2. Existing profiles are not recompressed on read.

## Verification

- Both pairs of fresh profiles matched for all ten players' duels, summaries and movement timelines. Rounds, shots, 2D tracks, effects and smoke shots matched. Donk had 71 duels on Cache and 96 on Dust2. The internal order of squad IDs can differ because of native grouping. The dashboard already sorts teammates by name.
- The general and typed readers produced the same movement and duel samples on both demos. In a separate test-only Rust build we shortened an X column in one range, then repeated the test with persistent faults. A single fault triggered a local retry. Persistent faults triggered full replay. Both paths matched the sequential reference for 8,448 Cache rows and 7,680 Dust2 rows. All four Rust checks passed. Fault injection is absent from the bundled reader.
- On the first Node run with unrestricted Rayon parallelism, the camera-priority test process aborted in Rust's B-tree traversal (navigate.rs, Option::unwrap). The other 258 tests passed. This differs from the short-column failure in 0.4.26. Both standalone camera reruns passed without a thread override, each with two local range retries and no full replay. The trigger for the B-tree failure remains unknown. No packaged import aborted. The full rerun with `RAYON_NUM_THREADS=15` (the desktop analysis budget on this 32-logical-processor machine) passed 259/259 Node tests with zero skips. Go tests passed with `go test -count=1 ./...`.
- Packaged Focus review passed on both demos using saved 0.4.26 analyses and maps. Electron smoke and Dust2 progressive loading, board retry, isolated reader termination and saved-file recovery passed. CS2 was not launched for live playback or FPS measurement.

## Reproduction

- Run `node scripts/bench-dashboard.cjs <win-unpacked/DuelLens.exe> <Cache.dem> <Dust2.dem>` with `DUELLENS_KEEP_BENCH=1`. Repeat in the reverse map order. Use `node scripts/compare-dashboard.cjs <old-profile> <new-profile>` for each pair and `node scripts/bench-storage.cjs <profile> ...` for the compression comparison.
- Set `COPE_CACHE_DEMO` and `COPE_TEST_DEMO` to Cache, `COPE_DUST_DEMO` to Dust2 and `NUKE_DEMO` to the Spirit vs Nemiga Nuke recording, then run `npm test`. The real transfer test compares both typed and general reads on the same ticks.
- See [Windows native reader build notes](../src/native/README.md) for all three patches. Use `CS2_PROF=1` for range-retry and replay diagnostics. [0.4.26 measurements](performance-0.4.26.md) include the original incident and earlier timing variation.
