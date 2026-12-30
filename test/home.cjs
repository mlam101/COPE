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
  for (const w of app.windows()) if (await w.title() === 'DuelLens') page = w;
  assert.ok(page);
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => window.Session?.ready);
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function shot(name) {
  if (shots) await page.screenshot({ path: path.join(shots, name + '.png') });
}
async function checkFreehand() {
  const count = () => page.textContent('#rvDrawingCount');
  const strokes = () => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('coach.'))
    .flatMap(key => JSON.parse(localStorage[key])?.notes ?? []));
  const pencil = '[data-tool=freehand]';
  assert.match(await page.getAttribute(pencil, 'title'), /Dessin libre/);
  await page.click('#rvPlus');
  await page.click(pencil);
  const { x, y, width } = await page.locator('#rvBoard').boundingBox();
  const pos = (a,b) => [x + width*a, y + width*b];
  const start = pos(.4,.4);
  await page.mouse.move(...start);
  await page.mouse.down();
  for (const point of [pos(.57,.33), pos(.61,.44), pos(.55,.53), pos(.47,.5), start])
    await page.mouse.move(...point, {steps: 6});
  await page.mouse.up();
  const [loop] = await strokes();
  assert.equal(loop.tool, 'freehand');
  assert(loop.points.length >= 6);
  assert(await page.evaluate(n => MarkEditor.validGeometry(n) &&
    !MarkEditor.validGeometry({...n, points: [[-1, 0]]}) &&
    !MarkEditor.validGeometry({...n, points: []}), loop));
  await page.mouse.click(...start);
  assert.equal((await strokes())[1].points.length, 1);
  await page.click('#rvUndo');
  assert.deepEqual(await strokes(), [loop]);
  await page.click('[data-tool=pointer]');
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(start[0]+35, start[1]+15, {steps: 4});
  await page.mouse.up();
  const [moved] = await strokes();
  assert(moved.points[0][0] > loop.points[0][0]);
  assert.equal(moved.points.length, loop.points.length);
  await shot('freehand');
  await page.mouse.click(start[0]+35, start[1]+15, {button:'right'});
  assert.equal(await count(), '0');
  await page.click('#rvUndo');
  assert.deepEqual(await strokes(), [moved]);
  await page.click('#rvRedo');
  assert.equal(await count(), '0');
  await page.click('#rvZoom');
  await page.click('[data-tool=arrow]');
}
async function run() {
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ autoInstallGsi: false, gsiPort: 0, netconPort: 0 }));
  await launch();
  await page.waitForSelector('#btnOpen2');
  assert.equal(await page.isVisible('#btnOpen2'), true);
  await page.waitForFunction(() => S.settings && window.Experience && document.body.classList.contains('basic'));
  await page.waitForTimeout(300);
  assert.equal(await page.inputValue('#lang'), 'en');
  await page.waitForSelector('#btnOpen2:has-text("Open demo")');
  await page.selectOption('#lang','fr');
  await page.waitForSelector('#btnOpen2:has-text("Ouvrir une démo")');
  await shot('accueil');
  assert.equal(await page.isVisible('[data-tab="review"]'), false);
  await page.click('#navProgress');
  await page.click('[data-pct="100"]');
  assert(await page.isVisible('#tab-lab .lab'));
  assert.equal(await page.textContent('#labPct'), '100%');
  await page.check('#labCrouch');
  assert.equal(await page.inputValue('#labSpeed'), '34');
  assert.equal(await page.textContent('#labValue'), '4.81 mrad');
  await page.check('#labWalk');
  await page.fill('#labSpeed', '39');
  assert.equal(await page.textContent('#labValue'), '20.76 mrad');
  await page.click('#labModes [data-mode=transition]');
  assert.equal(await page.inputValue('#labStart'), '39');
  await page.fill('#labPhase', '50');
  assert.equal(await page.textContent('#labCurrent'), '36.5% · 78.47 u/s');
  await page.uncheck('#labRelease');
  await page.fill('#labPhase', '100');
  assert.equal(await page.textContent('#labValue'), '4.81 mrad');
  await page.click('#labPlay');
  await page.waitForFunction(() => +document.querySelector('#labPhase').value > 0);
  await page.click('#labModes [data-mode=demo]');
  await page.waitForSelector('#labStatus:has-text("Ouvre une démo")');
  await page.click('#labModes [data-mode=steady]');
  await page.check('#labCrouch');
  assert.equal(await page.locator('.rc-head b').first().textContent(), 'Courte distance');
  assert.equal(await page.isVisible('.rule-toggle'), false);
  await page.waitForSelector('#labSource[data-source]');
  assert.match(await page.textContent('#labOrigin'), /Jeu installé|Dernières valeurs connues|Valeurs intégrées/);
  const source = await page.getAttribute('#labSource', 'data-source');
  await shot('dispersion');
  await page.uncheck('#labCrouch');
  const profiles = await page.evaluate(() => {
    const seen = [];
    for (const group of document.querySelectorAll('#labGroups button')) {
      group.click();
      for (const weapon of document.querySelectorAll('#labWeapon button:not([hidden])')) {
        weapon.click();
        const alt = document.getElementById('labAlt');
        const check = () => {
          const svg = document.querySelector('#labCurve svg');
          if (!svg || /NaN|Infinity/.test(svg.outerHTML) || document.querySelectorAll('.rc-svg').length !== 3 ||
            document.getElementById('labName').textContent !== weapon.textContent) throw Error(weapon.textContent);
          seen.push(weapon.dataset.key + ':' + alt.checked);
        };
        check();
        if (!alt.parentElement.hidden) { alt.click(); check(); }
      }
    }
    return seen;
  });
  assert.equal(new Set(profiles).size, 46);
  assert.equal(await page.locator('.rc-head .dim').last().textContent(), '120 unités');
  await page.click('#labGroups [data-key=sniper]');
  await page.click('#labWeapon [data-key=awp]');
  await page.click('[data-pct="0"]');
  assert.equal(await page.textContent('#labValue'), '2.00 mrad');
  await page.uncheck('#labAlt');
  assert.equal(await page.textContent('#labValue'), '80.80 mrad');
  await page.fill('#labParams [data-p=base]', '5');
  await page.press('#labParams [data-p=base]', 'Enter');
  await page.locator('#labParams [data-p=base]').blur();
  assert.equal(await page.textContent('#labValue'), '5.00 mrad');
  assert.equal(await page.getAttribute('#labSource','data-source'), 'custom');
  await page.click('#labParams button');
  assert.equal(await page.getAttribute('#labSource','data-source'), source);
  assert.equal(await page.textContent('#labValue'), '80.80 mrad');
  await page.click('#labGroups [data-key=rifle]');
  await page.click('#labWeapon [data-key=ak47]');
  await page.click('[data-pct="52"]');
  assert.equal(await page.textContent('#labValue'), '58.07 mrad');
  await shot('spread-walk');
  await page.selectOption('#lang', 'en');
  await page.waitForSelector('#labGroups button:has-text("Rifles")');
  await page.waitForSelector('#labWalkKey:has-text("Walking (Shift)")');
  assert.match(await page.textContent('#labOrigin'), /Installed game|Last known values|Built-in values/);
  if (shots) await page.locator('#tab-lab .lab').screenshot({ path: path.join(shots, 'spread.png') });
  await page.selectOption('#lang', 'fr');
  await page.waitForSelector('#labWalkKey:has-text("Marche (Maj)")');
  await page.uncheck('#labWalk');
  assert.equal(await page.textContent('#labValue'), '135.43 mrad');
  await page.click('[data-pct="100"]');
  await page.check('#labCrouch');
  await page.click('[data-tab="home"]');
  await page.click('#fromLink');
  await page.fill('#address', 'http://example.invalid/demo.dem');
  assert.equal(await page.locator('#address').evaluate(el => el.validity.valid), false);
  await page.keyboard.press('Escape');
  await page.click('#learn');
  await page.click('#tourContent button:has-text("Alex")');
  await page.click('#tourContent button:has-text("Rio")');
  await shot('apprentissage');
  await page.click('#tourContent button:last-child');
  await page.click('#goNext');
  await page.click('#gameMenuButton');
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
  if (process.env.COPE_MULTI_ARCHIVE) {
    await app.evaluate(({dialog}, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, process.env.COPE_MULTI_ARCHIVE);
    await page.click('#btnOpen2');
    await page.waitForSelector('#entryList button');
    assert((await page.locator('#entryList button').count()) >= 2);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#btnOpen2:enabled');
    await page.click('#btnOpen2');
    await page.locator('#entryList button').first().click();
    await page.waitForSelector('#teams .pick', {timeout: 90000});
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
  assert.equal(await page.inputValue('#lang'), 'fr');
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
  assert.equal(await page.isVisible('#playerSelect'), false);
  assert.equal(await page.isVisible('#mode'), false);
  await page.locator('#teams .pick').filter({ hasText: 'donk' }).click();
  await page.waitForSelector('#rvBoard', {timeout:120000});
  await checkFreehand();
  await page.click('#navProgress');
  const header = () => page.evaluate(() => ['fileInfo', 'playerSelect', 'btnBookmarks', 'gameMenuButton', 'btnReplay']
    .map(id => document.getElementById(id).getBoundingClientRect().toJSON()));
  const initialHeader = await header();
  const navY = (await page.locator('#tab-review .rvNav').boundingBox()).y;
  await page.click('.rvNav [data-go="16"]');
  await page.waitForSelector('#rvLabSlot #labCurve svg');
  assert.equal(await page.locator('.rvNav button:visible').count(),4);
  assert.deepEqual(await header(), initialHeader);
  assert.equal((await page.locator('.rvNav').boundingBox()).y, navY);
  await page.click('#btnBookmarks');
  await page.waitForSelector('#bookmarks[open]');
  assert(await page.evaluate(() => {
    const box = document.getElementById('bookmarks').getBoundingClientRect();
    return Math.abs(box.right - innerWidth) < 1 && box.top === 0;
  }));
  await shot('bookmarks-drawer');
  await page.keyboard.press('Escape');
  await page.click('#rvLabSlot [data-pct="100"]');
  await page.selectOption('#lang','en');
  await page.waitForSelector('.rvNav [aria-pressed=true]:has-text("Spread")');
  await page.waitForSelector('#rvLabSlot .rc-head b:has-text("Close range")');
  await page.click('.rvNav [data-go="13"]');
  await page.waitForSelector('#tab-review [data-go="13"][aria-pressed=true]');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForSelector('.rvNav [data-go="16"][aria-pressed=true]');
  assert.equal(await page.textContent('#labPct'), '100%');
  await page.selectOption('#lang','fr');
  await page.waitForSelector('.rvNav [data-go="16"]:has-text("Dispersion")');
  await page.waitForSelector('#rvLabSlot .rc-head b:has-text("Courte distance")');
  const catalog = await page.evaluate(() => api.weaponCatalog());
  assert.equal(catalog.demo.patch, '14200');
  assert.equal(await page.isVisible('#labEstimate'), !catalog.demo.exact);
  if (!catalog.demo.exact) {
    assert.match(await page.textContent('#labEstimate'), /14200.*estimés/);
  }
  await shot('progress-spread');
  await page.click('.rvNav [data-go="9"]');
  await page.waitForSelector('#rvSearch');
  await page.click('[data-tab=review]');
  await page.click('.rvNav [data-go="1"]');
  await page.click('#duelTable tr[data-id="17"]');
  await page.waitForFunction(() => S.selectedDuel === 17);
  const sizes = () => page.evaluate(() => ['#rvTableSlot', '.rvPlot', '.rvDetails']
    .map(selector => document.querySelector(selector).getBoundingClientRect().height));
  const proportions = async () => {
    const values = await sizes();
    const sum = values.reduce((a, b) => a + b);
    return values.map(n => n / sum);
  };
  const drag = async (index, delta) => {
    const r = await page.locator('.rvSplitGrip').nth(index).boundingBox();
    await page.mouse.move(r.x + 45, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(r.x + 45, r.y + r.height / 2 + delta, {steps: 6});
    await page.mouse.up();
  };
  const initial = await sizes();
  await drag(0, 25);
  const intermediate = await sizes();
  assert(Math.abs(intermediate[0] - initial[0] - 25) < 2);
  assert(Math.abs(intermediate[2] - initial[2]) < 2);
  await drag(1, 16);
  const target = await sizes();
  assert(Math.abs(target[2] - intermediate[2] + 16) < 2);
  assert(Math.abs(target[0] - intermediate[0]) < 2);
  const saved = await proportions();
  await page.click('[data-detail=stats]');
  assert(await page.isVisible('#rvDetail-stats .metrics'));
  await page.click('[data-detail=face]');
  assert(await page.isVisible('.rvFace'));
  await page.click('#rvNextDuel');
  assert(await page.isVisible('.rvFace'));
  await page.click('#rvPrevDuel');
  await page.click('[data-detail=shots]');
  assert(await page.isVisible('#rvDetail-shots .shots'));
  assert.deepEqual(await sizes(), target);
  await shot('sequence-custom');
  await page.click('[data-pane=report]');
  assert.equal(await page.locator('.kpi:visible').count(),12);
  await page.focus('.kpi');
  await page.waitForSelector('#coachTip');
  await page.keyboard.press('Escape');
  await shot('duels');
  await page.click('#gameMenuButton');
  assert(await page.isVisible('#btnOverlay'));
  await shot('replay-menu');
  await page.keyboard.press('Escape');
  await page.click('[data-pane=sequence]');
  await page.selectOption('#fOutcome', 'won');
  assert.equal(await page.locator('#duelTable .sel').count(), 1);
  await page.selectOption('#fMove', 'braked-no-input');
  if (!await page.locator('#duelTable tr[data-id]').count()) {
    assert.equal(await page.isVisible('#rvWatchDuel'), false);
    await shot('aucun-duel');
  }
  await page.click('#resetDuels');
  await page.click('#duelTable th[data-k="id"]');
  await page.locator('#duelTable tr[data-id="18"]').click();
  await page.click('#rvNextDuel');
  assert.equal(await page.evaluate(() => S.selectedDuel),17);
  await page.click('#duelTable th[data-k="id"]');
  await page.click('#duelTable tr[data-id="17"]');
  if (path.basename(demo) === 'spirit-vs-nemiga-m1-cache.dem') {
    const shown = (tick,count) => page.waitForFunction(([tick,count])=>{
      const c = document.querySelector('#rvBoard');
      return +c?.dataset.tick === tick && +c.dataset.players === count;
    },[tick,count]);
    await page.click('#rvFit');
    await page.uncheck('#rvOthers');
    // Check the players alive at contact, independently of the replay lead-in.
    await page.click('#rvContact');
    await shown(55795,2);
    await page.check('#rvOthers');
    await shown(55795,6);
    await page.click('#duelTable tr[data-id="18"]');
    await page.click('#rvContact');
    await shown(62675,10);
    await page.uncheck('#rvOthers');
    await shown(62675,2);
    await page.click('#duelTable tr[data-id="17"]');
    await page.click('#rvContact');
    await shown(55795,2);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#rvFit[aria-pressed=false]');
  }
  await page.click('#lockPlayer');
  await page.waitForSelector('#lockPlayer[aria-pressed=true]');
  await page.click('#playerSelect');
  await page.waitForSelector('#playerChoices button[aria-pressed=true]:has-text("donk")');
  await shot('selection');
  await page.keyboard.press('Escape');
  await page.click('#lockPlayer');
  await page.waitForSelector('#lockPlayer[aria-pressed=false]');
  await page.click('[data-tab=all]');
  await page.click('#mode');
  await page.click('[data-tab=review]');
  await page.waitForFunction(()=>document.querySelectorAll('.kpi').length===12 && !document.body.classList.contains('basic'));
  await page.selectOption('#lang','en');
  await page.waitForSelector('#rvWatchDuel:has-text("Watch in CS2")');
  if (path.basename(demo)==='spirit-vs-nemiga-m1-cache.dem')
    assert.match(await page.textContent('#playerChoices summary'), /Other profiles/);
  const syncLabel = page.locator('label:has(#followCs2)');
  assert.equal((await syncLabel.textContent()).trim(), 'CS2 sync');
  assert.equal(await syncLabel.getAttribute('title'), 'Automatically show the current duel in CS2');
  await shot('expert');
  await page.selectOption('#lang','fr');
  await page.waitForSelector('#rvWatchDuel:has-text("Voir dans CS2")');
  assert.equal((await syncLabel.textContent()).trim(), 'Syncro CS2');
  assert.equal(await syncLabel.getAttribute('title'), 'Afficher automatiquement la fiche du duel en cours dans CS2');
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.demo-info small:has-text("donk")');
  const activeDemo = page.locator('#recentList li').filter({ hasText: 'Retour au match' });
  await activeDemo.locator('.star').click();
  await page.click('#favorites');
  assert.equal(await page.locator('.open-recent').count(), 1);
  await page.fill('#demoSearch', 'two words');
  assert.deepEqual(await app.evaluate(({globalShortcut}) =>
    ['Left','Right','Up','Down','O','E','H','R'].filter(key =>
      globalShortcut.isRegistered('CommandOrControl+Shift+' + key))), []);
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  assert.equal(await page.locator('#demoSearch').evaluate(el => el.value.slice(el.selectionStart,el.selectionEnd)), 'words');
  await page.keyboard.press('Control+Shift+ArrowRight');
  assert.equal(await page.locator('#demoSearch').evaluate(el => el.selectionStart === el.selectionEnd), true);
  await page.keyboard.press('Alt+ArrowLeft');
  assert(await page.isVisible('#demoSearch'));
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
  await page.waitForFunction(() => S.selectedDuel === 17 && S.analysis?.player.name === 'donk', null, {timeout: 90000});
  await app.close();
  await launch();
  await page.waitForFunction(() => S.selectedDuel === 17 && S.analysis?.player.name === 'donk', null, {timeout: 90000});
  await page.waitForSelector('.rvSplitGrip');
  const restored = await proportions();
  assert(restored.every((n, i) => Math.abs(n - saved[i]) < 0.01));
  const firstGrip = page.locator('.rvSplitGrip').first();
  const beforeKeyboard = await sizes();
  await firstGrip.press('ArrowDown');
  assert(Math.abs((await sizes())[0] - beforeKeyboard[0] - 8) < 1);
  assert.equal(await page.evaluate(() => S.selectedDuel), 17);
  await firstGrip.dblclick();
  assert((await proportions()).every((n, i) => Math.abs(n - [0.27, 0.44, 0.29][i]) < 0.01));
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w => w.isFocusable()).setContentSize(960, 620));
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.open-recent');
  assert.ok(await page.evaluate(() => $('tab-home').scrollWidth <= $('tab-home').clientWidth));
  await shot('accueil-compact');
  await page.click('[data-tab="review"]');
  await page.click('[data-tab="all"]');
  await page.fill('#allSearch','donk');
  await page.click('#allTable tr[data-i]');
  await page.waitForSelector('#rvReplayDuel');
  await shot('duels-compact');
  await page.click('#duelTable tr[data-id="17"]');
  await page.waitForSelector('#rvReplayDuel');
  await shot('fiche-compacte');
  assert(await page.evaluate(() => {
    const main = document.querySelector('.rvWorkspace main');
    return main.scrollHeight <= main.clientHeight + 1;
  }));
  await page.click('.rvPlotInfo');
  assert(await page.isVisible('#rvPlotLegend'));
  await page.keyboard.press('Escape');
  assert(await page.evaluate(() => $('tab-review').scrollWidth <= $('tab-review').clientWidth));
  await page.keyboard.press('ArrowDown');
  assert(await page.evaluate(() => document.activeElement.matches('#duelTable tr.sel')));
  await page.click('[data-tab="home"]');
  await page.click('[data-tab="batch"]');
  await page.selectOption('#lang','en');
  assert.match(await page.getAttribute('.rule-toggle','title'), /Unchecked .*every duel/);
  await page.selectOption('#lang','fr');
  assert.match(await page.getAttribute('.rule-toggle','title'), /Décoché .*tous les duels/);
  assert.match(await page.innerText('#tab-batch'), /Pour suivre un joueur/);
  assert(await page.isDisabled('#btnBatchRun'));
  await app.evaluate(({dialog}, demo) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [demo] });
  }, demo);
  await page.waitForFunction(() => Pool.counts().ready > 0, null, {timeout: 90000});
  await page.click('#btnBatchIndexed');
  await page.locator('#indexedRows input').first().check();
  await page.fill('#indexedGroup', 'Practice');
  await page.click('#indexedConfirm button');
  await page.click('#btnBatchAdd');
  assert.equal(await page.evaluate(() => V.batchFiles.length), 1);
  assert.equal(await page.textContent('.bf-head b'), 'Practice');
  await page.click('[data-edit-group="Practice"]');
  await page.click('#indexedBrowse');
  await page.waitForSelector('#indexedBrowse:enabled');
  assert.equal(await page.textContent('#indexedCount'), '1');
  await page.click('#indexedConfirm button');
  await page.click('#btnBatchRun');
  await page.waitForSelector('#batchTable tr[data-i]', {timeout: 90000});
  await page.waitForSelector('#speedDistCard .sd-chip:has-text("20 dernières cartes")');
  await page.fill('#batchSearch', 'donk');
  await page.click('#batchTable tr[data-i]');
  assert(await page.isEnabled('#btnBatchCsv'));
  await shot('comparaison');
  await page.click('#batchFiles [data-rm]');
  assert(await page.isHidden('#batchResults'));
  assert(await page.isDisabled('#btnBatchCsv'));
}
run().then(() => { assert.deepEqual(errors, []); console.log('Home and navigation passed', demo ? 'with Cache and session restore' : 'on first launch'); })
  .catch(e => { console.error(e, errors); process.exitCode = 1; })
  .finally(async () => {
    if (app) await app.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });
