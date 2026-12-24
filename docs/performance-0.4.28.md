# DuelLens 0.4.28 · Native reader recovery

## What failed

One 0.4.27 test process stopped 5.675 seconds into the Cache camera-priority test with unrestricted Rayon parallelism. The recorded location was `alloc/src/collections/btree/navigate.rs:534:47` on Rust 1.82.0, commit `f6e511e`. The process had no backtrace. Three additional unrestricted runs of the unchanged test passed during this investigation. One had a recoverable packet-range error.

The [immutable iterator](https://github.com/rust-lang/rust/blob/f6e511eec7342f59a25f7c0534f1dbea00d01b14/library/alloc/src/collections/btree/navigate.rs#L527-L537) expected another entry but reached the end of the tree. Rust's [replacement guard](https://github.com/rust-lang/rust/blob/f6e511eec7342f59a25f7c0534f1dbea00d01b14/library/alloc/src/collections/btree/mem.rs#L13-L32) aborts the process if this operation panics. A packet retry or an outer Rust panic handler cannot recover an aborted process. The location identifies the failure mechanism. It does not identify the collection, explain the inconsistent iterator state or establish a threading bug.

## What changed

- The decoder walks small player tables frequently. The user-ID table and entity-ID table now use sorted vectors with binary search. Slice iteration removes that tree traversal from both paths while preserving ascending order, updates, disconnections and lookups. Other collections can still use trees. The [fourth native patch](../src/native/reader-recovery.patch) includes a 1,024-step comparison against a sorted map.
- If the isolated desktop reader exits or reports a worker failure while an open is still pending, the app sends that open to a fresh reader once. It keeps the request ID and the selected preview player. Other pending requests fail. A second interruption returns an error. File errors, app shutdown and work after header delivery never trigger this automatic replay.
- The existing packet retry, sequential fallback, column checks, dashboard controls, manual recovery and analysis cache format stay in place. No renderer or scoring changes.

## Cache and Dust2

Seconds from opening the file in the packaged Windows app. Both versions ran consecutively in the same order on the same machine, one empty profile per recording and version. The benchmark selects donk at roster preview. Reopen measures time to the board in the same profile after restarting the app. The OS file cache was left alone.

| Map | Build | Roster | Header | Duels | 2D board | All ten timelines | Reopen board |
|---|---|---:|---:|---:|---:|---:|---:|
| Cache | 0.4.27 | 0.37 | 11.65 | 15.37 | 16.12 | 20.54 | 1.10 |
| Dust2 | 0.4.27 | 0.58 | 19.11 | 24.99 | 26.28 | 38.84 | 1.68 |
| Cache | 0.4.28 | 0.36 | 11.64 | 15.36 | 16.12 | 20.49 | 1.11 |
| Dust2 | 0.4.28 | 0.58 | 19.20 | 25.04 | 26.31 | 38.70 | 1.68 |

Timing varied substantially. Before the paired check, 0.4.28 completed all ten timelines in 40.32 and 20.31 seconds on Cache and 38.66 and 39.15 seconds on Dust2. The first run overlapped the tail of the Rust tests. The earlier [0.4.27 measurements](performance-0.4.27.md) averaged 42.02 and 78.61 seconds, but the same old executable reached 20.54 and 38.84 seconds in the paired check. These measurements do not establish a speedup.

All three comparisons per map matched exactly for the ten players' duels, summaries and timelines, plus rounds, shots, tracks, effects and smoke shots. Donk had 71 duels on Cache against Nemiga and 96 on Dust2 against FURIA. The shot engine reported ready on both imports and reopens.

## Validation

- The unrestricted Node suite passed 259/259 with no skips, including the original cold camera-priority case and typed versus general reads. The Go shot helper tests and Electron smoke test passed.
- Separate camera tests passed twice without a cap on Cache and at the desktop budget of 15 Rayon threads on both maps. Two unrestricted runs showed different recoverable errors, a short yaw column after merging and an extra X row in a packet range. Sequential replay and local retry respectively completed the reads. The original tree panic did not recur. Intermittent native faults remain possible.
- A separate test executable injected missing X rows to exercise packet retry and full replay. Its first run overlapped a camera test and exited with Windows access violation `0xc0000005` on Dust2 after the Cache checks passed. There was no Rust panic trace. The same test executable then passed eight times, four alone and four alongside the Cache camera test, half with the 15-thread budget. Each successful run matched the sequential reference on 8,448 Cache rows and 7,680 Dust2 rows. The access violation remains unexplained. The shipped reader contains no injection code.
- Seven targeted Rust tests passed for player table behavior, entity handles, column alignment and truncated recordings. The four documented patches reproduced the source files used for the Windows module.
- In the packaged Dust2 test, stopping the reader during preview triggered a fresh process. The original choice of donk was honored. Stopping both attempts returned an error with no header or partial analysis published. A later manual open succeeded. The same test also exercised a map reader failure, deferred charts, duel selection, the 2D board and a post-load reader interruption followed by reopening the saved file.
- The first Focus UI run reported a Playwright target crash on Cache during player selection while other tests and packaging were running. It did not report the Rust panic. Two isolated repeats passed on both maps using copies of 0.4.27 caches. The cause of the renderer exit is unknown. These tests did not launch a live CS2 replay.
- The portable executable and installer were unpacked and checked against the tested app, ASAR, native reader and shot helper. Both Windows packages are unsigned.

## Reproduction

Use the [native reader build instructions](../src/native/README.md) for the module and Rust tests. Set `COPE_TEST_DEMO` and `COPE_CACHE_DEMO` to Spirit vs Nemiga on Cache, `COPE_DUST_DEMO` to FURIA vs Spirit on Dust2 and `NUKE_DEMO` to Spirit vs Nemiga on Nuke. Run `npm test` with `RUST_BACKTRACE=full` and no Rayon override. Run `node --test test/camera-priority.test.js` with each demo as `COPE_TEST_DEMO` to isolate the original test. Set `CS2_PROF=1` for packet retry diagnostics.

For the interruption checks, set `COPE_PACKAGED` to the unpacked executable, leave `COPE_TEST_CACHE` unset and run `node test/progressive.cjs <Dust2.dem>`. The test only stops readers in its own temporary application profile. For timings, set `DUELLENS_KEEP_BENCH=1` and run `node scripts/bench-dashboard.cjs <exe> <Cache.dem> <Dust2.dem>` per version. Pass the corresponding profile directories to `node scripts/compare-dashboard.cjs <before> <after>`.
