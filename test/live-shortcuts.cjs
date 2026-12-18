'use strict';
// Opt-in Windows replay test. Only use with a local demo and a dedicated profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);

module.exports = async function checkShortcuts({ page, app }) {
  const pwsh = async (args) =>
    (
      await execFile('powershell.exe', ['-NoProfile', '-NonInteractive', ...args], {
        windowsHide: true,
        timeout: 35000,
      })
    ).stdout.trim();
  const game = Number(await pwsh(['-Command', '(Get-Process cs2).Id']));

  const keys = ['Left', 'Right', 'Up', 'Down', 'R', 'O', 'E', 'H'];
  const registered = () =>
    app.evaluate(
      ({ globalShortcut }, list) =>
        list.filter((key) => globalShortcut.isRegistered('CommandOrControl+Shift+' + key)),
      keys,
    );
  const state = () =>
    page.evaluate(async () => {
      const { overlayVisible, overlayEdit, settings, sync } = await api.getState(true);
      return {
        visible: overlayVisible,
        edit: overlayEdit,
        offset: sync.offsetTicks,
        widgets: Object.values(settings.widgets)
          .map((w) => +w.visible)
          .join(''),
        tick: currentTick(),
        seeking: sync.awaitingSeek,
        connected: sync.netcon,
      };
    });
  async function press(key, test, pid = game) {
    const before = await state();
    assert(before.connected);
    const output = await pwsh(['-File', path.join(__dirname, 'replay-keys.ps1'), String(pid), key]);
    if (output) console.log(output);
    for (let i = 0; i < 100; i++) {
      await page.waitForTimeout(100);
      const after = await state();
      if (!after.seeking && test(after, before)) {
        console.log('PASS', key, after.tick, after.offset, after.visible, after.edit, after.widgets);
        return;
      }
    }
    assert.fail(
      key + ' failed ' + JSON.stringify({ before, after: await state(), registered: await registered() }),
    );
  }
  async function expectKeys(expected) {
    for (let i = 0; i < 120; i++) {
      if ((await registered()).join() === expected.join()) return;
      await page.waitForTimeout(100);
    }
    assert.deepEqual(await registered(), expected);
  }
  await expectKeys(keys);
  await page.evaluate(async () => {
    await api.demoCmd({ type: 'pause' });
    await api.lockPlayer(S.analysis.player.steamid, true);
    await api.toggleOverlay(true);
  });
  await press('Up', (a, b) => a.offset === b.offset + 16);
  await press('Down', (a, b) => a.offset === b.offset - 16);
  await press('H', (a, b) => a.widgets !== b.widgets);
  await press('O', (a) => !a.visible);
  await press('O', (a) => a.visible);
  await press('E', (a) => a.edit);
  await expectKeys(['O', 'E', 'H']);
  const overlay = app.windows().find(w => w.url().includes('/overlay/'));
  const grip = await overlay.locator('[data-key="chip"] > .w-handle').boundingBox();
  assert(grip, 'The edit grip must be visible');
  const start = await overlay.locator('#chip').boundingBox();
  const x = grip.x + grip.width/2, y = grip.y + grip.height/2;
  await overlay.mouse.move(x, y);
  await overlay.mouse.down();
  await overlay.mouse.move(x+8, y+7, {steps:3});
  await overlay.mouse.up();
  await overlay.waitForFunction(left => O.settings.widgets.chip.x === left, start.x+8, {timeout:3000});
  console.log('PASS overlay drag with CS2 active');
  await press('E', (a) => !a.edit);
  await expectKeys(keys);
  const [previous, contact, next] = await page.evaluate(() =>
    S.analysis.duels.slice(15, 18).map((d) => d.firstContactTick),
  );
  const lead = await page.evaluate(() => S.settings.preRollSec * 64);
  const seek = async () => {
    assert((await page.evaluate((t) => api.gotoTick(t, false, true), contact)).ok);
    await page.waitForFunction((t) => Math.abs(currentTick() - t) < 5 && !S.sync.awaitingSeek, contact);
  };
  await seek();
  await press('R', (a) => Math.abs(a.tick - (contact - lead)) < 5);
  await seek();
  await press('Left', (a) => Math.abs(a.tick - (previous - lead)) < 5);
  await seek();
  await press('Right', (a) => Math.abs(a.tick - (next - lead)) < 5);
  await press('AltTab', (a, b) => a.tick === b.tick);
};
