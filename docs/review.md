# Review a match in DuelLens 0.4

Open a recording, choose a player, then select **Match**. The first visit parses rounds on a worker. You can leave the tab while it runs. The dashboard and its 2D replay work without CS2. If a local map image is unavailable, the board uses relative positions.

## From one duel to a coaching session

1. In **Overview**, select a group of duels. Click **Add to session** for the whole selection or **Add** for a single encounter.
2. In **Match → Duels**, compare the two players and click an event tick in the timeline to open the tactical replay. The opponent's shots in the time window can include unrelated targets. You can also open **2D replay** directly from a duel in **Duels**. **Detailed charts** takes you back to its speed graph.
3. For a first-person view, open the same recording in CS2 first. A successful camera request seeks, pauses and locks analysis to the original player. Unlock from the player selector to resume following the spectator camera.
4. **My session** stores one local list per recording hash and player. Edit start and end ticks, playback speed, note and question. Enable pause before contact for a guided discussion.
5. On the match map, scroll to zoom and hold the middle mouse button to pan. Select the pencil to draw freehand, even across existing marks. Click for a dot. Switch to the pointer to move a stroke. Right-click a drawing to delete it. The hand and trash buttons assign these actions to the left button until you select another tool. Press Escape or click the active button again to return to your previous tool. Ctrl + Z restores a deleted drawing. Drawings appear for two seconds either side of the selected tick on the selected floor.
6. **My session → Share** exports a PDF, raw duel CSV or a session JSON. Sharing the JSON includes your notes, questions, player identifier, demo hash and drawings. Send the original recording separately. Import requires the same demo and player and asks before replacing local work.
7. **Video clips** uses a local, silent 1024 × 1024 WebM render of the 2D board. Keep the tab visible until rendering completes. Pick one destination per clip. Each selected interval must be within one round and at most 60 seconds long. It does not record your screen.

**Autoplay** beside **My session** controls 2D playback across tabs. Select a duel to watch from the start of its recorded window until the last contact. Select a throw in **Utility** to watch from release until three seconds after the effect. Both stop at the round boundary. Select the same row to replay it or another row to switch immediately. **Release** and **Effect** pause on the requested frame. Clear **Autoplay** to keep the map paused on selection. DuelLens remembers this choice and carries over your previous throw playback preference.

## Interpret the numbers

- These views use all detected encounters independently of the DuelLens rules switch in the older statistical tables. Win rate uses wins and losses only. First-shot percentages use known horizontal speeds only. Hit probability, visibility and reaction time cannot be established from those percentages.
- The contact tick is inferred. Median time to damage includes encounters with a recorded damage time. Damage in the duel list is raw event damage. ADR caps damage at remaining HP and excludes damage to teammates. The calculations assume standard rounds starting at 100 HP with no respawn.
- A trade requires a teammate to eliminate the killer within five seconds in that round. The matrix counts teammates within 800 world units in 3D before death. Proximity does not establish an unobstructed view. The conversion table counts each surviving-player configuration once per round.
- Positions are sampled about every eight ticks on standard demos, then interpolated. Grenade effects are approximate. C4 marks the approximate planter position at plant time. Adjust the floor manually on multilevel maps. The economy snapshot is eight ticks after freeze time.
## Shared library

- **Library → When opening** defaults to **Index all players**. A successful open adds both teams in the background. The active recording reuses prepared duel data. The queue also handles multiple files selected with **Index demos**.
- **Open without indexing** is remembered until changed. Recent files and local playback caches still work. Existing index entries are unchanged. Browsing Analysis, switching players and session restore never add recordings. Use **Index this demo** to opt in later.
- **Library → My demos → Indexed** shows completed recordings, including those excluded from tracking. **Exclude from tracking** keeps the summary. **Remove from index** deletes it for both teams after confirmation. The recording, bookmarks and notes are kept. Reopening the same unchanged file leaves it out until you explicitly index it again.
- When you return to **Library**, DuelLens checks indexed files. A missing file stops contributing to progress. Use **Find missing demos…** to search a new folder and its subfolders for matching recordings. DuelLens verifies file contents before reconnecting an entry, even if the filename changed. A replacement with different content shows **File changed**. Use **Retry** to index that version. A timestamp change alone triggers a content check and keeps the original summary if the contents match.
- Select rows with the checkboxes under **My demos**. **Select all** targets the filtered list. Changing the filters deselects rows that disappear. Each action displays the number of applicable recordings. **Index** skips existing summaries and preserves previous exclusions. You can also exclude or include a group, or review the filenames and confirm a single removal for the entire group.
- **Demo history**, **Find a duel** and **Goals** draw from included recordings with the selected Steam ID. Use **Show sources** to see filenames, participation, counts and filters. Each goal links to its source recordings and examples. Import order is used throughout. The current match can be reviewed during indexing. Cross-match stats update once the summary is ready.
- The previous per-player indexes are combined on first use. Matching SHA-256 digests share one summary. Missing, changed and failed files can be reviewed from the library. Keep recordings available to reopen their encounters. Clearing saved history removes the shared index, while notes and goals are retained.

## Reproduce the review checks on Windows

Run `node test/home.cjs` with `COPE_CACHE_DEMO` set to Spirit–Nemiga on Cache. To also check archive selection and cancellation, set `COPE_MULTI_ARCHIVE` to an archive with at least two playable demos. Set `COPE_SCREENSHOTS` to an output folder to capture navigation, empty filters and the compact layout.

Run `node --test test/*.test.js` with `COPE_TEST_DEMO` pointing to the demoparser test file, `COPE_CACHE_DEMO` and `NUKE_DEMO` pointing to the Spirit–Nemiga recordings. The remaining checks use an isolated Electron profile and file dialog stubs.

- Optional multi-demo fixture preparation uses `node test/review-index.cjs <existing-directory> <recording.dem> ...` with the donk Steam ID from the Cache recording. Index files include absolute local paths. Keep these out of version control.
- Set `COPE_REVIEW_OUT` to an empty capture directory, and optionally `COPE_REVIEW_INDEX` to that fixture directory with the matching Nuke recording. Run `node test/review.cjs`. Set `COPE_PACKAGED` for the unpacked Windows build. Leave `COPE_REVIEW_PROFILE` unset to use a temporary profile. Never use a real profile for this test.
- The Electron run uses real recordings and local replay controls. It checks the missing-CS2 case. Verify camera confirmation separately in the game.

For the shared library, run `node test/pool.cjs` with `COPE_POOL_FIXTURES` pointing to the fixture directory containing `verified-index.json` and the 11 matching player summaries under `all/`. Set `COPE_REVIEW_OUT` for screenshots and optionally `COPE_FIXTURE_CACHE` for a copy of the playback analysis cache. The test only removes entries in its temporary profile. It covers the persistent opening mode, automatic indexing, migration, both teams, duplicate detection, exclusion, removal, reopening and reindexing. Set `COPE_BULK_ONLY=1` and rerun to exercise selection, mixed states, filtered operations, cancellation and removal across restarts.

## Personal goals

The five categories cover movement, aim, duels, team play and utility. The editor supports map, side and, for duel-based metrics, first weapon. A background worker adds team events, throws and any missing shot summaries to older indexes, one recording at a time. Existing summaries remain usable while this runs.

Suggestions use up to five recent eligible recordings per metric. Rates are weighted by opportunities. Aim error and time to damage use medians. A drop against an earlier series, variation between recordings and the number of measurements inform the shortlist, with at most one suggestion per category. These are coaching heuristics. The maps, opponents and roles can differ across samples.

A new goal keeps its starting value and excludes all recordings already indexed when adopted. The first matching new recordings count towards its cycle. Editing preserves that baseline. A new cycle replaces it after confirmation. Pre-existing rolling goals retain their latest-demo window. Results with fewer than eight observations stay provisional. Rate recommendations change by at most three points, or one for limited samples.
