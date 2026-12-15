# Checking fast movement on Cache

On 14 December 2026 the real-demo test failed on `prod` at `38eca30` with `timeline speeds <= 400`. The test selects the first player with more than 20 recorded shots. In this recording that player is magixx.

| Spirit–Nemiga on Cache | Result |
|---|---:|
| Recording tick rate | 64 Hz |
| First and last ticks over 400 u/s | 36,338–36,388 |
| Samples over 400 u/s | 51 |
| Airborne in both reads | 51/51 |
| Matching the recorded horizontal displacement | 51/51 |
| Peak horizontal speed | 512 u/s |

The timeline stores rounded horizontal speed. For each sample over 400 u/s, read the player's X and Y coordinates again at ticks `t - 1` and `t`. Multiply the horizontal distance by the recording tick rate and round to the nearest integer. At 64 Hz, a displacement of 8 horizontal units in one tick gives 512 u/s.

The test accepts a sample over 400 u/s only if both reads indicate airborne movement and the calculated speed matches. It rejects missing coordinates, malformed speeds and values above the loader's 600 u/s limit. A null speed remains unknown. The separate assertion about speed at the instant of a shot is unchanged.

## Reproduce

Use the Windows x64 build and `spirit-vs-nemiga-m1-cache.dem` with SHA-256 `C91DED48D3F0789AA6007005281982A4E3A1985B435767D724362F10C8D1C722`. From the repository root, adjust the recording path and run the following in PowerShell.

```powershell
npm ci
$env:DUELLENS_TEST_DEMO = (Resolve-Path '.\spirit-vs-nemiga-m1-cache.dem').Path
node --test --test-name-pattern='ordinary and unknown|fast timeline|real demo: key data' test/real-demo.test.js
```

All three focused checks passed. The real-demo test prints the player, sample count, first and last ticks and peak speed. The two synthetic checks also run without a recording. The player name and tick range are observations from this demo and are not required for other recordings.
