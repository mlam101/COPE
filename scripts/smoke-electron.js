#!/usr/bin/env node
'use strict';
/**
 * Smoke test of the real Electron app (not the mocked preview): launches it,
 * checks both windows load without script errors, clicks the start-screen
 * buttons and checks the sample match loads.
 *   npm run smoke            (Linux without a display: xvfb-run -a npm run smoke)
 */
const path = require('path');
const { _electron } = require('playwright');
const electronPath = require('electron');

(async () => {
  const root = path.join(__dirname, '..');
  const app = await _electron.launch({ executablePath: electronPath, args: [root, '--no-sandbox'], cwd: root });
  const errors = [];
  await app.firstWindow();
  await new Promise((r) => setTimeout(r, 2500));
  const wins = app.windows();
  const titles = await Promise.all(wins.map((w) => w.title()));
  const dash = wins[titles.indexOf('DuelLens')], ov = wins[titles.indexOf('DuelLens overlay')];
  if (!dash) throw new Error('dashboard window missing: ' + titles.join(', '));
  for (const [w, name] of [[dash, 'dashboard'], [ov, 'overlay']]) {
    if (!w) continue;
    w.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await w.reload();
    await w.waitForLoadState('domcontentloaded');
  }
  await dash.waitForTimeout(800);
  // the file dialog is stubbed so the test doesn't block on it
  await app.evaluate(({ dialog }) => { global.__dialogs = 0; dialog.showOpenDialog = async () => { global.__dialogs++; return { canceled: true, filePaths: [] }; }; });
  await dash.click('#btnOpen2');
  await dash.waitForTimeout(300);
  if (await app.evaluate(() => global.__dialogs) !== 1) errors.push('"Choose .dem file" did not open the file dialog');
  await dash.click('#btnSample2');
  await dash.waitForFunction(() => !document.getElementById('app').hidden && document.querySelectorAll('#duelTable tbody tr[data-id]').length > 0, null, { timeout: 30000 })
    .catch(() => errors.push('"Try sample data" did not load the sample match'));
  await app.close();
  if (errors.length) { console.error('smoke test failed:\n' + errors.join('\n')); process.exit(1); }
  console.log('smoke test passed');
})().catch((e) => { console.error(e); process.exit(1); });
