const { _electron } = require('playwright'),
  fs = require('fs'),
  p = require('path'),
  assert = require('node:assert/strict');
// Run with the Spirit–Nemiga Cache, FURIA–Spirit Dust2 or Falcons–Spirit Dust2 demo paths.
// COPE_LIVE_REPLAY=1 additionally launches the game's replay mode (Steam running,
// CS2 closed, GSI configured). Leave the live session paused for manual inspection.
const binary = process.env.COPE_PACKAGED,
  root = process.cwd(),
  profile = fs.mkdtempSync(p.join(require('node:os').tmpdir(), 'cope-focus-')),
  live = process.env.COPE_LIVE_REPLAY === '1';
let app, pg, ov;
const err = [];
async function checkInsights() {
  const capture = async (selector, file) => {
    if (process.env.COPE_REVIEW_OUT)
      await pg.locator(selector).screenshot({ path: p.join(process.env.COPE_REVIEW_OUT, file + '.png') });
  };
  await pg.setViewportSize({ width: 1466, height: 900 });
  await pg.fill('#rvTick', '5700');
  await pg.press('#rvTick', 'Enter');
  const row = id => pg.locator('#duelTable tr[data-id="' + id + '"]');
  assert.equal(await row(5).getAttribute('data-phase'), 'past');
  assert.equal(await row(6).getAttribute('data-phase'), 'active');
  assert.equal(await row(6).getAttribute('data-round-time'), 'current');
  assert.equal(await row(7).getAttribute('data-round-time'), 'later');
  assert.equal(await row(7).getAttribute('data-phase'), 'future');
  await pg.click('#rvLocate');
  await capture('.rvPanel', 'duel-position');
  await pg.click('#duelTable th[data-k=id]');
  assert.equal(await row(6).getAttribute('data-phase'), 'active');
  await pg.click('#rvLocate');
  assert.equal(await pg.inputValue('#rvTick'), '5700');
  await pg.click('#duelTable th[data-k=id]');
  await pg.fill('#rvTick', '5701');
  await pg.press('#rvTick', 'Enter');
  assert.equal(await row(6).getAttribute('data-phase'), 'past');
  await pg.click('[data-pane=weapons]');
  await pg.waitForSelector('#speedBuckets svg');
  assert.match(await pg.innerText('.aw-total'), /299\s*\/\s*355/);
  await pg.waitForSelector('#awSpeed svg path');
  await pg.waitForSelector('#awDelay svg path');
  assert.match(await pg.innerText('.aw-example'), /1\s*\/\s*271/);
  assert.match(await pg.innerText('.aw-grid'), /264\s*\/\s*271/);
  const initialCurve = await pg.locator('#awSpeed svg').elementHandle();
  await pg.click('.aw-nav button:last-child');
  assert(await initialCurve.evaluate(el => el.isConnected), 'navigation reuses the plotted distribution');
  assert.match(await pg.innerText('.aw-detail'), /4393/);
  assert.match(await pg.innerText('#awSpeed'), /Seuil 34 %/);
  assert.match(await pg.innerText('#awSpeed + .aw-read'), /23,4 %.*68,9 %/);
  assert.match(await pg.innerText('#awDelay + .aw-read'), /10\s*\/\s*264.*3 ticks exactement/);
  assert.match(await pg.innerText('#weaponTable thead'), /au tir \(u\/s\)/i);
  assert.match(await pg.innerText('#weaponTable tbody tr:first-child'), /AK-47.*44,5/);
  assert.match(await pg.innerText('#weaponSpeedNote'), /déplacement du joueur/);
  await capture('#awDensity .aw-grid', 'curve-density');
  await capture('.aw-distributions', 'comparison-off');
  await pg.check('#awCompare');
  assert.match(await pg.innerText('.aw-counts'), /264\s*\/\s*271.*20\s*\/\s*28.*50\s*\/\s*56/s);
  assert.match(await pg.innerText('#awDelay + .aw-read'), /11\s*\/\s*334/);
  for (const id of ['awSpeed','awDelay']) {
    assert.equal(await pg.locator('#'+id+' path[stroke]').count(), 1);
    const stops = await pg.locator('#'+id+' linearGradient stop').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('offset')));
    assert.equal(stops.length,4);
    assert.equal(stops[1],stops[2]);
  }
  await pg.click('.aw-counts [data-group=over]');
  assert.match(await pg.innerText('.aw-detail'), /4372[\s\S]*-31,3 ms/);
  assert.match(await pg.innerText('.aw-nav'), /1\s*\/\s*56/);
  await capture('#speedBuckets','compare-full');
  await capture('#awDensity .aw-grid','compare-grid');
  await capture('.aw-distributions', 'comparison-on');
  await pg.click('.aw-switch [data-mode=cumulative]');
  assert.match(await pg.innerText('#awCDelay + .aw-read'), /17\s*\/\s*50/);
  assert.match(await pg.innerText('#awCSpeed + .aw-read'), /24\s*\/\s*56.*42,9 %.*34 %.*43,3 %/);
  assert.match(await pg.innerText('#awCumulative'), /Proximité du seuil de précision/);
  assert.equal(await pg.locator('#awCSpeed path[stroke]').count(), 2);
  await pg.check('#awOther');
  assert.equal(await pg.locator('#awCSpeed path[stroke]').count(), 3);
  assert.match(await pg.innerText('#awCSpeed + .aw-read'), /24\s*\/\s*56/);
  await pg.uncheck('#awOther');
  await capture('#awCumulative .aw-grid','compare-cumul');
  await capture('.aw-distributions', 'comparison-cumulative');
  await pg.click('.aw-switch [data-mode=both]');
  assert(await pg.isVisible('#awDensity') && await pg.isVisible('#awCumulative'));
  assert.match(await pg.innerText('#awDelay + .aw-read'), /3\s*\/\s*334/);
  assert.match(await pg.innerText('#awCDelay + .aw-read'), /17\s*\/\s*50/);
  await pg.setViewportSize({width:1466,height:1160});
  await capture('.aw-distributions','comparison-both');
  await pg.setViewportSize({width:980,height:735});
  assert(await pg.evaluate(()=>$('accuracyWindow').scrollWidth <= $('accuracyWindow').clientWidth));
  await pg.setViewportSize({width:1466,height:900});
  await pg.click('.aw-nav button:last-child');
  assert.match(await pg.innerText('.aw-detail'), /-93,8 ms/);
  for(let i=0;i<3;i++)await pg.click('.aw-nav button:last-child');
  assert.match(await pg.innerText('.aw-detail'), /Délai inconnu/);
  assert.match(await pg.innerText('#awDelay + .aw-read'), /Délai inconnu/);
  await pg.click('.aw-counts [data-group=other]');
  assert.match(await pg.innerText('.aw-nav'), /1\s*\/\s*28/);
  await pg.click('.aw-counts [data-group=ready]');
  await pg.click('.aw-nav button:last-child');
  await pg.uncheck('#awCompare');
  assert.match(await pg.innerText('.aw-detail'), /4393/);
  await pg.click('.aw-switch [data-mode=cumulative]');
  assert.match(await pg.innerText('#awCSpeed + .aw-read'), /70\s*\/\s*271/);
  assert.match(await pg.innerText('#awCDelay + .aw-read'), /50\s*\/\s*264.*3 ticks ou moins/);
  await capture('#awCumulative .aw-grid', 'curve-cumulative');
  await pg.click('.aw-switch [data-mode=density]');
  await capture('#accuracyWindow', 'accuracy-window');
  await capture('.aw-history', 'speed-history');
  await capture('#hitRates', 'hit-curve');
  await pg.locator('#awSpeed').scrollIntoViewIfNeeded();
  const speed = await pg.locator('#awSpeed').boundingBox();
  await pg.mouse.move(speed.x + speed.width - 12, speed.y + 75);
  await pg.mouse.down();
  await pg.mouse.move(speed.x + speed.width * 0.7, speed.y + 75, {steps: 5});
  await pg.mouse.up();
  await pg.waitForSelector('.aw-reset:visible');
  assert.match(await pg.innerText('.aw-reset'), /Vitesse/);
  assert.doesNotMatch(await pg.innerText('.aw-nav'), /271/);
  await pg.click('.aw-reset');
  assert.match(await pg.innerText('.aw-nav'), /271/);
  await pg.click('.aw-nav button:first-child');
  await pg.click('.aw-nav button:last-child');
  const selected = await pg.innerText('.aw-detail');
  await pg.click('.aw-switch [data-mode=cumulative]');
  assert.match(await pg.innerText('#awCSpeed'), /50%/);
  assert.equal(await pg.innerText('.aw-detail'), selected);
  await pg.click('#awCSpeed', { position: { x: 36, y: 80 } });
  assert.match(await pg.innerText('#awCSpeed + .aw-read'), /271\s*\/\s*271/);
  await pg.click('#awCDelay', { position: { x: 36, y: 80 } });
  assert.match(await pg.innerText('#awCDelay + .aw-read'), /17\s*\/\s*264/);
  assert.match(await pg.innerText('.aw-detail'), /\+0 ms/);
  await pg.click('.aw-switch [data-mode=density]');
  await pg.selectOption('#windowScope', 'first');
  assert.match(await pg.innerText('.aw-total'), /63\s*\/\s*76/);
  await pg.click('#awDelay', { position: { x: 14, y: 80 } });
  assert.match(await pg.innerText('#awDelay + .aw-read'), /7\s*\//);
  await pg.waitForSelector('#hitRates svg path');
  await pg.click('#hitRates summary');
  await pg.click('#hitRates summary');
  await pg.waitForSelector('#hitRates svg path');
  await pg.setViewportSize({ width: 980, height: 635 });
  assert(await pg.evaluate(() => $('accuracyWindow').scrollWidth <= $('accuracyWindow').clientWidth));
  await capture('#accuracyWindow', 'accuracy-small');
  const pinned = await pg.evaluate(() => {
    const tabs = document.querySelector('.rvDuelTabs'), main = tabs.closest('main');
    main.scrollTop = main.scrollHeight;
    const { top, left, height } = tabs.getBoundingClientRect();
    return main.scrollTop > 100 && Math.abs(top - main.getBoundingClientRect().top) < 8 &&
      tabs.contains(document.elementFromPoint(left + 15, top + height/2));
  });
  assert(pinned, 'Duel tabs must remain visible and interactive at the end of the weapon table');
  await capture('.rvPanel', 'weapons-sticky');
  await pg.click('[data-pane=report]');
  await pg.waitForSelector('.rvReport');
  await pg.click('[data-pane=weapons]');
  await pg.setViewportSize({ width: 1466, height: 900 });
  await pg.selectOption('#windowScope', 'all');
  await pg.click('.aw-instant');
  assert.match(await pg.innerText('.aw-example'), /1\s*\/\s*5/);
  assert.match(await pg.innerText('.aw-example'), /31386/);
  await pg.click('.aw-watch');
  await pg.waitForSelector('#rvPlay[data-playing="true"]');
}
async function checkRoundSteps() {
  // Dust2 R3, between duels 11 and 12. Replay messages used to undo the
  // local map jump before the user could see the new player count.
  await pg.evaluate(async () => {
    await setFollow(true);
    // Replace the isolated profile's periodic disconnected status, too.
    const original = onSync;
    window.restoreSync = () => { onSync = original; };
    onSync = s => original({ ...s, netcon: true, anchorTime: Date.now(), anchorTick: 22683,
      rate: 0, offsetTicks: 0, awaitingSeek: false, noCameraTarget: false });
    onSync(S.sync);
  });
  try {
    await pg.waitForSelector('.rvRounds [data-round="3"][aria-pressed="true"]');
    const steps = pg.locator('.rvSteps button');
    for (const i of [1, 2, 0]) {
      const step = steps.nth(i);
      const target = await step.getAttribute('data-tick');
      await step.click();
      await pg.evaluate(() => onSync(S.sync));
      await pg.waitForTimeout(250);
      assert.equal(await pg.inputValue('#rvTick'), target);
      assert.equal(await pg.inputValue('#rvTimebar'), target);
      assert.equal(await step.getAttribute('aria-pressed'), 'true');
    }
    await pg.click('#rvSync');
    await pg.waitForFunction(() => $('rvTick').value === '22683');
    await pg.click('#rvSync');
  } finally {
    await pg.evaluate(async () => {
      window.restoreSync();
      delete window.restoreSync;
      onSync({ ...S.sync, netcon: false, anchorTick: null });
      await setFollow(true);
    });
  }
}
async function run() {
  assert(process.argv.length > 2, 'Pass a Cache or Dust2 .dem path');
  if (process.env.COPE_TEST_CACHE)
    fs.cpSync(process.env.COPE_TEST_CACHE, p.join(profile, 'analysis-cache'), { recursive: true });
  if (process.env.COPE_TEST_MATCH_CACHE)
    fs.cpSync(process.env.COPE_TEST_MATCH_CACHE, p.join(profile, 'match-v1'), { recursive: true });
  fs.writeFileSync(
    p.join(profile, 'settings.json'),
    JSON.stringify({
      autoInstallGsi: false,
      gsiPort: live ? 3555 : 0,
      netconPort: 0,
      language: 'fr',
      resumeLast: false,
      autoUpdate: false,
      followSpectated: true,
      trueView: true,
    }),
  );
  app = await _electron.launch({
    executablePath: binary || require('electron'),
    args: [...(binary ? [] : [root]), '--user-data-dir=' + profile],
    cwd: root,
  });
  await app.firstWindow();
  pg = app.windows().find((w) => w.url().includes('dashboard'));
  ov = app.windows().find((w) => w.url().includes('overlay'));
  for (let w of [pg, ov])
    w.on('pageerror', (e) => {
      err.push(e.message);
      console.log('ERR', e.message, e.stack?.slice(0, 200));
    });
  await pg.waitForFunction(() => window.Session?.ready);
  if (live) await pg.waitForTimeout(4600);
  await pg.evaluate(() => localStorage.setItem('coach.autoIndex', 'off'));
  for (let file of process.argv.slice(2).map((f) => p.resolve(f))) {
    const expected = {
      'spirit-vs-nemiga-m1-cache.dem': { map: 'Cache', errors: 18, deaths: 12, session: 5, tick: 63379, note: /81ms/ },
      'falcons-vs-spirit-m1-dust2.dem': { map: 'Dust2', errors: 8, deaths: 12, session: 2, tick: 162163, note: /609ms/ },
      'furia-vs-spirit-m2-dust2.dem': {
        map: 'Dust2', errors: 17, deaths: 17, session: 8, tick: 5163, note: /31ms/,
        regression: { death: 121884, recovering: 54988 },
      },
    }[p.basename(file).toLowerCase()];
    assert(expected, 'Unknown Focus demo');
    const { map, tick } = expected;
    console.log('load', map);
    const player = await pg.evaluate(async (f) => {
      let r = await api.openRecent(f);
      if (!r.ok) throw Error(r.error);
      return r.header.players.find((p) => p.name === 'donk').steamid;
    }, file);
    await pg.evaluate((id) => api.selectPlayer(id), player);
    await pg.waitForFunction(() => window.Review?.focusReady() && S.analysis?.player.name === 'donk', null, {
      timeout: 160000,
    });
    console.log(
      'loaded',
      await pg.evaluate(() => [
        S.header.meta.map,
        S.analysis.duels.length,
        Coach.queue(S.analysis).length,
        Coach.inspect(S.analysis).deaths.length,
      ]),
    );
    if (live) {
      await pg.evaluate(() => api.lockPlayer(S.analysis.player.steamid, true));
      const r = await pg.evaluate(() => api.startReplay());
      console.log('start', r.ok, r.error);
      assert(r.ok);
      await pg.waitForFunction(
        () =>
          $('status').innerText.includes('incompatible') ||
          (S.sync?.netcon &&
            S.sync?.trueView &&
            currentTick() > 0 &&
            !S.sync?.awaitingSeek &&
            !S.sync?.aiming &&
            S.sync.gsiAge < 3000 &&
            S.sync.spectating === S.analysis.player.steamid),
        null,
        { timeout: 125000 },
      );
      if (await pg.evaluate(() => $('status').innerText.includes('incompatible'))) {
        assert.match(file, /falcons-vs-spirit-m1-dust2\.dem$/i);
        console.log(await pg.evaluate(() => $('status').innerText));
        await pg.click('#focusOpen');
        await pg.click('[data-kind="recovering"]');
        await pg.click('#fcMap');
        await pg.waitForFunction(() => $('rvPlay').dataset.playing === 'true');
        continue;
      }
      console.log('ready', await pg.evaluate(() => [S.sync.trueView, currentTick(), S.sync?.gsiAge]));
      if (expected.regression) {
        await pg.evaluate(() => api.demoCmd({ type: 'pause' }));
        await pg.waitForFunction(() => S.sync.rate === 0 && !S.sync.awaitingSeek);
        const check = await pg.evaluate(async () => {
          const a = S.analysis, duel = a.duels.find(d => d.id === 17);
          const other = S.header.players.find(p => p.steamid === duel.enemy);
          if (!other || !S.sync.playerLocked) throw Error('Expected a locked player and an opponent');
          await api.demoCmd({ type:'spectate', name:other.name });
          const until = Date.now() + 4000;
          while (S.sync.spectating !== other.steamid && Date.now() < until)
            await new Promise(resolve => setTimeout(resolve, 50));
          const changed = S.sync.spectating === other.steamid;
          const result = await api.watchDuel(a.player.steamid, duel.id, duel.firstContactTick, { atContact:true });
          const { sync } = await api.getState(true);
          return { changed, ok:result.ok, locked:sync.playerLocked, returned:sync.spectating === a.player.steamid,
            tick:sync.anchorTick, target:duel.firstContactTick, error: result.error };
        });
        console.log('LIVE locked camera', check);
        assert(check.changed && check.ok && check.locked && check.returned && check.tick === check.target);
      }
      const kinds = expected.regression ? ['errors', 'recovering', 'death'] : ['errors', 'death'];
      for (const kind of kinds) {
        const result = await pg.evaluate(async ({ kind, regression }) => {
          const a = S.analysis;
          const row = Coach.queue(a, kind).find((x) =>
            regression ? x.tick === regression : x.tick > 5000 && x.tick < 100000,
          );
          if (!row) throw Error('Missing replay for ' + kind);
          const clip = Coach.clip(a, kind, row.tick, S.header.rounds, S.header.meta.lastTick);
          const samples = [];
          const timer = setInterval(
            () => samples.push([S.sync.spectating, S.sync?.anchorTick, S.sync?.focus?.phase]),
            80,
          );
          const ok = await api.focusReplay(S.header.resumeKey, a.player.steamid, kind, row.tick);
          await new Promise((resolve) => setTimeout(resolve, 950));
          clearInterval(timer);
          const followed = samples.some(
            ([p, t, phase]) => phase === 'play' && p === clip.target && t >= clip.start && t <= clip.end,
          );
          if (
            !followed ||
            S.sync.spectating !== a.player.steamid ||
            S.sync?.rate !== 0 ||
            S.sync.anchorTick !== (clip.pov ? clip.start : clip.end)
          ) {
            return {
              ok: false,
              ack: ok,
              followed,
              me: S.sync.spectating === a.player.steamid,
              rate: S.sync.rate,
              at: S.sync.anchorTick,
              expected: clip.pov ? clip.start : clip.end,
            };
          }
          return {
            ok,
            clip: [clip.start, clip.end],
            tick: row.tick,
            raw: S.sync?.anchorTick,
            me: S.sync?.spectating === a.player.steamid,
          };
        }, { kind, regression: expected.regression?.[kind] });
        console.log('LIVE', map, kind, result);
        if (!result.ok) err.push(map + ' ' + kind + ' replay failed');
        await pg.waitForTimeout(600);
      }
      await pg.evaluate(() => api.demoCmd({ type: 'pause' }));
      continue;
    }
    if (expected.regression) {
      const coverage = await pg.evaluate(() => S.header.meta.coverage);
      assert.deepEqual(coverage, { total: 3199, measured: 3198, judged: 3198, status: 'ready' });
      await pg.click('#dataQuality');
      assert.match(await pg.innerText('#dataQuality'), /99,96/);
      assert.equal(await pg.locator('#qualityCounts b').last().innerText(), '1');
      assert.match(await pg.innerText('#qualityTitle'), /Qualité/);
      if (process.env.COPE_REVIEW_OUT)
        await pg.screenshot({path:p.join(process.env.COPE_REVIEW_OUT,'coverage.png')});
      await pg.keyboard.press('Escape');
      await checkRoundSteps();
      await checkInsights();
    }
    await pg.click('#focusOpen');
    assert.equal(await pg.locator('#fcList button').count(), expected.errors);
    await pg.setViewportSize({ width: 980, height: 635 });
    assert(await pg.evaluate(() => $('focusDialog').scrollWidth <= $('focusDialog').clientWidth));
    await pg.setViewportSize({ width: 1500, height: 940 });
    await pg.click('#fcNext');
    await pg.click('[data-kind="death"]');
    assert.equal(await pg.locator('#fcList button').count(), expected.deaths);
    await pg.click('[data-kind="recovering"]');
    await pg.click('#fcMap');
    await pg.waitForTimeout(600);
    console.log('2D', await pg.evaluate(() => [$('rvBoard')?.dataset.tick, $('rvPlay')?.dataset.playing]));
    await pg.click('#focusOpen');
    await pg.click('#fcQueue');
    await pg.waitForSelector('#sessionDrawer[open]');
    let n = await pg.locator('#rvSessionCount').innerText();
    console.log('session', n);
    assert.equal(+n, expected.session);
    await pg.evaluate(() => $('sessionDrawer').close());
    await pg.click('#focusOpen');
    await pg.click('#fcQueue');
    assert.equal(await pg.locator('#rvSessionCount').innerText(), n);
    await pg.evaluate(() => $('sessionDrawer').close());
    await ov.waitForFunction(() => !!O.analysis, null, { timeout: 30000 });
    await pg.evaluate(async (tick) => {
      await api.manualSync(tick + 12, 0);
      await api.setSettings({ graphSeconds: 1, keyHistory: true });
    }, tick);
    await ov.waitForTimeout(250);
    const hud = await ov.evaluate(() => {
      lastFrameTick = undefined;
      renderFrame();
      const c = $('keyHistory'),
        ctx = c.getContext('2d'),
        pixels = ctx.getImageData(0, 0, c.width, c.height).data;
      return {
        note: $('coachReading').innerText,
        zoom: CoachHud.span(),
        height: c.height,
        keys: O.analysis.hasButtons,
        paint: pixels.some((x) => x > 0),
      };
    });
    console.log('HUD', hud);
    assert.equal(hud.zoom, 1);
    assert(hud.paint && hud.keys);
    assert.match(hud.note, expected.note);
    await ov.evaluate(() => $('spark').dispatchEvent(new WheelEvent('wheel', { deltaY: -1 })));
    await ov.waitForFunction(() => CoachHud.span() === 0.5);
    await ov.evaluate(() => $('captureToggle').click());
    await ov.waitForFunction(() => getComputedStyle($('w-playback')).display === 'none');
    await pg.evaluate(() => api.setSettings({ captureMode: false, graphSeconds: 4 }));
    await ov.waitForFunction(() => CoachHud.span() === 4 && !document.body.classList.contains('cleanHud'));
    await pg.evaluate(() => {
      updateReplay({ phase: 'connected' });
      updateReplay({ phase: 'idle' });
    });
    assert(await pg.isVisible('#focusDialog[open]'));
    await pg.click('#fcClose');
  }
  assert.deepEqual(err, []);
  console.log('PASSED');
}
run()
  .catch(async (e) => {
    console.error(e.message, e.stack?.slice(0, 300));
    if (pg)
      console.log(
        await pg
          .evaluate(() => [
            document.getElementById('status')?.innerText,
            S.sync?.gsiAge,
            S.sync?.rate,
            S.sync?.netcon,
            S.sync?.trueView,
            S.analysis?.player.name,
            document.getElementById('focusDialog')?.innerText.slice(0, 100),
          ])
          .catch(() => null),
      );
    process.exitCode = 1;
  })
  .finally(async () => {
    if (live && pg) await pg.evaluate(() => api.demoCmd({ type: 'pause' })).catch(() => {});
    await app?.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });
