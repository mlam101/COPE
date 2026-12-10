# COPE: CS2 duel analyzer and in-game overlay

COPE reads a Counter-Strike 2 demo (`.dem`), finds **every duel** a chosen player took, and shows for each one:

- **Movement speed** on every tick of the fight, against the weapon's accurate-speed limit (34% of max speed).
- **Every shot**: hit, headshot or miss, damage, hitgroup, speed when fired, stance (crouch, scoped, airborne, flashed), spray index, and crosshair error to the enemy's head.
- **Accuracy**: per duel, per weapon, first-shot accuracy, and accuracy at accurate speed vs. while moving.
- **Kills and outcome**: won, lost, traded, or no kill (enemy killed by a teammate, or player died to someone else), with headshot / wallbang / through-smoke / blind / noscope flags, opening duels and trades.
- **Counter-strafing**: whether the first shot came after a counter-strafe, from standing still, or on the move, plus the stop time.
- **Duel timing**: who shot first, time to damage, time to kill.

It has two surfaces:

| | |
|---|---|
| **Dashboard** | Tabs for player duels, all players, many demos & groups, and a spread lab. KPI tiles, sortable and filterable duel list, a detail view per duel (speed chart with shots, top-down positions, shot log), accuracy by movement speed, duels by round, and per-weapon stats. |
| **Overlay** | A transparent, click-through window drawn over CS2 while you watch the demo. It shows the live duel card (shots appear as they are fired), match stats, a wide movement HUD in the lower part of the screen (graph on the left, speed on the right), and a separate, see-through keys panel. Each duel's data starts 5 s before first contact, and jumping to a duel lands 4 s before contact so you see the run-up. The HUD runs all the time, in and out of duels: weapon limit, ACCURATE / MOVING with how far over or under, a 4-second tick graph with every shot placed on the speed line, the round timeline with a playhead, and playback controls. |

![dashboard](docs/dashboard.png)
![overlay](docs/overlay.png)

*(Screenshots use the built-in synthetic sample, not a real match.)*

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

1. Open demo: drop a `.dem` file on the window, then pick a player.
2. Click on ⚙ icon: Then click Install GSI config, which writes `gamestate_integration_duellens.cfg` into CS2's `game/csgo/cfg` folder. If your Steam library isn't found, copy `config/gamestate_integration_duellens.cfg` there yourself.
3. Add `-netconport 2121` to CS2's launch options (optional). This lets COPE jump the demo to a duel.
4. Set CS2 to Fullscreen Windowed.
5. type playdemo "name" to launch demo in CS2, making sure it is in "C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo".

Press Ctrl+Shift+O to enable overlay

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
                 stats (COPE counters, rules, CSV), batch (all players, many demos, groups),
                 sync (GSI → tick), weapons (speed table), synthetic (sample match)
src/main/        Electron main: windows, hotkeys, IPC, analysis worker thread,
                 GSI HTTP listener, netcon (CS2 telnet console) client, GSI cfg installer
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

## COPE features from the reference video

The reference video ("Everyone said CS:GO was better, so I checked") shows **COPE**, a tool built to measure running-and-gunning. DuelLens implements each of its capabilities. Where DuelLens's numbers are approximations or work differently, the table says so.

| COPE capability in the video | Where it is in DuelLens |
|---|---|
| In-demo HUD: weapon and "limit N", ✔ ACCURATE / ✕ MOVING, "N over / under limit", big u/s number, bar with limit marker | Overlay **COPE HUD** panel |
| Velocity graph over ticks with a dashed limit line and shot markers, "+42 ms" annotation | Overlay HUD graph (last 4 s, tick axis, every shot of the match on the speed line). The label shows how long the player had been at accurate speed when the last bullet left the gun, or how far over the limit they were. |
| W A S D, mouse buttons, WALK / DUCK / JUMP keys; "HOLDING A" | Overlay HUD key panel, always on. Uses the demo's button data when it has it. Otherwise A/D, duck and jump are **inferred from movement** (dashed keys) and the HUD says "no key data in this demo". |
| Playback controls: ±2 / 5 / 10 s, tick step, pause | Overlay HUD control bar (needs `-netconport`). The overlay takes the mouse only while the pointer is over the bar. |
| Drop a `.dem`, progress bar, one tab per player plus "all players" | Dashboard: drag and drop or **Open demo**. Player picker plus the **All players** tab, which fills in by itself in the background as soon as a demo loads. |
| Firing sequence: ● accurate, ✕ moving; colour = hit or miss; tick under each mark | Duel detail → **Firing sequence**, drawn under the speed graph so each shot lines up with its moment. Blue = hit, grey = miss, outer ring = headshot, dashed ring = accurate only because the player was tagged. |
| Velocity chart with a speed label at each shot | Duel detail → **Movement speed & shots** |
| Shot table: tick, velocity, state, hitgroup, damage | Duel detail → **Shot log**, plus "still for" ms and notes (tagged, lucky, crouch, scoped, jumping, flashed, spray #) |
| All-players table: duels, won, win %, shots fired / hit / missed, hit %, inaccurate % of shots, % of inaccurate shots that hit, first shot inaccurate %, first-shot speed avg, first shot stopped %, avg speed 2 s, APM avg | **All players** tab (sortable, filterable, CSV export). It adds median time still before the shot, AD-AD %, and tagged-accurate %. |
| Many demos per skill group | **Many demos & groups** tab. Each demo's parent folder name is its group. |
| Group charts: bullets fired while running; duels where the first bullet was fired while running; lucky shots; AD-AD usage; time standing still before the shot | Same tab, one bar chart per metric across groups |
| Where on the speed graph bullets were fired | Same tab, a speed histogram per group with the accurate zone shaded |
| "100 bullets: 12 fired while running, 2 did damage" | Same tab, **100 bullets** grid per group |
| COPE's counting rules: rifles + Deagle only, only the 2 s before a kill | **COPE rules** switch in the tab bar. It applies to the KPI tiles, the all-players table and the group charts. Off = every duel, every gun. |
| Getting shot slows you down and makes you accurate ("the T counter-strafed for him") | Each shot is flagged `taggedSlowdown` when the player was hit in the 250 ms before it and that slowed them under the limit. Counted as **Tagged-accurate %**. |
| Spread visualizer: speed slider from standing to full sprint, crouch-walk 34% / shift-walk 52% presets, close / mid / long = 254 / 654 / 1142 units, first-bullet hit % and headshot %, red circle, simulated bullets | **Spread lab** tab |
| Movement inaccuracy curve (no penalty up to 34%, then steep) | Spread lab → **Movement inaccuracy by speed** |

What differs from the video:

- **Spread numbers are approximations.** The spread lab's per-weapon base and running inaccuracy were tuned so that an AK-47 at shift-walk speed matches the video (circle about 33 / 85 / 149 units; about 30% hits and 13% headshots at close range). They are not Valve's values. They can be edited in the lab.
- **CS:GO demos are not supported.** The video's COPE reads both games. DuelLens uses demoparser2, which reads CS2 demos only.
- "Lucky shot" means a bullet fired above the limit that damaged the duel opponent. "AD-AD" means at least two left/right strafe reversals from 1 s before first contact to the end of the duel. APM counts newly pressed keys per minute, so it needs button data in the demo.
- In the group screenshots, "groups" are synthetic matches generated with different movement habits, not real skill groups.

![all players](docs/all-players.png)
![groups](docs/groups.png)
![spread lab](docs/spread-lab.png)
![overlay HUD](docs/overlay-hud.png)
