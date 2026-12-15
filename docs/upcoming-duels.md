# Reviewing upcoming duels

Open the **Duel** widget and expand **Upcoming**. Each row gives the demo time, round, opponent and result. The symbol describes the first shot. The fraction counts shots inside the movement window over shots with known speed and limit.

| Symbol | First shot |
| --- | --- |
| Green ● | On the ground at or below the speed limit |
| Red ◆ | On the ground above the limit |
| Amber ▲ | Airborne, even at low horizontal speed |
| ? | Missing speed or limit, excluded from the fraction |
| — | No shots fired |

Hover to see the shots in order. The first-shot time estimates how long the recorded speed stayed within the limit. COPE omits it when the crossing is unavailable. For a first shot over the limit, the tooltip shows the excess speed. **Hits on opponent** counts actual hits separately. Being inside the window says nothing about aim or recoil.

Select any opponents and any results. Each active movement filter must also match. **First shot out** includes airborne shots. **All shots in** requires at least one shot and complete data. **Below 50%** uses known shots only. **Tagged slowdown** uses COPE's estimate of a slowdown following damage. Filters stay with each player until the next demo opens.

## Reproduce on Cache

Use the Spirit–Nemiga recording `spirit-vs-nemiga-m1-cache.dem` at 64 ticks/s. Its SHA-256 is `c91ded48d3f0789aa6007005281982a4e3a1985b435767d724362f10c8d1c722`. The demo is not included.

Follow donk and pause at tick 18,413 (4:47). There are 64 upcoming duels. With each movement filter applied separately, expect 36 for **First shot in**, 12 for **First shot out**, 26 for **All shots in**, 6 for **Below 50%**, 4 for **Airborne** and 5 for **Tagged slowdown**. Clear the filters before each example.

### A first shot over the limit

Select **robo**, **Won** and **First shot out**. Hover over #27 at 23:09. The first shot was 28.7 u/s over the limit, even though 16 of 17 shots were in the window.

![Duel 27 against robo with one red diamond followed by sixteen green circles](upcoming-first-shot.png)

### A loss with every shot in the window

Select **SYPH0**, **Lost**, **All shots in** and **Tagged slowdown**. Hover over #37 at 29:56. All three shots were within the movement window. None hit SYPH0.

![Duel 37 against SYPH0 with three green circles and one tagged slowdown](upcoming-tagged.png)

### Jump to a duel

Select **robo**, **Lost** and **Airborne**. Click the only match, #17 at 14:31. With a four-second pre-roll, a paused demo should stop at tick 55,539, 256 ticks before first contact. The camera request follows the confirmed position. Add **SYPH0**, remove **Airborne** and close the filter panel to match the screenshot. Hover over #17 to see three shots within the movement window and one airborne shot.

![Duel 17 against robo with three green circles and an amber triangle](upcoming-airborne.png)

## Run the checks

From the repository root, install dependencies and run the unit and Electron checks. The Electron checks use temporary profiles and simulated CS2 responses.

```powershell
npm ci
npm test
node test/upcoming-duels.cjs
node test/upcoming-seek.cjs
```

The optional recording check parses donk's duels directly and drives the overlay. It checks the six counts, three shot sequences and the jump request. It does not launch CS2 or use the background timeline worker.

```powershell
$env:COPE_CACHE_DEMO = (Resolve-Path '.\spirit-vs-nemiga-m1-cache.dem').Path
node test/upcoming-cache.cjs
```
