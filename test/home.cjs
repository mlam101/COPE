'use strict';
// node test/home.cjs (optional COPE_CACHE_DEMO points to Spirit vs Nemiga on Cache).
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { _electron } = require('playwright');
const { AnalysisCache } = require('../src/main/analysis-cache');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cope-home-'));
const demo = process.env.COPE_CACHE_DEMO;
const shots = process.env.COPE_SCREENSHOTS;
const binary = process.env.COPE_PACKAGED;
let app, page;
const errors = [];
async function launch() {
  app = await _electron.launch({ executablePath: binary || require('electron'),
    args: [...(binary ? [] : [root]), '--user-data-dir=' + profile], cwd: root });
  await app.firstWindow();
  for (const w of app.windows()) if (await w.title() === 'COPE') page = w;
  assert.ok(page);
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => window.Session?.ready);
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function shot(name) {
  if (shots) await page.screenshot({ path: path.join(shots, name + '.png') });
}
async function run() {
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ autoInstallGsi: false, language:'fr', gsiPort: 0, netconPort: 0 }));
  await launch();
  await page.waitForSelector('#btnOpen2');
  assert.equal(await page.isVisible('#btnOpen2'), true);
  await page.waitForFunction(() => S.settings && window.Experience && document.body.classList.contains('basic'));
  await page.waitForTimeout(300);
  await shot('accueil');
  await page.click('#learn');
  await page.click('#tourContent button:has-text("Alex")');
  await page.click('#tourContent button:has-text("Rio")');
  await shot('apprentissage');
  await page.click('#tourContent button:last-child');
  await page.click('#goNext');
  await page.click('#checkGame');
  await page.waitForSelector('#checks .check');
  assert.equal(await page.locator('#checks .check').count(),9);
  await shot('diagnostic');
  await page.keyboard.press('Escape');
  await page.selectOption('#lang','en');
  await page.waitForSelector('#btnOpen2:has-text("Open demo")');
  await page.click('#btnSettings');
  await page.selectOption('#theme','contrast');
  await page.selectOption('#accent','mint');
  await page.selectOption('#fontScale','1.1');
  await page.waitForFunction(()=>S.settings.theme === 'contrast' && S.settings.accent === 'mint' && S.settings.fontScale === 1.1);
  await page.keyboard.press('Escape');
  await shot('english');
  await page.evaluate(()=>api.setSettings({language:'fr',theme:'midnight',accent:'gold',fontScale:1}));
  await page.waitForSelector('#btnOpen2:has-text("Ouvrir une démo")');
  await page.keyboard.press('F1');
  await page.waitForSelector('#help[open]');
  await page.keyboard.press('Escape');
  await page.evaluate(() => openDemoFile({ name: 'match.txt' }));
  assert.match(await page.textContent('#status'), /archive/);
  const missing = path.join(profile, 'absent.dem');
  await page.evaluate(f => api.openRecent(f), missing);
  await page.waitForSelector('#errorDetail');
  assert.match(await page.textContent('#status'), /introuvable/);
  if (process.env.COPE_NETWORK_SAMPLE) {
    await page.click('#fromLink');
    await page.fill('#address',process.env.COPE_NETWORK_SAMPLE);
    await page.click('#linkForm .primary');
    await page.waitForSelector('#workBar');
    await page.waitForSelector('#teams .pick',{timeout:90000});
    assert.ok(await page.evaluate(()=>S.header.players.length>1));
    console.log('Direct HTTPS import passed');
  }
  if (!demo) return;
  await app.close();
  // Optional copy of a pre-existing, read-only analysis to speed up local checks.
  if (process.env.COPE_TEST_CACHE) {
    const source = new AnalysisCache(process.env.COPE_TEST_CACHE);
    const cache = new AnalysisCache(path.join(profile, 'analysis-cache'));
    const key = source.keyFor(demo).key;
    if (fs.existsSync(source.fileOf(key))) fs.copyFileSync(source.fileOf(key), cache.fileOf(key));
  }
  fs.writeFileSync(path.join(profile, 'session.json'), JSON.stringify({ recent: [
    { file: missing, map: 'de_nuke', rounds: 19, name: 'Test' },
  ] }));
  await launch();
  await page.waitForSelector('.missing');
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, process.env.COPE_ARCHIVE || demo);
  await page.keyboard.press('Control+o');
  if (process.env.COPE_ARCHIVE) await page.waitForSelector('#workBar');
  await page.waitForSelector('#teams .pick', { timeout: 90000 });
  if (path.basename(demo) === 'spirit-vs-nemiga-m1-cache.dem') {
    for (const id of ['teams','playerChoices']) {
      const clubs = await page.locator('#'+id+' .squad').evaluateAll(cols =>
        Object.fromEntries(cols.map(c=>[c.querySelector('h3 span').textContent,
          Array.from(c.querySelectorAll('button'),b=>b.textContent)])));
      assert.equal(clubs['Team Spirit'].length,5);
      assert.equal(clubs['Nemiga Gaming'].length,5);
      assert.ok(clubs['Team Spirit'].some(name=>name.includes('donk')));
      assert.ok(clubs['Nemiga Gaming'].some(name=>name.includes('robo')));
      assert.match(await page.textContent('#'+id+' details'),/torzsi/);
    }
  }
  await shot('joueurs');
  await page.locator('#teams .pick').filter({ hasText: 'donk' }).click();
  await page.waitForSelector('#duelTable tr[data-id="17"]', { timeout: 90000 });
  await page.click('#duelTable tr[data-id="17"]');
  await page.waitForFunction(() => S.selectedDuel === 17);
  assert.equal(await page.locator('.kpi:visible').count(),4);
  await page.focus('.kpi');
  await page.waitForSelector('#coachTip');
  await page.keyboard.press('Escape');
  await shot('duels');
  await page.click('#lockPlayer');
  await page.waitForSelector('#lockPlayer[aria-pressed=true]');
  await page.click('#playerSelect');
  await page.waitForSelector('#playerChoices button[aria-pressed=true]:has-text("donk")');
  await shot('selection');
  await page.keyboard.press('Escape');
  await page.click('#lockPlayer');
  await page.waitForSelector('#lockPlayer[aria-pressed=false]');
  await page.click('#mode');
  await page.waitForFunction(()=>document.querySelectorAll('.kpi').length===12 && !document.body.classList.contains('basic'));
  await page.selectOption('#lang','en');
  await page.waitForSelector('#watch:has-text("Watch in CS2")');
  if (path.basename(demo)==='spirit-vs-nemiga-m1-cache.dem')
    assert.match(await page.textContent('#playerChoices summary'), /Other profiles/);
  const syncLabel = page.locator('label:has(#followCs2)');
  assert.equal((await syncLabel.textContent()).trim(), 'CS2 sync');
  assert.equal(await syncLabel.getAttribute('title'), 'Automatically show the current duel in CS2');
  await shot('expert');
  await page.selectOption('#lang','fr');
  await page.waitForSelector('#watch:has-text("Voir dans CS2")');
  assert.equal((await syncLabel.textContent()).trim(), 'Syncro CS2');
  assert.equal(await syncLabel.getAttribute('title'), 'Afficher automatiquement la fiche du duel en cours dans CS2');
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.demo-info small:has-text("donk")');
  await page.locator('#recentList li').filter({ hasText:'donk' }).locator('.star').click();
  await page.click('#favorites');
  assert.equal(await page.locator('.open-recent').count(), 1);
  await page.fill('#demoSearch', 'unknown');
  assert.ok(await page.isVisible('#noResults'));
  await page.click('#resetSearch');
  await page.fill('#demoSearch', 'donk');
  await shot('bibliotheque');
  await page.click('.open-recent');
  assert.equal(await page.evaluate(() => S.selectedDuel), 17);
  await app.close();
  await launch();
  await page.waitForSelector('.star[aria-pressed=true]');
  assert.equal(await page.evaluate(()=>S.settings.expert),true);
  await page.click('#resumeLast');
  await page.waitForFunction(() => S.settings.resumeLast === true);
  await page.click('.open-recent:has-text("Reprendre")');
  await page.waitForFunction(() => S.selectedDuel === 17 && S.analysis?.player.name === 'donk');
  await app.close();
  await launch();
  await page.waitForFunction(() => S.selectedDuel === 17 && S.analysis?.player.name === 'donk');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w => w.isFocusable()).setContentSize(960, 620));
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.open-recent');
  assert.ok(await page.evaluate(() => $('tab-home').scrollWidth <= $('tab-home').clientWidth));
  await shot('accueil-compact');
}
run().then(() => { assert.deepEqual(errors, []); console.log('Home and navigation passed', demo ? 'with Cache and session restore' : 'on first launch'); })
  .catch(e => { console.error(e, errors); process.exitCode = 1; })
  .finally(async () => {
    if (app) await app.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });
