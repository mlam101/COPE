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
| **Overlay** | A transparent, click-through window drawn over CS2 while you watch the demo. It shows the live duel card (shots appear as they are fired), match stats, a wide movement HUD in the lower part of the screen (graph on the left, speed on the right), and a separate, see-through keys panel. Each duel's data starts 5 s before first contact, and jumping to a duel lands 4 s before contact so you see the run-up. The HUD runs all the time, in and out of duels: weapon limit, ACCURATE / MOVING with how far over or under, a 4-second tick graph with every shot placed on the speed line, a red ▼ wherever an enemy bullet hit you (with the speed it knocked off shaded when it slowed you down, i.e. tagging), and playback controls. Every box, and the status chip, can be dragged by its ⠿ handle at any time; double-click a handle, or use *Reset to default* (⚙ or edit mode), to put boxes back. |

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
| Ctrl+Shift+H | cycle overlay detail: full → duel + speed → off |
| Ctrl+Shift+E | edit overlay layout (drag whole panels, reset to default; positions are saved) |


Headless use:

```bash
node scripts/analyze-cli.js match.dem
node scripts/analyze-cli.js match.dem --player "name or steamid64" --json out.json
```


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
- Key presses come from the demo's `buttons` field (or the `usercmd_*` fields). Demos without them fall back to keys inferred from movement.
- The demo tickrate is assumed to be 64 (true for CS2 demos).
- Whether GSI sends `phase_countdowns` during demo playback, and the `spec_player` / `demo_gototick` console behaviour, follow the documented commands. If sync never locks, the overlay chip shows "Waiting for CS2" and the dashboard still works on its own.
- Only Windows is a realistic target for watching CS2 with the overlay. The dashboard runs anywhere Electron does.
- Auto-hide finds the active window with a hidden PowerShell helper on Windows (no install needed) and `xprop` on Linux. The Linux path is tested with a real window manager; the Windows helper is not tested on Windows yet. If it can't run, the overlay simply stays visible.



![all players](docs/all-players.png)
![groups](docs/groups.png)
![spread lab](docs/spread-lab.png)
![overlay HUD](docs/overlay-hud.png)
