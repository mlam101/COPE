# Windows x64 demo parser

The bundled Node-API module reads SourceTV recordings directly in DuelLens. It uses the MIT-licensed [demoparser source](https://github.com/LaihoE/demoparser/tree/0f587c692e781d9aa4244660025c62d70e86d045) and [CS2 protobuf definitions](https://github.com/SteamDatabase/GameTracking-CS2/tree/02649c8c6f7520efc20baa3c4fb4588cf8668e60/Protobufs). Both revisions matter when decoding newer matches.

To rebuild on Windows x64, check out demoparser at the linked revision. Check out GameTracking-CS2 at the linked revision inside `src/csgoproto/GameTracking-CS2` before building. Apply the adjacent `sequential-fallback.patch` to the demoparser checkout with `git apply`. This lets the reader replay the packet history sequentially when decoding a parallel chunk fails. Set `PROTOC` and `PROTOC_INCLUDE` to the executable and include directory from protoc 23.4. Run `cargo build --manifest-path src/node/Cargo.toml --release` using Rust 1.82 and the MSVC toolchain. Copy `src/node/target/release/laihoe_demoparser2.dll` here as `demoparser2.win32-x64-msvc.node`.

The shipped binary has SHA-256 `33ac0adea5eb7ff322ddf102293cdf38d3ed4b003eede1abec58433529f08985`.
