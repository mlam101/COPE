'use strict';
// Opt-in integration test. Start with Steam running and CS2 closed.
// Use DuelLens's ordinary replay flow and an isolated profile without replacing GSI settings.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { AnalysisCache } = require('../src/main/analysis-cache');
const root = path.resolve(__dirname, '..');
const { COPE_TEST_DEMO: file, COPE_TEST_CACHE: source, COPE_PACKAGED: binary } = process.env;
const liveGsi = process.env.COPE_LIVE_GSI === '1';
assert(
  process.env.COPE_LIVE_REPLAY === '1' && file,
  'Set COPE_LIVE_REPLAY=1 and COPE_TEST_DEMO to launch CS2 in replay mode',
);
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cope-live-'));
let app,
  page,
  started = false;
const errors = [];
const sample = () =>
  page.evaluate(() => ({
    connected: S.sync?.netcon,
    rate: S.sync?.rate,
    tick: currentTick(),
    seeking: S.sync?.awaitingSeek,
    duel: S.selectedDuel,
    board: Number($('rvBoard')?.dataset.tick),
    player: S.analysis?.player.name,
    status: $('pillGsi').textContent,
    message: $('status').textContent.slice(0, 160),
  }));
async function check(label, predicate, arg, timeout = 25000) {
  await page.waitForFunction(predicate, arg, { timeout, polling: 100 });
  console.log(label, await sample());
}
async function run() {
  fs.writeFileSync(
    path.join(profile, 'settings.json'),
    JSON.stringify({
      autoInstallGsi: false,
      gsiPort: liveGsi ? 3555 : 0,
      netconPort: 0,
      autoUpdate: false,
      language: 'en',
      followSpectated: true,
      resumeLast: false,
    }),
  );
  if (source) {
    const cache = new AnalysisCache(source);
    const dst = new AnalysisCache(path.join(profile, 'analysis-cache'));
    const key = cache.keyFor(file).key;
    if (fs.existsSync(cache.fileOf(key))) fs.copyFileSync(cache.fileOf(key), dst.fileOf(key));
  }
  app = await _electron.launch({
    executablePath: binary || require('electron'),
    args: [...(binary ? [] : [root]), '--user-data-dir=' + profile],
    cwd: root,
  });
  await app.firstWindow();
  page = app.windows().find((w) => w.url().includes('dashboard'));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForFunction(() => window.Session?.ready);
  await page.evaluate(() => localStorage.setItem('coach.autoIndex', 'off'));
  const player = await page.evaluate(async (f) => {
    const result = await api.openRecent(f);
    if (!result.ok) throw Error(result.error);
    return result.header.players.find((p) => p.name === 'donk')?.steamid;
  }, file);
  assert(player, 'The reference recording needs donk');
  await page.evaluate((id) => api.selectPlayer(id), player);
  await page.waitForSelector('#rvBoard', { timeout: 150000 });
  const target = await page.evaluate(() => S.analysis.duels.find((d) => d.id === 17)?.firstContactTick);
  assert(Number.isInteger(target));
  const result = await page.evaluate(() => api.startReplay());
  assert(result.ok, result.error);
  started = true;
  console.log('Replay requested', target);
  await check('Playing', () => S.sync?.netcon && currentTick() > 0 && S.sync.rate > 0, null, 135000);
  await page.evaluate(() => api.demoCmd({ type: 'pause' }));
  await check('Paused', () => S.sync.rate === 0 && currentTick() != null);
  const seek = await page.evaluate((t) => api.gotoTick(t, false, true), target);
  console.log('Seek', seek.ok, seek.tick);
  assert(seek.ok);
  await check(
    'Duel at contact',
    (t) =>
      !S.sync.awaitingSeek &&
      S.sync.rate === 0 &&
      S.selectedDuel === 17 &&
      Math.abs(currentTick() - t) < 5 &&
      Math.abs(+$('rvBoard').dataset.tick - currentTick()) <= 1,
    target,
  );
  const start = (await sample()).tick;
  await page.evaluate(() => api.demoCmd({ type: 'resume' }));
  await check('Resumed', (t) => currentTick() > t + 15 && S.sync.rate > 0, start);
  await page.evaluate(() => api.demoCmd({ type: 'timescale', value: 0.25 }));
  await check('Quarter speed', () => Math.abs(S.sync.rate - 0.25) < 0.02);
  const slow = (await sample()).tick;
  await page.waitForTimeout(2000);
  const delta = (await sample()).tick - slow;
  console.log('Ticks in two seconds at quarter speed', delta);
  assert(Math.abs(delta - 32) <= 8);
  await page.evaluate(() => api.demoCmd({ type: 'timescale', value: 1 }));
  await check('Full speed', () => Math.abs(S.sync.rate - 1) < 0.05);
  if (liveGsi) await checkCameraAndBookmark(page, target);
  if (process.env.COPE_LIVE_SHORTCUTS === '1') {
    await require('./live-shortcuts.cjs')({ page, app });
  }
  assert.deepEqual(errors, []);
  console.log('PASS live CS2 replay');
}

async function checkCameraAndBookmark(page, contact) {
  await page.evaluate(() => api.demoCmd({ type: 'pause' }));
  await check('GSI connected', () => S.sync.rate === 0 && S.sync.gsiAge != null && S.sync.gsiAge < 3000);
  for (const name of ['magixx', 'donk']) {
    const confirmed = await page.evaluate(
      async ({ name, contact }) => {
        const { steamid } = S.header.players.find((p) => p.name === name);
        if (!(await api.reviewCamera(S.header.resumeKey, steamid, contact))) return false;
        const { sync } = await api.getState(true);
        return sync.spectating === steamid && sync.anchorTick === contact;
      },
      { name, contact },
    );
    assert(confirmed, 'CS2 did not confirm the camera for ' + name);
  }
  const saved = await page.evaluate(() => api.addBookmark('Live replay test', 1));
  assert(saved.ok, saved.error);
  assert.equal(saved.mark.tick, contact);
  const away = await page.evaluate((t) => api.gotoTick(t + 640, false, true), contact);
  assert(away.ok && away.tick !== contact);
  const restored = await page.evaluate((id) => api.openBookmark(id), saved.mark.id);
  assert(restored.ok, restored.error);
  assert.equal(restored.tick, contact);
  await check(
    'Bookmark restored',
    (t) => currentTick() === t && Number($('rvBoard').dataset.tick) === t,
    contact,
  );
  assert((await page.evaluate((id) => api.removeBookmark(id), saved.mark.id)).ok);
}
run()
  .catch(async (e) => {
    console.error(e.message, errors);
    if (page) console.log(await sample().catch(() => null));
    process.exitCode = 1;
  })
  .finally(async () => {
    if (started && page)
      await page
        .evaluate(async () => {
          if (S.sync?.netcon) {
            await api.demoCmd({ type: 'timescale', value: 1 });
            await api.demoCmd({ type: 'pause' });
          }
        })
        .catch(() => {});
    await app?.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });
