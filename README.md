# COPE

Watch a Counter-Strike 2 demo through a player’s eyes. COPE shows their recorded inputs, movement speed and shots directly over the replay.

![COPE over a CS2 replay on Cache, with donk facing robo, movement keys and the speed graph visible](docs/review/match/cs2-overlay.png)

**Round 7 on Cache, duel 17.** The highlighted keys show what donk pressed. The graph below them shows how he slowed down before firing. The green band marks the movement threshold for his weapon.

[Watch in CS2](#watch-in-cs2) · [Get started](#get-started) · [Guide en français](docs/demarrer.md)

## Review the same duel on the map

Drag across **Speed and shots** to rewind the duel and see where both teams were at that instant. You can use this view without launching the game.

![A duel on Cache with the map on the left and the selected fight, speed graph and shot details on the right](docs/review/match/duel.png)

## Try a match

1. Open a local `.dem` in **Library** or try the guided example. You can explore the dashboard without starting CS2.
2. Pick a player. Under **Match → Duels**, choose a row in **Sequences**. Drag either divider to give the list, chart or shot details more space. COPE remembers the layout.
3. Switch to **Utility** and select a throw. With **Autoplay** on, the map follows the grenade from release until shortly after its effect. Use **Release** or **Effect** to pause at either moment.
4. Save an encounter to **My session** to review later. For a first-person replay, see [Watch in CS2](#watch-in-cs2).

[Match review guide](docs/review.md) · [Guide en français](docs/demarrer.md) · [How COPE detects a duel](#how-a-duel-is-defined)

<details>
<summary><strong>See how a flash affected the players on Cache</strong></summary>

The selected throw in round 20 affected two opponents and no teammates. The bars show the estimated duration for each player.

![Flash trajectory, nearby players and individual flash durations](docs/review/match/utility.png)

</details>

<details>
<summary><strong>See where an equipment lead slipped away</strong></summary>

In round 4, CT started with $27,900 in equipment against $10,700 for T. T won. Select the round to see the purchases and replay the action on the map.

![Round-by-round spending, equipment balance and the winning side](docs/review/match/economy.png)

</details>

## Review several demos

Use the checkboxes in **Library** to index demos. **Progress → Find a duel** lets you type an opponent’s name and sort the results immediately. Save a search only if you want to use it again.

![Searching for kyousuke across 11 indexed demos returns 25 encounters in two matches](docs/review/match/search.png)

- **Goals** suggests a next step from recent demos. Open the examples behind a suggestion, adjust the target or create your own.
- **Compare demos** lets you group recordings, compare players and export a CSV. You can edit the groups without changing the demos used for Progress.

<details>
<summary><strong>See a practice goal based on five demos</strong></summary>

In this example, 21 of 44 eligible deaths were isolated. The suggested target is to bring the rate down from 48% to 45% or less. Review the examples before adopting it.

![Adjustable practice goals for utility, team play and movement](docs/review/match/goals.png)

</details>

## Compare first shots at the same speed

Open **Spread** from the start screen or under **Progress** during a match. Choose **AK-47** and **Shift-walk**, then clear **Walking (Shift)** without moving the slider. At 52% speed the teal curve shows walking with Shift and the white curve shows movement without Shift. Watch how the circle grows at each distance.

![AK-47 at 52% speed with Shift held, showing three target distances and both movement curves](docs/review/match/spread.png)

Try 34 firearms and the Zeus x27 across 46 configurations. Depending on the weapon, you can switch the scope, silencer, burst fire or rapid fire on and off. **Restore game values** resets your edits for the selected configuration.

At startup, COPE reads weapon values from your local CS2 installation. **Spread** shows the source and version. After an update, open **Weapon changes** to see which values changed. If the game files are missing or incomplete, COPE keeps the last valid values or uses its built-in set. Manual edits only affect the simulator.

COPE keeps a local snapshot for each patch it reads. Duels and the overlay use the demo's movement limits when a matching snapshot is available. In **Spread**, clear **Use demo values** to compare with the current version. If the original values are unavailable, COPE flags the estimate. Changes to the game's movement formula or file format may still require an app update.

Hit chances are estimates for a first shot aimed at the head of a stationary target. Shotgun percentages apply to one pellet.

## Get started

**Windows x64.** If you have a build, choose the installer for shortcuts or keep the portable executable in a permanent folder. The interface starts in English and remembers your language choice.

**From source.** Install [Node.js and npm](https://nodejs.org/en/download), open a terminal in the project folder and run

```sh
npm ci
npm start
```

For archive support in a Windows checkout, install 7-Zip in its standard location and run `npm run predist`. Run `npm run dist` to build both Windows executables. Local builds ship without an update channel. [How signed updates work](docs/update-channel.md)

### Where your files go

- Opening a local `.dem` keeps the file in place. The folder icon shows it in Explorer. If you move a folder, use the library’s missing-file search to reconnect the recordings.
- Direct HTTPS imports and extracted demos go to `%APPDATA%\duellens\imports` on Windows. The original folder name keeps existing user data accessible. COPE supports ZIP, RAR, 7z and BZ2 archives. The import size limit is 2 GB.
- COPE reads map previews and radar images from the local game installation when available. A missing preview alone does not mean the map is missing. You can still analyze the recording if CS2 cannot play the map.

## Watch in CS2

Start Steam, close CS2 and select **Launch CS2 in replay mode**. Use **Fullscreen Windowed** for the overlay. **Exit CS2 and launch it normally from Steam before online play.** COPE uses `-insecure` for the replay launch only and leaves Steam launch options unchanged.

You can close and reopen COPE during playback. COPE checks the game process, its start time, executable and console connection before reconnecting. It leaves an independently launched game alone. The Windows session file (`replay-session.bin` in the app data folder) is encrypted with Electron safeStorage. COPE removes it when CS2 exits or on the next COPE startup if the game exited while COPE was closed.

Each launch uses an available port and a fresh random 128-bit console password. COPE connects over loopback. CS2 can still listen on all network interfaces, so keep inbound console access blocked by your firewall. Processes that can read the CS2 command line can see the password. Avoid sharing launch logs or command lines.

Press Ctrl+Shift+O to toggle the overlay. It is only drawn while CS2 is the active window: minimize CS2 or switch to another app and it hides, select CS2 again and it comes back (⚙ → "Show the overlay only while CS2 is the active window" turns this off).

COPE releases the game shortcuts when another application takes focus. While editing the overlay, only the overlay commands O, H and E remain available.

| Hotkey with CS2 in the foreground | Action |
|---|---|
| Ctrl+Shift+O | show / hide overlay |
| Ctrl+Shift+→ / ← | next / previous duel (seeks the demo through the console link) |
| Ctrl+Shift+R | replay current duel |
| Ctrl+Shift+↑ / ↓ | nudge sync ±0.25 s |
| Ctrl+Shift+H | cycle overlay detail: movement and inputs → match details → status only |
| Ctrl+Shift+E | edit overlay layout (drag whole panels, reset to default; positions are saved) |

## Analyze a demo from the command line

```bash
node scripts/analyze-cli.js match.dem
node scripts/analyze-cli.js match.dem --player "name or steamid64" --json out.json
```

## Bookmarks and visible panels

In the dashboard, open **Bookmarks** to save a name and a playback speed, or use **☰ → Bookmark this moment** in the overlay menu. COPE records the current CS2 tick and spectated player. When the game was already paused as COPE started, choose a speed in the dashboard if you want to restore a specific one. An unknown speed is displayed as **Keep speed**. Open a bookmark while CS2 is playing a demo or reporting its main menu. COPE checks the recording, seeks, pauses at the bookmarked tick, and verifies the camera before presenting the player's data. CS2 needs access to its original recording and COPE needs access to the saved local demo.

Use the overlay menu to toggle **Duel**, **Stats**, **Keys**, and **Graph** independently. These choices survive a restart. When the graph is hidden, the menu moves to the status chip. The movement, detailed, and status-only presets remain available with **Ctrl+Shift+H**.

In **Duel**, expand **Upcoming** to browse later encounters by demo time, round, opponent and result. Scroll for more or collapse the list to hide future results. Use **Filters** to pick one or more opponents and outcomes. For example, select two opponents and **Lost** to see only losses against either of them. The next-duel preview follows the filters while the live card always shows the current encounter. **Clear** removes both filters. Each player keeps their selection until you open another demo.

With the CS2 console connected, click a row to jump to that player's first contact minus your configured pre-roll. A paused demo stays paused. COPE waits for the recording position before requesting the player's camera.

### Overlay frame pacing reference

For a repeatable live check on the Spirit–Nemiga Cache recording, use donk at tick 18413 (4:47), 1× speed, the detailed overlay and the same CS2 video settings. Compare overlay animation-frame intervals over ticks 18420–19040 with those over 19360–19680 after the smoke. Keep CS2 in the foreground and compare the same COPE rendering setting across runs. On the reference machine, software rendering previously sustained about 60 frames/s through both intervals.

## How the overlay stays in sync

With the CS2 console connection enabled, COPE reads the active demo filename and tick four times per second. Use the same demo filename in COPE and CS2. During a seek the overlay waits for the destination tick, or for CS2 to finish the requested jump and report its new position. A missing reply, a different file or closed playback clears the playhead. If the console uses a password, set `COPE_NETCON_PASSWORD` in the environment before launching COPE.

When CS2 reports a pause through its console, COPE immediately asks for the recording position and verifies the filename. The pause message contains a match tick on a different time scale. COPE uses the recording tick for display. If the notification is missing, the regular position checks still detect the pause. A later resume or seek cancels any pending pause confirmation.

On resume, COPE checks the recording again and starts with the last known playback speed. A short burst of position checks detects speed changes made in CS2 while paused. The overlay may briefly use the previous rate until the new movement is measurable. If the speed is unknown, it waits for movement. A pause, seek or disconnect cancels the checks.

At slow speeds the overlay uses the console tick as its reference and smooths small corrections between frames. It keeps a stable playback rate when whole-tick rounding explains the difference. Confirmed pauses, seeks, and manual offsets apply immediately. To check this on Cache, follow donk from tick 18413 at 0.25× through tick 18861. Compare successive display ticks with 16 ticks per second of wall time for this 64 Hz recording. Pause and compare the final tick to CS2.

New GSI installations use `gamestate_integration_COPE.cfg`. Existing installations keep their previous filename so CS2 sends only one stream. Both `COPE_TEST_DEMO` and the older `DUELLENS_TEST_DEMO` work for local real-demo tests.

Without the console connection, CS2's Game State Integration does not report the demo tick. While a demo plays, it does report the round number and the phase countdown (for example `live, 83.4 s left`). COPE knows from the demo when every phase ends (freeze end + round time limit, bomb plant + 40 s, next round start), so:

```
tick = phaseEndTick − phase_ends_in × 64
```

Between GSI packets, `DemoClock` (`src/core/sync.js`) extrapolates using the playback rate it measures, so `demo_timescale` and pausing are picked up automatically. The countdown only has 0.1 s resolution, which at slow timescales means a new value every 0.4 s (0.25×) or 1 s (0.1×). So the clock measures the rate from the moments the value *changes*, over a few seconds. It keeps running inside the 0.1 s bucket the countdown names instead of stepping back, and it never runs more than one bucket past the last change. The overlay then eases toward that clock at the playback rate, so corrections don't show as nudges. Seeking re-anchors the clock immediately. If the overlay is off by a fraction of a second, nudge it with Ctrl+Shift+↑/↓.

## How a duel is defined

Speed is estimated from consecutive demo ticks. A missing position or a discontinuity yields **unknown speed**. Such shots still count toward shots, hits and damage, and are excluded from movement percentages and averages. The movement limit describes horizontal speed only. Recoil, airborne spread and the exact subtick of the shot can affect where the bullet lands.

The shot log labels targets inferred from aim direction. That inference uses a cone and distance, so map geometry and visibility can affect its reliability. The match timeline also retains shots outside the detected duels.

`src/core/analyze.js`, all thresholds in `DEFAULTS`:

1. **Contacts** between the player and an enemy are collected:
   - the player's shots with the enemy inside a 12° cone of their crosshair (or that hit the enemy);
   - the enemy's shots at the player, measured the same way;
   - damage either way;
   - kills either way.
2. Contacts with the same enemy are merged into one duel while they are less than 2.5 s apart. A kill ends the duel, and duels never span rounds.
3. A duel needs the player to have shot or been hit. An enemy shooting near you alone does not count.
4. **Shot → hit**: `player_hurt` events are matched to the `weapon_fire` of the same weapon within 4 ticks. Shotgun pellets and wallbangs through several players can share one shot.
5. **Accurate speed**: horizontal speed ≤ 34% of the weapon's max speed. Scoped AWP / SCAR-20 / G3SG1 use their scoped max speed.
6. **First-shot braking** uses the 350 ms before the shot. COPE looks for a transition from above 1.5 times the movement limit to within the limit. It labels an opposite key only when a recorded press opposes measured ground movement around the deceleration. A bullet hit around the slowdown is shown separately, including when both signals occur. Missing button data is shown explicitly. These labels describe evidence available at demo-tick resolution.

## Project layout

```
src/core/        demo-loader (demoparser2 → normalized data), analyze (duels & metrics),
                 stats (COPE counters, rules, CSV), batch (all players, many demos, groups),
                 sync (GSI → tick), weapons (speed table)
src/main/        Electron main: windows, hotkeys, IPC, analysis worker thread,
                 GSI HTTP listener, netcon (CS2 telnet console) client, GSI cfg installer,
                 analysis-cache (saved analyses), foreground (is CS2 the active window?)
src/renderer/    dashboard/ (app.js player view, views.js COPE tabs) and overlay/ (plain HTML/CSS/JS,
                 no build step), shared/ charts and the spread model
test/            node:test suites (npm test)
scripts/         analyze-cli.js, preview.js (screenshots via Playwright with a mocked bridge),
                 smoke-electron.js (npm run smoke: launches the real app and clicks through it)
```

## Status and known limits

- **Tested with real recordings and local CS2 demo playback on Windows.** demoparser2's own test demo (de_mirage, 9 rounds) loads and analyzes in about 2.5 s, with key data detected. Run `COPE_TEST_DEMO=path/to/match.dem npm test` to check any demo. The opt-in live test checks playback timing. Enable the GSI checks for camera changes and bookmarks.
- Player speed is computed from the one-tick position change, not demoparser2's `velocity_X/Y`. The parser derives those from whichever ticks were requested, so they are empty or wrong for isolated ticks.
- The keys show the selected player's recorded button mask at the current demo tick. Missing samples display “Inputs unavailable”. The graph scrolls between ticks at the display refresh rate.
- The demo tickrate is assumed to be 64 (true for CS2 demos).
- Whether GSI sends `phase_countdowns` during demo playback, and the `spec_player` / `demo_gototick` console behaviour, follow the documented commands. If sync never locks, the overlay chip shows "Waiting for CS2" and the dashboard still works on its own.
- Only Windows is a realistic target for watching CS2 with the overlay. The dashboard runs anywhere Electron does.
- Auto-hide finds the active window with a hidden PowerShell helper on Windows (no install needed) and `xprop` on Linux. The Windows helper releases game shortcuts on focus changes. If it can't run, the overlay simply stays visible.

## Localization and integration tests

Keep application logic and comments in English. Use English source phrases as keys for new messages in `src/i18n/messages.js`. Use `Messages.local` for text created in dashboard and canvas code, and `Messages.text` with the chosen language for native dialogs. The existing `src/renderer/shared/locale.js` handles static markup, dynamic labels and legacy translations in both windows. Keep user-supplied names and file paths outside translation keys.

Run `node --test test/locale.test.js` for catalog checks. The Electron tests below use temporary profiles. Set `COPE_PACKAGED` to the unpacked executable to test a built copy.

- `node test/compare.cjs` uses `COPE_CACHE_DEMO` and `NUKE_DEMO` for the Spirit–Nemiga Cache and Nuke recordings. It checks group membership, both player curves, CSV export, language changes and restoration. Optionally point `COPE_TEST_CACHE` at a populated analysis cache.
- `node test/live-replay.cjs` launches a real CS2 replay only when `COPE_LIVE_REPLAY=1`. Set `COPE_TEST_DEMO` to the Spirit–Nemiga Cache recording. Start Steam and close CS2 before running. The check pauses the replay, seeks to donk’s duel 17, compares the dashboard and CS2 ticks and measures playback at quarter speed. It leaves the game paused. Exit CS2 before starting online play.
- Add `COPE_LIVE_GSI=1` to verify camera changes and bookmark restoration with the existing COPE game state integration on port 3555. The test does not write to the game's configuration.
- Add `COPE_LIVE_SHORTCUTS=1` to exercise all eight Windows shortcuts, overlay editing and word selection after Alt+Tab. Keep the desktop available for the test. It sends key combinations to the local replay, the overlay editor and a temporary text box, and checks the foreground process before sending input.
