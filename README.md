# DuelLens: CS2 duel analyzer and in-game overlay

DuelLens reads a Counter-Strike 2 demo (`.dem`), finds **every duel** a chosen player took, and shows for each one:

- **Movement speed** on every tick of the fight, against the weapon's accurate-speed limit (34% of max speed).
- **Every shot**: hit, headshot or miss, damage, hitgroup, speed when fired, stance (crouch, scoped, airborne, flashed), spray index, and crosshair error to the enemy's head.
- **Accuracy**: per duel, per weapon, first-shot accuracy, and accuracy at accurate speed vs. while moving.
- **Kills and outcome**: won, lost, traded, or no kill (enemy killed by a teammate, or player died to someone else), with headshot / wallbang / through-smoke / blind / noscope flags, opening duels and trades.
- **Counter-strafing**: whether the first shot came after a counter-strafe, from standing still, or on the move, plus the stop time.
- **Duel timing**: who shot first, time to damage, time to kill.

It has two surfaces:

| | |
|---|---|
| **Dashboard** | KPI tiles, sortable and filterable duel list, a detail view per duel (speed chart with shots, top-down positions, shot log), accuracy by movement speed, duels by round, and per-weapon stats. |
| **Overlay** | A transparent, click-through window drawn over CS2 while you watch the demo. It shows the live duel card (shots appear as they are fired), a speed gauge with an ACCURATE / MOVING / STOPPED state, a 3-second speed sparkline with shot markers, match stats, and a duel timeline with a playhead. |

![dashboard](docs/dashboard.png)
![overlay](docs/overlay.png)

*(Screenshots use the built-in synthetic sample, not a real match.)*

## Quick start

```bash
npm install
npm start
```

1. **Open demo**: drop a `.dem` file on the window, then pick a player.
2. **⚙ → Install GSI config**: writes `gamestate_integration_duellens.cfg` into CS2's `game/csgo/cfg` folder. If your Steam library isn't found, copy `config/gamestate_integration_duellens.cfg` there yourself. Restart CS2 afterwards.
3. Add **`-netconport 2121`** to CS2's launch options (optional). This lets DuelLens jump the demo to a duel.
4. Set CS2 to **Fullscreen Windowed** (exclusive fullscreen hides overlays), play the demo, and press **Ctrl+Shift+O**.

| Hotkey (global) | |
|---|---|
| Ctrl+Shift+O | show / hide overlay |
| Ctrl+Shift+→ / ← | next / previous duel (seeks the demo through the console link) |
| Ctrl+Shift+R | replay current duel |
| Ctrl+Shift+↑ / ↓ | nudge sync ±0.25 s |
| Ctrl+Shift+H | cycle overlay detail: full → duel + speed → off |
| Ctrl+Shift+E | edit overlay layout (drag panels; positions are saved) |

With **"Analyze whichever player you spectate"** enabled (on by default), switching the spectated player in CS2 switches the analysis to them.

Headless use:

```bash
node scripts/analyze-cli.js match.dem
node scripts/analyze-cli.js match.dem --player "name or steamid64" --json out.json
```

## How the overlay stays in sync

CS2's Game State Integration does not report the demo tick. While a demo plays, it does report the round number and the phase countdown (for example `live, 83.4 s left`). DuelLens knows from the demo when every phase ends (freeze end + round time limit, bomb plant + 40 s, next round start), so:

```
tick = phaseEndTick − phase_ends_in × 64
```

Between GSI packets, `DemoClock` (`src/core/sync.js`) extrapolates using the playback rate it measures, so `demo_timescale` and pausing are picked up automatically. Seeking re-anchors the clock immediately. If the overlay is off by a fraction of a second, nudge it with Ctrl+Shift+↑/↓.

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
6. **Counter-strafe**: the first shot was at accurate speed, and the player was moving faster than 1.5× the limit in the 350 ms before it.

## Project layout

```
src/core/        demo-loader (demoparser2 → normalized data), analyze (duels & metrics),
                 sync (GSI → tick), weapons (speed table), synthetic (sample match)
src/main/        Electron main: windows, hotkeys, IPC, analysis worker thread,
                 GSI HTTP listener, netcon (CS2 telnet console) client, GSI cfg installer
src/renderer/    dashboard/ and overlay/ (plain HTML/CSS/JS, no build step), shared/ charts
test/            node:test suites (npm test)
scripts/         analyze-cli.js, preview.js (screenshots via Playwright with a mocked bridge)
```

## Status and known limits

- **Not yet run against a real `.dem` file or a live CS2 client.** The analysis is unit-tested on synthetic matches, and the GSI listener and console client are tested against local fakes. The prop and event names in `demo-loader.js` (`velocity_X`, `duck_amount`, `is_scoped`, `shots_fired`, …) were checked against demoparser2's binary, so a real demo is the next check.
- The demo tickrate is assumed to be 64 (true for CS2 demos).
- Whether GSI sends `phase_countdowns` during demo playback, and the `spec_player` / `demo_gototick` console behaviour, follow the documented commands. If sync never locks, the overlay chip shows "Waiting for CS2" and the dashboard still works on its own.
- Only Windows is a realistic target for watching CS2 with the overlay. The dashboard runs anywhere Electron does.

## COPE features from the reference video

The reference video could not be fetched in the environment this was built in (YouTube blocked it). Its COPE-specific capabilities are therefore **not** yet mapped here. Add them to this section and to the analyzer once they are listed.
