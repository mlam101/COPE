# Windows x64 demo parser

The bundled Node-API module reads SourceTV recordings directly in DuelLens. It uses the MIT-licensed [demoparser source](https://github.com/LaihoE/demoparser/tree/0f587c692e781d9aa4244660025c62d70e86d045) and [CS2 protobuf definitions](https://github.com/SteamDatabase/GameTracking-CS2/tree/02649c8c6f7520efc20baa3c4fb4588cf8668e60/Protobufs). Both revisions matter when decoding newer matches.

## Reader changes

Apply all four patches in order. `sequential-fallback.patch` replays from the start when a parallel packet range fails. `column-alignment.patch` checks the lengths of tick and property columns in each range and in the merged output, including per-player data. A mismatch enters the existing replay path. A mismatch during sequential replay becomes a Node-API error (`MisalignedColumn`) with the property ID and row counts. Set `CS2_PROF=1` to see why replay was selected.

The collector in this revision already applies the requested tick set before emitting rows. Selecting the same rows again was expensive and could use a tick index beyond a shorter column. The patch also transfers ownership of the tick table into the Node serializer instead of cloning it. Recheck the collector before rebasing this patch on a different revision.

The third patch, `column-transfer.patch`, exposes an optional `parseColumns` API alongside the original `parseTicks`. The new API groups by player and uses Float64 arrays with NaN for missing cells. String and 64-bit values use dictionary indices. The reader retries a single failed packet range once with a fresh parser. A second failure, a second bad range or an invalid merge still triggers full sequential replay. Set `CS2_PROF=1` to distinguish range retries from full replays.

`reader-recovery.patch` replaces the two small player maps used during packet decoding with sorted vectors. Entity and user ID order, replacement and removal semantics stay the same. The desktop process can also replay one interrupted open in a fresh utility process before a header has been published.

## Rebuild on Windows x64

1. Check out the linked demoparser revision with LF line endings (`git -c core.autocrlf=false clone`). Check out the linked GameTracking-CS2 revision inside `src/csgoproto/GameTracking-CS2`.
2. From the demoparser root, run `git apply <path-to>/sequential-fallback.patch`, then `git apply <path-to>/column-alignment.patch`, then `git apply <path-to>/column-transfer.patch`, then `git apply <path-to>/reader-recovery.patch`.
3. Set `PROTOC` and `PROTOC_INCLUDE` to the executable and include directory from protoc 23.4. Use Rust 1.82 and the MSVC toolchain. Run `cargo build --manifest-path src/node/Cargo.toml --release`. Cargo removes the unused bitter dependency from the upstream Node lockfile.
4. To run the regression tests in a disposable checkout, copy the resolved `src/node/Cargo.lock` to `src/parser/Cargo.lock`, then run `cargo test --manifest-path src/parser/Cargo.toml --lib parse_demo::`. Repeat with filters `player_table_tracks` and `entity_handle::`. Keep the upstream `test_demo.dem` fixture.
5. Copy `src/node/target/release/laihoe_demoparser2.dll` here as `demoparser2.win32-x64-msvc.node`.

The shipped 0.4.28 binary has SHA-256 `c13972171e2cea1d8f4f57e8d1b70f85c585210cd1550986917fe0180b3ad491`.
