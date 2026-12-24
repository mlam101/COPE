#!/usr/bin/env node
'use strict';
/**
 * Smoke test of the real Electron app (not the mocked preview): launches it,
 * checks both windows load without script errors, clicks the start-screen
 * button and, with COPE_TEST_DEMO=path/to.dem, checks a real demo loads.
 *   npm run smoke            (Linux without a display: xvfb-run -a npm run smoke)
 */
const path = require('path');
const { _electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const electronPath = process.env.COPE_PACKAGED || require('electron');

(async () => {
  const root = path.join(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-smoke-'));
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ autoInstallGsi: false, gsiPort: 0, netconPort: 0 }));
  let app;
  try {
    app = await _electron.launch({ executablePath: electronPath, args: [...(process.env.COPE_PACKAGED ? [] : [root]), '--user-data-dir=' + profile], cwd: root });
    const errors = [];
    await app.firstWindow();
    await new Promise((r) => setTimeout(r, 2500));
    const wins = app.windows();
    const titles = await Promise.all(wins.map((w) => w.title()));
    const dash = wins[titles.indexOf('DuelLens')], ov = wins[titles.indexOf('DuelLens overlay')];
    if (!dash || !ov) throw new Error('Expected dashboard and overlay: ' + titles.join(', '));
    for (const [w, name] of [[dash, 'dashboard'], [ov, 'overlay']]) {
      w.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      await w.reload();
      await w.waitForLoadState('domcontentloaded');
    }
    await dash.waitForTimeout(800);
    for (const w of [dash, ov]) {
      const loaded = await w.locator('img.brand').evaluate(img =>
        img.alt === 'DuelLens' && img.complete && img.naturalWidth > 0);
      if (!loaded) throw Error('Missing DuelLens logo in ' + await w.title());
    }
    if (await app.evaluate(({ app }) => app.getName()) !== 'DuelLens') throw Error('Unexpected app name');
    // the file dialog is stubbed so the test doesn't block on it
    await app.evaluate(({ dialog }) => { global.__dialogs = 0; dialog.showOpenDialog = async () => { global.__dialogs++; return { canceled: true, filePaths: [] }; }; });
    await dash.click('#btnOpen2');
    await dash.waitForTimeout(300);
    if (await app.evaluate(() => global.__dialogs) !== 1) errors.push('"Choose .dem file" did not open the file dialog');
    const demo = (process.env.COPE_TEST_DEMO || process.env.DUELLENS_TEST_DEMO);
    if (demo) {
      await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, demo);
      await dash.click('#btnOpen2');
      await dash.waitForSelector('#workBar:not([hidden])');
      const sweep = await dash.evaluate(async () => {
        const bar = document.querySelector('#workBar .work-track');
        const position = () => getComputedStyle(bar, '::after').transform;
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
        const initial = position();
        await new Promise(resolve => setTimeout(resolve, 200));
        return initial !== position() || !bar.offsetWidth;
      });
      if (!sweep) throw Error('Opening progress indicator did not move');
      await dash.waitForSelector('#teams .pick', {timeout: 90000});
      const checkEngine = process.env.COPE_CHECK_SHOTS === '1';
      if (checkEngine) await dash.locator('#teams .pick').filter({ hasText: 'donk' }).click();
      else await dash.locator('#teams .pick').first().click();
      await dash.waitForSelector('#rvBoard',{timeout:120000});
      // The board logo must leave canvas export available for PNG and WebM.
      const exportable = await dash.locator('#rvBoard').evaluate(canvas =>
        new Promise(resolve => canvas.toBlob(blob => resolve(!!blob?.size))));
      if (!exportable) throw Error('Board export failed');
      await dash.click('.rvNav [data-go="1"]');
      await dash.locator('#duelTable tbody tr[data-id]').first().waitFor({ timeout: 60000 });
      if (checkEngine) {
        const [tick, verdict] = demo.includes('m1-cache') ? [13665, 'moving'] : [162163, 'recovering'];
        const result = await dash.evaluate(tick => {
          const mark = S.analysis.fireMarks.find(f => f.tick === tick);
          const duel = S.analysis.duels.find(d => d.shots.some(s => s.tick === tick));
          if (duel) selectDuel(duel.id);
          return { mark, row: document.querySelector('#detail [data-shot="' + tick + '"]')?.innerText };
        }, tick);
        console.log('Shot integration', result);
        if (verdict === 'recovering' && (result.mark?.recovery?.ticks !== 39 ||
            !/609ms/.test(result.row))) throw Error('Missing recovery estimate at tick ' + tick);
        if (result.mark?.verdict !== verdict || result.mark.shotAccurate !== false ||
          !result.row || !/moving shot|tir en mouvement|recovering|récupération/i.test(result.row))
          throw Error('Missing mechanical verdict at tick ' + tick);
        const [changed, wait] = demo.includes('m1-cache') ? [26999, 31] : [63423, 156];
        const revised = await dash.evaluate(tick => {
          const duel = S.analysis.duels.find(d => d.shots.some(s => s.tick === tick));
          selectDuel(duel.id);
          const shot = duel.shots.find(s => s.tick === tick);
          return {local:shot.verdict, original:shot.officialVerdict,
            text:document.querySelector('#detail [data-shot="' + tick + '"]')?.innerText};
        }, changed);
        console.log('Reclassified opener', revised);
        if (revised.local !== 'recovering' || revised.original !== 'accurate' ||
            !revised.text?.includes(wait + 'ms') || !/official verdict|verdict officiel/i.test(revised.text))
          throw Error('Missing local recovery assessment at tick ' + changed);
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('smoke test passed');
  } finally {
    if (app) await app.close();
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
})().catch((e) => { console.error(e); process.exit(1); });
