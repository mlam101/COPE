# CS2 shot analysis

Vendored from [kauffinger/cs-demo-ui, tools/shotreport, v1.17.3](https://github.com/kauffinger/cs-demo-ui/tree/39fff700f0d46619a9466278594c6923bd66a5e0/tools/shotreport), under the MIT license. See LICENSE and THIRD-PARTY-NOTICES.md.

The upstream scoring functions and CSV interface are unchanged. The local entry in main.go and duellens.go expose selected fields as JSON on stdout for one CS2 recording, including the unrounded speed comparison. Build with Go 1.27 or newer via `npm run build:engine` from the application root. Run the module tests here with `go test ./...`. The Windows releases include the resulting binary. No runtime download is needed.

After updating this module, review the protocol and notices, bump the version in src/core/shot-engine.js to invalidate cached results, and compare the packaged app against unmodified upstream CSV exports.

The local changes in collect.go and analyze.go retain whether the duck amount was stable at the shot. For suitable burst openers, duellens.go also exports the baseline, standard shot cost, isolated penalty, recoil and timing parameters. The application calculates the local wait and verdict in src/core/shot-engine.js. The upstream verdict is preserved.
