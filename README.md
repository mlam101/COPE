# COPE: CS2 duel analyzer and in-game overlay

COPE reads a Counter-Strike 2 demo (`.dem`), identifies likely duels for a chosen player, and shows for each one:

- **Movement speed** on every tick of the fight, against the weapon's accurate-speed limit (34% of max speed).
- **Every shot**: hit, headshot or miss, damage, hitgroup, speed when fired, stance (crouch, scoped, airborne, flashed), spray index, and crosshair error to the enemy's head.
- **Accuracy**: per duel, per weapon, first-shot accuracy, and accuracy at accurate speed vs. while moving.
- **Kills and outcome**: won, lost, traded, or no kill (enemy killed by a teammate, or player died to someone else), with headshot / wallbang / through-smoke / blind / noscope flags, opening duels and trades.
- **Counter-strafing**: whether the first shot came after a counter-strafe, from standing still, or on the move, plus the stop time.
- **Duel timing**: who shot first, time to damage, time to kill.

Speed is estimated from consecutive demo ticks. A missing position or a discontinuity yields **unknown speed**. Such shots still count toward shots, hits and damage, and are excluded from movement percentages and averages. The movement limit describes horizontal speed only. Recoil, airborne spread and the exact subtick of the shot can affect where the bullet lands.

The shot log labels targets inferred from aim direction. That inference uses a cone and distance, so map geometry and visibility can affect its reliability. The match timeline also retains shots outside the detected duels.

It has two surfaces:

| | |
|---|---|
| **Dashboard** | Tabs for player duels, all players, many demos & groups, and a spread lab. KPI tiles, sortable and filterable duel list, a detail view per duel (speed chart with shots, top-down positions, shot log), accuracy by movement speed, duels by round, and per-weapon stats. |
| **Overlay** | A transparent movement HUD over CS2. The keyboard shows recorded inputs, and the graph shows four seconds of speed, shots and hits taken. The speed readout includes the current weapon threshold. Playback controls sit above the graph. Use Ctrl+Shift+H for duel and match details. Drag a panel by its handle or double-click the handle to reset its position. |

![dashboard](docs/dashboard.png)
![overlay](docs/overlay.png)

*(Screenshots are rendered from a generated test match, not a real one.)*

## Quick start

Make sure nodejs and npm is installed. If not, install it from [nodejs](https://nodejs.org/en/download).

Extract files into any folder, for example C://Users/User/
Open terminal in COPE folder.

```bash
cd C://Users/User/COPE
```
Then run:

```bash
npm install
npm start
```

1. Open demo: drop a `.dem` file on the window, then pick a player. Analyses are saved, so a demo you open again (also after restarting COPE) opens instantly; the start screen lists recent demos. Saved results are dropped automatically when the demo file or the analysis code changes, and ⚙ → Saved analyses → Clear removes them all.
2. Add `-netconport 2121` to CS2's launch options (optional). This lets COPE jump the demo to a duel.
3. Set CS2 to Fullscreen Windowed.
4. type playdemo "name" to launch demo in CS2, making sure it is in "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo".

Press Ctrl+Shift+O to enable overlay. It is only drawn while CS2 is the active window: minimize CS2 or switch to another app and it hides, select CS2 again and it comes back (⚙ → "Show the overlay only while CS2 is the active window" turns this off).

| Hotkey (global) | |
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

In the dashboard, open **Bookmarks** to save a name and a playback speed, or use **☰ → Bookmark this moment** when the optional panel menu is installed. COPE records the current CS2 tick and spectated player. When the game was already paused as COPE started, choose a speed in the dashboard if you want to restore a specific one. An unknown speed is displayed as **Keep speed**. Open a bookmark while CS2 is playing a demo or reporting its main menu. COPE checks the recording, seeks, pauses at the bookmarked tick, and verifies the camera before presenting the player's data. CS2 needs access to its original recording and COPE needs access to the saved local demo.

Use the overlay menu to toggle **Duel**, **Stats**, **Keys**, and **Graph** independently. These choices survive a restart. When the graph is hidden, the menu moves to the status chip. The movement, detailed, and status-only presets remain available with **Ctrl+Shift+H**.

In **Duel**, expand **Upcoming** to browse later encounters by demo time, round, opponent and result. Scroll for more or collapse the list to hide future results. The first-shot symbol and ratio show how many shots were on the ground within COPE's speed limit. Hover over a row to see the sequence, first-shot timing and hits on that opponent.

Use **Filters** to pick one or more opponents and results, then narrow the list by movement. For example, choose **Lost** and **All shots in** to find losses where every shot was within the movement window. The next-duel preview follows the filters while the live card always shows the current encounter. **Clear** removes all filters. Each player keeps their selection until you open another demo. See the [symbol guide and Cache examples](docs/upcoming-duels.md).

With the CS2 console connected, click a row to jump to that player's first contact minus your configured pre-roll. A paused demo stays paused. COPE waits for the recording position before requesting the player's camera.

### Overlay frame pacing reference

For a repeatable live check on the Spirit–Nemiga Cache recording, use donk at tick 18413 (4:47), 1× speed, the detailed overlay and the same CS2 video settings. Compare overlay animation-frame intervals over ticks 18420–19040 with those over 19360–19680 after the smoke. Keep CS2 in the foreground and compare the same COPE rendering setting across runs. On the reference machine, software rendering previously sustained about 60 frames/s through both intervals.

## How the overlay stays in sync

With the CS2 console connection enabled, COPE reads the active demo filename and tick four times per second. Use the same demo filename in COPE and CS2. During a seek the overlay waits for the destination tick, or for CS2 to finish the requested jump and report its new position. A missing reply, a different file or closed playback clears the playhead. If the console uses a password, set `COPE_NETCON_PASSWORD` in the environment before launching COPE.

Without the console connection, CS2's Game State Integration does not report the demo tick. While a demo plays, it does report the round number and the phase countdown (for example `live, 83.4 s left`). COPE knows from the demo when every phase ends (freeze end + round time limit, bomb plant + 40 s, next round start), so:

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

- **Tested on one real demo, not yet against a live CS2 client.** demoparser2's own test demo (de_mirage, 9 rounds) loads and analyzes in about 2.5 s, with key data detected. Run `DUELLENS_TEST_DEMO=path/to/match.dem npm test` to check any demo. The GSI listener and console client are tested against local fakes only.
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
