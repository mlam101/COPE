![DuelLens](docs/duellens/profil/banniere.png)

# DuelLens for Counter-Strike 2

DuelLens reads a Counter-Strike 2 demo (`.dem`), identifies likely duels for a chosen player, and shows for each one:

- **Movement speed** on every tick of the fight, against the weapon's accurate-speed limit (34% of max speed).
- **Every shot**: hit, headshot or miss, damage, hitgroup, speed when fired, stance (crouch, scoped, airborne, flashed), spray index, and crosshair error to the enemy's head.
- **Accuracy**: per duel, per weapon, first-shot accuracy, and accuracy at accurate speed vs. while moving.
- **Kills and outcome**: won, lost, traded, or no kill (enemy killed by a teammate, or player died to someone else), with headshot / wallbang / through-smoke / blind / noscope flags, opening duels and trades.
- **Counter-strafing**: whether the first shot came after a counter-strafe, from standing still, or on the move, plus the stop time.
- **Duel timing**: who shot first, time to damage, time to kill.

The speed graph uses consecutive demo positions. At the shot itself, version 0.4.18 also reads [shotreport 1.17.3](vendor/shotreport/README.md) measurements. The horizontal speed check (`withinLimit`) and shot verdict (`verdict`, `shotAccurate`) are separate. A player can be under the speed limit while recovering from landing or zooming. A ready shot can still miss due to aim, spread or recoil.

The bundled helper reads the local demo offline. If unavailable, or if a shot cannot be matched, DuelLens retains the local movement analysis. A shot without a verdict is excluded from readiness rates. A shot without a reliable speed still counts toward shots, hits and damage but is excluded from movement percentages and averages. The first analysis after an engine update refreshes cached results.

In 0.4.19, grounded burst openers with a stable stance and a usable weapon penalty get a separate recovery estimate. The local rule compares excess over the stance and mode baseline to 10% of one standard shot's added inaccuracy. This coaching threshold is fixed for the weapon and mode. The estimated wait assumes no further shot, change of stance or mode. The original classification stays in `officialVerdict`, and the shot log displays both when they differ.

Run `node scripts/check-recovery.cjs match.dem > recovery.json` after building the helper to compare the estimated decay with recorded penalty samples from a second parser. Each test uses up to one uninterrupted second before a burst opener. A null observed time means the segment ended before the threshold was reached. Such cases cannot measure timing error.

The shot log labels targets inferred from aim direction. That inference uses a cone and distance, so map geometry and visibility can affect its reliability. The match timeline also retains shots outside the detected duels.

In 0.4.20, open **Shot review** to replay burst openers, narrow the list by cause, or add one clip per duel to your training session. The summary compares the same player across up to five previously opened demos. **Killer POV** returns to the original player at the start of the clip, paused. The optional **TrueView** setting takes effect on the next DuelLens launch of CS2. It estimates the display offset from recorded commands where available. **Recording mode** hides interactive HUD controls. Use the dashboard to restore them. See the [French guide](docs/demarrer.md#revoir-les-tirs-avec-la-version-0420).

It has two surfaces:

| | |
|---|---|
| **Dashboard** | Tabs for player duels, all players, many demos & groups, and a spread lab. KPI tiles, sortable and filterable duel list, a detail view per duel (speed chart with shots, top-down positions, shot log), accuracy by movement speed, duels by round, and per-weapon stats. |
| **Overlay** | A transparent movement HUD over CS2. The graph shows speed, shots, hits taken, recorded keys and estimated recovery and aim punch delays. Scroll to adjust the time span from 0.25 to 10 seconds (default 4). The speed readout includes the current weapon threshold. Playback controls sit above the graph. Use Ctrl+Shift+H for duel and match details. Drag a panel by its handle or double-click the handle to reset its position. |

![dashboard](docs/dashboard.png)
![overlay](docs/overlay.png)

*(Screenshots are rendered from a generated test match, not a real one.)*

## Review shot timing

In **Duels**, open the weapon accuracy view. By default the charts show confirmed stabilized shots. Switch on comparison to see where all measured shots cluster. The speed curve changes color at 34% of maximum speed with the weapon. The timing curve changes color when the player crosses the movement threshold. Shots without an observed crossing still count in the speed chart.

**Cumulative** counts outward from the threshold within each group. Click a shot to review it or drag over a range to compare several. The [0.4.24 performance report](docs/performance-0.4.24.md) covers cold imports, saved matches and chart navigation.

![DuelLens showing speed and timing for donk on Dust2](docs/review/match/dust2-curves.png)

## Quick start

**Windows x64** · Choose the DuelLens installer for desktop and Start menu shortcuts, or keep the portable executable in a permanent folder. Both include the runtime. See the [French installation and first-use guide](docs/demarrer.md).

**From source** · Install [Node.js and npm](https://nodejs.org/en/download). Add Go 1.27 or newer to your PATH to build the shot analysis helper. Windows packages already include the helper.

Open a terminal in the project directory and run

```bash
npm install
npm run build:engine
npm start
```

Run `npm run dist` on Windows to build both x64 executables locally in `dist/`. The first build requires 7-Zip in `%ProgramFiles%\7-Zip` to extract verified archive tools. For archive support in a source checkout, run `npm run predist` once. The Windows builds bundle these tools. Publishing and update checks are disabled in local builds. See [release channel setup](docs/update-channel.md).

Try the guided sample on the home screen without a demo or CS2. The library detects local demos and accepts ZIP, RAR, 7z and BZ2 archives on Windows, plus direct public HTTPS download links up to 2 GB. Switch between FR and EN in the toolbar. Settings include simplified and expert views, high contrast, font scaling and reduced motion.

1. Drop a `.dem` file on the window, then pick a player. Press Ctrl+L to return to the library. You can reopen an analysis at the last inspected duel, star it, or enable automatic startup restore. Keep the original file available. The analysis is refreshed when the demo or analysis code changes.
2. On Windows, open Steam, close CS2 and click **Lancer CS2 en mode replay** from Duels. DuelLens starts CS2 with the selected local demo and enables the overlay. To switch recordings, open another demo and click **Replay connecté · Ouvrir la démo**.
3. Use Fullscreen Windowed in CS2. **Exit CS2 and launch it normally from Steam before online play.** Replay mode uses `-insecure` for this launch only and leaves Steam launch options unchanged.

You can close and reopen DuelLens during playback. DuelLens checks the game process, its start time, executable and console connection before reconnecting. It leaves an independently launched game alone. The Windows session file (`replay-session.bin` in the app data folder) is encrypted with Electron safeStorage. DuelLens removes it when CS2 exits or on the next DuelLens startup if the game exited while DuelLens was closed.

Each launch uses an available port and a fresh random 128-bit console password. DuelLens connects over loopback. CS2 can still listen on all network interfaces, so keep inbound console access blocked by your firewall. Processes that can read the CS2 command line can see the password. Avoid sharing launch logs or command lines.

Press Ctrl+Shift+O to toggle the overlay. It is only drawn while CS2 is the active window: minimize CS2 or switch to another app and it hides, select CS2 again and it comes back (⚙ → "Show the overlay only while CS2 is the active window" turns this off).

DuelLens releases the game shortcuts when another application takes focus. While editing the overlay, only the overlay commands O, H and E remain available.

| Hotkey with CS2 in the foreground | Action |
|---|---|
| Ctrl+Shift+O | show / hide overlay |
| Ctrl+Shift+→ / ← | next / previous duel (seeks the demo through the console link) |
| Ctrl+Shift+R | replay current duel |
| Ctrl+Shift+↑ / ↓ | nudge sync ±0.25 s |
| Ctrl+Shift+H | cycle overlay detail: movement and inputs → match details → status only |
| Ctrl+Shift+E | edit overlay layout (drag whole panels, reset to default; positions are saved) |


Headless use:

```bash
node scripts/analyze-cli.js match.dem
node scripts/analyze-cli.js match.dem --player "name or steamid64" --json out.json
```


## Bookmarks and visible panels

In the dashboard, open **Bookmarks** to save a name and a playback speed, or use **☰ → Bookmark this moment** when the optional panel menu is installed. DuelLens records the current CS2 tick and spectated player. When the game was already paused as DuelLens started, choose a speed in the dashboard if you want to restore a specific one. An unknown speed is displayed as **Keep speed**. Open a bookmark while CS2 is playing a demo or reporting its main menu. DuelLens checks the recording, seeks, pauses at the bookmarked tick, and verifies the camera before presenting the player's data. CS2 needs access to its original recording and DuelLens needs access to the saved local demo.

Use the overlay menu to toggle **Duel**, **Stats**, **Keys**, and **Graph** independently. These choices survive a restart. When the graph is hidden, the menu moves to the status chip. The movement, detailed, and status-only presets remain available with **Ctrl+Shift+H**.

In **Duel**, expand **Upcoming** to browse later encounters by demo time, round, opponent and result. Scroll for more or collapse the list to hide future results. Use **Filters** to pick one or more opponents and outcomes. For example, select two opponents and **Lost** to see only losses against either of them. The next-duel preview follows the filters while the live card always shows the current encounter. **Clear** removes both filters. Each player keeps their selection until you open another demo.

With the CS2 console connected, click a row to jump to that player's first contact minus your configured pre-roll. A paused demo stays paused. DuelLens waits for the recording position before requesting the player's camera.

### Overlay frame pacing reference

For a repeatable live check on the Spirit–Nemiga Cache recording, use donk at tick 18413 (4:47), 1× speed, the detailed overlay and the same CS2 video settings. Compare overlay animation-frame intervals over ticks 18420–19040 with those over 19360–19680 after the smoke. Keep CS2 in the foreground and compare the same DuelLens rendering setting across runs. On the reference machine, software rendering previously sustained about 60 frames/s through both intervals.

## How the overlay stays in sync

With the CS2 console connection enabled, DuelLens reads the active demo filename and tick four times per second. Use the same demo filename in DuelLens and CS2. During a seek the overlay waits for the destination tick, or for CS2 to finish the requested jump and report its new position. A missing reply, a different file or closed playback clears the playhead. If the console uses a password, set `COPE_NETCON_PASSWORD` in the environment before launching DuelLens.

When CS2 reports a pause through its console, DuelLens immediately asks for the recording position and verifies the filename. The pause message contains a match tick on a different time scale. DuelLens uses the recording tick for display. If the notification is missing, the regular position checks still detect the pause. A later resume or seek cancels any pending pause confirmation.

On resume, DuelLens checks the recording again and starts with the last known playback speed. A short burst of position checks detects speed changes made in CS2 while paused. The overlay may briefly use the previous rate until the new movement is measurable. If the speed is unknown, it waits for movement. A pause, seek or disconnect cancels the checks.

At slow speeds the overlay uses the console tick as its reference and smooths small corrections between frames. It keeps a stable playback rate when whole-tick rounding explains the difference. Confirmed pauses, seeks, and manual offsets apply immediately. To check this on Cache, follow donk from tick 18413 at 0.25× through tick 18861. Compare successive display ticks with 16 ticks per second of wall time for this 64 Hz recording. Pause and compare the final tick to CS2.

New GSI installations use `gamestate_integration_duellens.cfg`. Existing installations keep their previous filename so CS2 sends only one stream. Both `COPE_TEST_DEMO` and the older `DUELLENS_TEST_DEMO` work for local real-demo tests.

Without the console connection, CS2's Game State Integration does not report the demo tick. While a demo plays, it does report the round number and the phase countdown (for example `live, 83.4 s left`). DuelLens knows from the demo when every phase ends (freeze end + round time limit, bomb plant + 40 s, next round start), so:

```
tick = phaseEndTick − phase_ends_in × 64
```

Between GSI packets, `DemoClock` (`src/core/sync.js`) extrapolates using the playback rate it measures, so `demo_timescale` and pausing are picked up automatically. The countdown only has 0.1 s resolution, which at slow timescales means a new value every 0.4 s (0.25×) or 1 s (0.1×). So the clock measures the rate from the moments the value *changes*, over a few seconds. It keeps running inside the 0.1 s bucket the countdown names instead of stepping back, and it never runs more than one bucket past the last change. The overlay then eases toward that clock at the playback rate, so corrections don't show as nudges. Seeking re-anchors the clock immediately. If the overlay is off by a fraction of a second, nudge it with Ctrl+Shift+↑/↓.

## How a duel is defined

`src/core/analyze.js`, all thresholds in `DEFAULTS`:

1. **Contacts** between the player and an enemy are collected:
   - the player's shots with the enemy inside a 12° cone of their crosshair (or that hit the enemy);
   - the enemy's shots at the player, measured the same way;
   - damage either way;
   - kills either way.
2. Contacts with the same enemy are merged into one duel while they are less than 2.5 s apart. A kill ends the duel, and duels never span rounds.
3. A duel needs the player to have shot or been hit. An enemy shooting near you alone does not count.
4. **Shot → hit** uses the most recent matching shot from the same weapon family at or before each enemy damage event, up to 4 ticks earlier. Shotgun pellets and wallbangs through several players can share one shot.
5. **Accurate speed**: horizontal speed ≤ 34% of the weapon's max speed. Scoped AWP / SCAR-20 / G3SG1 use their scoped max speed.
6. **First-shot braking** uses the 350 ms before the shot. DuelLens looks for a transition from above 1.5 times the movement limit to within the limit. It labels an opposite key only when a recorded press opposes measured ground movement around the deceleration. A bullet hit around the slowdown is shown separately, including when both signals occur. Missing button data is shown explicitly. These labels describe evidence available at demo-tick resolution.

## Project layout

```
src/core/        demo-loader (demoparser2 → normalized data), analyze (duels & metrics),
                 stats (DuelLens counters, rules, CSV), batch (all players, many demos, groups),
                 sync (GSI → tick), weapons (speed table)
src/main/        Electron main: windows, hotkeys, IPC, analysis worker thread,
                 GSI HTTP listener, netcon (CS2 telnet console) client, GSI cfg installer,
                 analysis-cache (saved analyses), foreground (is CS2 the active window?)
src/renderer/    dashboard/ (app.js player view, views.js DuelLens tabs) and overlay/ (plain HTML/CSS/JS,
                 no build step), shared/ charts and the spread model
test/            node:test suites (npm test)
scripts/         analyze-cli.js, preview.js (screenshots via Playwright with a mocked bridge),
                 smoke-electron.js (npm run smoke: launches the real app and clicks through it)
```

## Spread lab

**Steady movement** limits speed to 34% when crouch-walking and 52% while walking with Shift. The first-shot estimate separates stance, movement and intrinsic spread. With an AK-47 at 215 u/s, switching from 39% with Shift to crouch caps the simulation at 73.1 u/s.

**Shift to crouch** lets you scrub a hypothetical transition. It interpolates speed and stance linearly. Releasing Shift selects the running curve after the first frame. The animation uses a normalized progression and makes no prediction about how many ticks braking takes.

**Demo shots** compares the movement component alone during live rounds. A direct measurement requires the extra movement field in the CS2 firing event. Otherwise the shot engine reconstructs the component from recorded inaccuracy and the weapon penalty. The chart retains signed residuals and full sample precision. Its median absolute error covers the current selection. The stable posture filter requires a consistent, fully standing or fully crouched state across the two samples. It does not imply constant velocity.

Near 34%, small differences between sampled and actual firing speed can produce large prediction errors. Use the zoom and the individual shot selector to inspect these cases. Historical weapon values may be missing, and changing a weapon parameter updates the prediction only.

Run `node test/spread-dust2.cjs path/to/furia-vs-spirit-m2-dust2.dem` to exercise all three views in Electron. Set `COPE_SCREENSHOTS` to a directory to save the views.

## Status and known limits

- **Tested with real recordings and local CS2 demo playback on Windows.** demoparser2's own test demo (de_mirage, 9 rounds) loads and analyzes in about 2.5 s, with key data detected. Run `COPE_TEST_DEMO=path/to/match.dem npm test` to check any demo. The opt-in live test checks the console playback clock. GSI camera confirmation is covered separately with simulated events.
- Player speed is computed from the one-tick position change, not demoparser2's `velocity_X/Y`. The parser derives those from whichever ticks were requested, so they are empty or wrong for isolated ticks.
- The keys show the selected player's recorded button mask at the current demo tick. Missing samples display “Inputs unavailable”. The graph scrolls between ticks at the display refresh rate.
- The demo tickrate is assumed to be 64 (true for CS2 demos).
- Whether GSI sends `phase_countdowns` during demo playback, and the `spec_player` / `demo_gototick` console behaviour, follow the documented commands. If sync never locks, the overlay chip shows "Waiting for CS2" and the dashboard still works on its own.
- Only Windows is a realistic target for watching CS2 with the overlay. The dashboard runs anywhere Electron does.
- Auto-hide finds the active window with a hidden PowerShell helper on Windows (no install needed) and `xprop` on Linux. The Linux path is tested with a real window manager; the Windows helper is not tested on Windows yet. If it can't run, the overlay simply stays visible.



![all players](docs/all-players.png)
![groups](docs/groups.png)
![spread lab](docs/spread-lab.png)
![overlay HUD](docs/overlay-hud.png)

### Localization and integration tests

Keep application logic and comments in English. Use English source phrases as keys for new messages in `src/i18n/messages.js`. Use `Messages.local` for text created in dashboard and canvas code, and `Messages.text` with the chosen language for native dialogs. The existing `src/renderer/shared/locale.js` handles static markup, dynamic labels and legacy translations in both windows. Keep user-supplied names and file paths outside translation keys.

Run `node --test test/locale.test.js` for catalog checks. The Electron tests below use temporary profiles. Set `COPE_PACKAGED` to the unpacked executable to test a built copy.

- `node test/compare.cjs` uses `COPE_CACHE_DEMO` and `NUKE_DEMO` for the Spirit–Nemiga Cache and Nuke recordings. It checks group membership, both player curves, CSV export, language changes and restoration. Optionally point `COPE_TEST_CACHE` at a populated analysis cache.
- `node test/live-replay.cjs` launches a real CS2 replay only when `COPE_LIVE_REPLAY=1`. Set `COPE_TEST_DEMO` to the Spirit–Nemiga Cache recording. Start Steam and close CS2 before running. The check pauses the replay, seeks to donk’s duel 17, compares the dashboard and CS2 ticks and measures playback at quarter speed. It leaves the game paused. Exit CS2 before starting online play.
- Add `COPE_LIVE_GSI=1` to verify camera changes and bookmark restoration with the existing DuelLens game state integration on port 3555. The test does not write to the game's configuration.
- Add `COPE_LIVE_SHORTCUTS=1` to exercise all eight Windows shortcuts, overlay editing and word selection after Alt+Tab. Keep the desktop available for the test. It sends key combinations to the local replay, the overlay editor and a temporary text box, and checks the foreground process before sending input.
