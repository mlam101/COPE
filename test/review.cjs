'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { _electron } = require('playwright');
const root = path.resolve(__dirname, '..'),
  dir = process.env.COPE_REVIEW_OUT,
  cache = process.env.COPE_CACHE_DEMO;
const dirIndex = process.env.COPE_REVIEW_INDEX;
if (!dir || !cache) throw Error('Set COPE_REVIEW_OUT and COPE_CACHE_DEMO');
fs.mkdirSync(dir, { recursive: true });
const profile =
  process.env.COPE_REVIEW_PROFILE || fs.mkdtempSync(path.join(require('os').tmpdir(), 'review-'));
fs.mkdirSync(profile, { recursive: true });
fs.writeFileSync(
  path.join(profile, 'settings.json'),
  JSON.stringify({
    autoInstallGsi: false,
    gsiPort: 0,
    netconPort: 0,
    autoUpdate: false,
    language: 'fr',
    resumeLast: false,
  }),
);
let app, p;
const errors = [];
async function run() {
  app = await _electron.launch({
    executablePath: process.env.COPE_PACKAGED || require('electron'),
    args: [...(process.env.COPE_PACKAGED ? [] : [root]), '--user-data-dir=' + profile],
    cwd: root,
  });
  await app.firstWindow();
  p = app.windows().find((w) => w.url().includes('dashboard'));
  await app.evaluate(({ BrowserWindow, dialog }, dir) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('dashboard'));
    w.setContentSize(1590, 1020);
    dialog.showSaveDialog = async (win, opts) => ({
      canceled: false,
      filePath: dir + '/' + opts.defaultPath,
    });
  }, dir);
  p.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text());
  });
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack);
  });
  p.setDefaultTimeout(15000);
  const click = (s) => p.locator(s).first().click(),
    nav = async (i) => {
      if (i === 1) i = 2;
      if (i === 4) return click('#navSession');
      if (i === 15) {
        await click('#navSession');
        return click('#sessionDrawer [data-go="14"]');
      }
      if ([9, 10, 14].includes(i)) await click('#navProgress');
      else if (await p.isHidden('#rvBoard')) await click('[data-tab="review"]');
      if (i === 8) {
        await click('[data-go="5"]');
        return click('[data-sub="trades"]');
      }
      await click('#tab-review [data-go="' + (i - 1) + '"]');
    };
  const shot = async (n) => {
    await p.waitForTimeout(140);
    await p.screenshot({ path: path.join(dir, String(n).padStart(2, '0') + '.png') });
    console.log(n, await p.locator('.rvHead h2').first().textContent());
  };
  await p.waitForFunction(() => window.Session?.ready);
  await p.check('#rvAutoPlay');
  await p.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('coach.'))
      .forEach((k) => localStorage.removeItem(k)),
  );
  const h = await p.evaluate((f) => api.openRecent(f), cache);
  assert(h.ok, h.error);
  const id = h.header.players.find((p) => p.name === 'donk').steamid;
  if (dirIndex) {
    const rank = [
      'red-canids-vs-spirit',
      'g2-vs-spirit',
      'spirit-vs-mouz',
      'falcons-vs-spirit',
      'spirit-vs-nemiga',
    ];
    const rows = fs
      .readdirSync(dirIndex)
      .filter((x) => x.endsWith('.dem.json'))
      .map((x) => JSON.parse(fs.readFileSync(path.join(dirIndex, x))));
    const order = (x) => rank.findIndex((v) => path.basename(x.file).startsWith(v));
    rows.sort((a, b) => order(a) - order(b));
    await app.evaluate(
      ({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
      },
      rows.map((h) => h.file),
    );
    await p.evaluate(() => Pool.pick());
    await p.waitForFunction(() => !Pool.counts().todo, null, { timeout: 600000 });
  }
  await p.evaluate((id) => api.selectPlayer(id), id);
  await p.waitForFunction((id) => S.analysis?.player.steamid === id, id, { timeout: 90000 });
  console.log(
    'Selected',
    await p.evaluate(() => [
      V.tab,
      S.analysis.player.name,
      document.getElementById('tab-review').innerText.slice(0, 200),
    ]),
  );
  if (await p.isHidden('#tab-review')) await click('[data-tab="review"]');
  await p.waitForSelector('#rvBoard,#rvRetry', { timeout: 90000 });
  assert(await p.isVisible('#rvBoard'));
  const boardHandle = await p.locator('#rvBoard').elementHandle();
  assert.equal(await p.evaluate(() => Review.snapshot().page),1);
  await shot('match');
  assert.equal(await p.locator('.rvPersonal').count(),21);
  await click('[data-pane=report]');
  await shot('report');
  assert.equal(await p.locator('#rvStatsSlot .kpi:visible').count(),12);
  await click('#roundStrip .cell[data-id="17"]');
  assert.equal(await p.evaluate(() => Review.snapshot().did), 17);
  assert.equal(await p.getAttribute('#rvPlay', 'data-selection-preview'), 'true');
  await click('#roundStrip .rnum[data-scope="7"]');
  assert.equal(await p.locator('#duelTable tr[data-id]').count(),3);
  await click('#rvAllRounds');
  await p.selectOption('#fOutcome','won');
  await p.selectOption('#fWeapon','ak47');
  await click('#duelTable th[data-k="id"]');
  const filtered = await p.locator('#duelTable tr[data-id]').evaluateAll(rows => rows.map(row=>+row.dataset.id));
  assert(filtered.length > 1 && filtered[0] > filtered[1]);
  await click('#duelTable tbody tr:first-child td.name');
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.evaluate(() => Review.snapshot().did),filtered[1]);
  await click('#rvPrevDuel');
  assert.equal(await p.evaluate(() => S.selectedDuel),filtered[0]);
  await click('#rvNextDuel');
  assert.equal(await p.evaluate(() => Review.snapshot().did),filtered[1]);
  assert.equal(await p.inputValue('#fWeapon'),'ak47');
  await click('#resetDuels');
  await click('#duelTable th[data-k="id"]');
  await click('.rvQuick summary');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('dashboard')).setContentSize(1000,670));
  await shot('duels-small');
  await click('.rvQuick summary');
  assert(await p.isVisible('#rvSpeedChart'));
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('dashboard')).setContentSize(1590,1020));
  await nav(6);
  await p.selectOption('#lang', 'en');
  await p.waitForSelector('.rvNav [aria-pressed=true]:has-text("Advantages")');
  assert.equal(await p.locator('.rvAutoPlay span').textContent(), 'Autoplay');
  await p.selectOption('#lang', 'fr');
  await p.waitForSelector('.rvNav [aria-pressed=true]:has-text("Avantages")');
  await click('[data-round="8"]');
  await click('.rvSteps [data-tick]:nth-child(2)');
  const time = await p.inputValue('#rvTimebar');
  await nav(12);
  await shot('economy');
  const economyRow = (n) => p.locator('.rvEconomy[data-round="' + n + '"]');
  assert.match(await economyRow(4).innerText(), /Avantage perdu/);
  assert.equal(
    (await economyRow(4).locator('.camp').boundingBox()).x,
    (await economyRow(5).locator('.camp').boundingBox()).x,
  );
  assert(await p.locator('.rvEconomy.upset').count());
  await click('#playerSelect');
  await click('#playerChoices button:has-text("robo")');
  await p.waitForSelector('.rvHead small:has-text("robo")');
  assert.match(await economyRow(4).innerText(), /Exploit/);
  await click('#playerSelect');
  await click('#playerChoices button:has-text("donk")');
  await p.waitForSelector('.rvHead small:has-text("donk")');
  assert.equal(await p.inputValue('#rvTimebar'), time);
  await click('.rvFold summary');
  await p.waitForSelector('.rvGear');
  await shot('items');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('dashboard'))
      .setContentSize(1000, 670),
  );
  await shot('compact');
  assert(
    await p.evaluate(
      () => document.body.scrollWidth <= document.body.clientWidth && $('rvBoard').clientHeight >= 180,
    ),
  );
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('dashboard'))
      .setContentSize(1590, 1020),
  );
  assert.equal(await p.inputValue('#rvTimebar'), time);
  assert(await boardHandle.evaluate((el) => el === document.getElementById('rvBoard')));
  await nav(11);
  assert.equal(await p.locator('#rvUtilityScope').count(), 0);
  assert(await p.locator('.rvThrowGroup .rvIcon').count());
  await click('.rvRounds [data-round="20"]');
  const first = p.locator('[data-throw]').first();
  const checkRelease = async () => {
    const release = p.locator('[data-release]').first();
    assert.match(await release.textContent(), /Départ/);
    assert.equal(await p.inputValue('#rvTimebar'), await release.getAttribute('data-release'));
  };
  const top = (await first.boundingBox()).y;
  assert(await p.isChecked('#rvAutoPlay'));
  assert.deepEqual(
    await p.locator('.rvJumpGroups button').evaluateAll((nodes) => nodes.map((el) => el.dataset.group)),
    ['self', 'friendly', 'hostile'],
  );
  await click('[data-group="hostile"]');
  await click('.rvThrowGroup.hostile [data-throw]');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'true');
  assert(await p.isVisible('.rvThrowGroup.hostile [aria-pressed=true]'));
  await click('[data-group="self"]');
  await first.click();
  const releaseTick = +(await p.locator('[data-release]').first().getAttribute('data-release'));
  await p.waitForFunction(t => +$('rvTimebar').value > t, releaseTick);
  await click('#rvPlay');
  const pausedAt = await p.inputValue('#rvTimebar');
  await p.waitForTimeout(100);
  assert.equal(await p.inputValue('#rvTimebar'), pausedAt);
  await p.selectOption('#rvSpeed', '4');
  await click('#rvPlay');
  await p.waitForSelector('#rvPlay[data-playing="false"]');
  const effectTick = +(await p.locator('[data-release]').last().getAttribute('data-release'));
  assert.equal(+(await p.inputValue('#rvTimebar')), effectTick + 3 * 64);
  await p.selectOption('#rvSpeed', '1');
  await first.click();
  assert(+(await p.inputValue('#rvTimebar')) < effectTick);
  await p.uncheck('#rvAutoPlay');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'false');
  await first.click();
  assert(!(await p.isChecked('#rvAutoPlay')));
  await checkRelease();
  const effect = p.locator('[data-release]').last();
  assert.match(await effect.textContent(), /Effet/);
  const impactTick = await effect.getAttribute('data-release');
  assert(+impactTick > +(await p.inputValue('#rvTimebar')));
  await effect.click();
  assert.equal(await p.inputValue('#rvTimebar'), impactTick);
  await first.click();
  await checkRelease();
  await p.locator('[data-throw]').nth(1).click();
  assert.equal((await first.boundingBox()).y, top);
  await click('.rvRounds [data-round="8"]');
  assert(!(await p.isChecked('#rvAutoPlay')));
  await p.check('#rvAutoPlay');
  await click('.rvSteps [data-tick]:nth-child(2)');
  await click('[data-throw]');
  await click('#rvFit');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'true');
  assert.equal(await p.getAttribute('#rvPlay', 'data-selection-preview'), 'true');
  assert.equal(await p.evaluate(() => Review.snapshot().page),10);
  await shot('utility');
  await click('#rvFit');
  await click('#rvPlus');
  assert.equal(await p.textContent('#rvZoom'), '125%');
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await p.inputValue('#rvTimebar'), time);
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForSelector('#rvPathStatus');
  assert.equal(await p.textContent('#rvZoom'), '125%');
  await click('#rvZoom');
  if (process.env.COPE_CHECK_PATH) {
    await p.waitForFunction(
      () => document.querySelector('#rvTrajectory')?.textContent === 'Masquer la trajectoire',
      null,
      { timeout: 120000 },
    );
    await shot('path');
    await click('#rvTrajectory');
    assert.equal(await p.textContent('#rvTrajectory'), 'Afficher la trajectoire');
    await click('#rvTrajectory');
    assert(!(await p.innerText('#tab-review')).includes('Trajectoire indisponible'));
  }
  await click('[data-throw]');
  await p.locator('[data-release]').last().click();
  const atEffect = await p.inputValue('#rvTimebar');
  await p.waitForTimeout(100);
  assert.equal(await p.inputValue('#rvTimebar'), atEffect);
  await click('[data-throw]');
  await p.focus('#rvTimebar');
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'false');
  assert.equal(await p.getAttribute('#rvPlay', 'data-selection-preview'), null);
  assert.equal(await p.locator('.rvNav button').count(),4);
  await click('.rvAdjacent[aria-label="Manche suivante"]' );
  assert.equal(await p.evaluate(() => Review.snapshot().rn), 9);
  await click('.rvAdjacent[aria-label="Manche précédente"]');
  assert.equal(await p.evaluate(() => Review.snapshot().rn), 8);
  assert(await p.locator('.rvRounds .swapped').count());
  await nav(2);
  await click('.rvScope [data-scope="8"]');
  assert(
    await p
      .locator('.rvList [data-duel]')
      .evaluateAll((nodes) =>
        nodes.every((x) => S.analysis.duels.find((d) => d.id === +x.dataset.duel).round === 8),
      ),
  );
  assert.equal(await p.locator('#rvDuel').count(), 0);
  await click('.rvRounds [data-round="20"]');
  await p.selectOption('#rvSpeed', '8');
  await click('.rvList [data-duel="61"]');
  await click('.rvList [data-duel="65"]');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'true');
  await p.waitForSelector('#rvPlay[data-playing="false"]');
  const expectedEnd = await p.evaluate(() => Math.min(+document.getElementById('rvTimebar').max,
    S.analysis.duels.find(d => d.id === 65).lastContactTick));
  assert.equal(+(await p.inputValue('#rvTimebar')), expectedEnd);
  await click('.rvList [data-duel="65"]');
  assert(+(await p.inputValue('#rvTimebar')) < expectedEnd);
  await p.uncheck('#rvAutoPlay');
  assert.equal(await p.getAttribute('#rvPlay', 'data-playing'), 'false');
  await p.selectOption('#rvSpeed', '1');
  await nav(11);
  assert(!(await p.isChecked('#rvAutoPlay')));
  await nav(2);
  for (const id of [61, 62, 65, 63]) {
    await click('.rvList [data-duel="' + id + '"]');
    assert((await p.textContent('#tab-review article h3')).includes('#' + id + ' ·'));
    assert.equal(
      +(await p.inputValue('#rvTimebar')),
      await p.evaluate(id => {
        const d = S.analysis.duels.find(x => x.id === id);
        return Math.max(+document.getElementById('rvTimebar').min, d.startTick);
      }, id),
    );
  }
  await click('#rvAllRounds');
  await click('.rvList [data-duel="17"]');
  await p.waitForSelector('#rvSpeedChart svg');
  const contact = await p.inputValue('#rvTimebar');
  const firstContact = await p.evaluate(() => S.analysis.duels.find(d => d.id === 17).firstContactTick);
  assert(+contact < firstContact);
  await click('#rvContact');
  assert.equal(+(await p.inputValue('#rvTimebar')),firstContact);
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await p.inputValue('#rvTimebar'),contact);
  await p
    .locator('#rvSpeedChart svg rect[fill="transparent"]')
    .last()
    .click({ position: { x: 12, y: 15 } });
  assert.notEqual(await p.inputValue('#rvTimebar'), contact);
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await p.inputValue('#rvTimebar'), contact);
  const track = await p.locator('#rvSpeedChart svg rect[fill="transparent"]').last().boundingBox();
  const scrub = async (f) => p.mouse.move(track.x + f * track.width, track.y + 16, { steps: 5 });
  const currentTick = async () => +(await p.inputValue('#rvTick'));
  await scrub(0.25);
  await p.mouse.down();
  const before = await currentTick();
  await scrub(0.8);
  const after = await currentTick();
  assert(after > before);
  await scrub(0.4);
  const rewind = await currentTick();
  assert(rewind < after && rewind > before);
  await p.mouse.up();
  await scrub(0.6);
  assert.equal(await currentTick(), rewind);
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await currentTick(), +contact);
  await p.fill('#rvTick', String(+contact + 12));
  await p.keyboard.press('Enter');
  assert.equal(+(await p.inputValue('#rvTimebar')), +contact + 12);
  await click('#rvFit');
  assert.equal(await p.evaluate(() => S.selectedDuel), 17);
  await p.waitForSelector('#rvSequence svg');
  assert.equal(await p.evaluate(() => V.tab), 'review');
  assert.equal(await p.getAttribute('#rvFit','aria-pressed'),'true');
  assert.equal(await p.locator('.rvInspect .shots [data-shot]').count(),4);
  assert.equal(await p.locator('.rvInspect .metrics .m').count(),12);
  await p.check('#rvOthers');
  await shot('expanded');
  await p.keyboard.press('Escape');
  assert.equal(await p.getAttribute('#rvFit','aria-pressed'),'false');
  assert.equal(await currentTick(), +contact + 12);
  await click('#rvFit');
  await click('.rvInspect .shots [data-shot="55795"]');
  assert.equal(await currentTick(),55795);
  await shot('shots');
  await click('#rvFit');
  assert.equal(await p.getAttribute('.rvList [aria-pressed=true]', 'data-duel'), '17');
  await click('#navProgress');
  await p.waitForSelector('#rvPeriod');
  await click('[data-tab="home"]');
  await p.keyboard.press('Alt+ArrowLeft');
  await p.waitForSelector('#rvPeriod');
  await click('#playerSelect');
  await click('#playerChoices button:has-text("magixx")');
  await p.waitForSelector('.rvHead small:has-text("magixx")');
  assert(await p.isVisible('#rvPeriod'));
  await click('#playerSelect');
  await click('#playerChoices button:has-text("donk")');
  await p.waitForSelector('.rvHead small:has-text("donk")');
  await nav(1);
  await p.waitForSelector('#rvQueue', { timeout: 90000 });
  await click('.rvQuick summary');
  await click('[data-filter=fast]');
  assert.equal(await p.locator('#duelTable tr[data-id]').count(),12);
  assert.equal(await p.locator('#roundStrip .cell:not(.faded)').count(),12);
  await shot(1);
  await click('#rvAll');
  await click('tr[data-preview="17"] td:nth-child(2)');
  assert(await p.isVisible('tr[data-preview="17"][aria-selected=true]'));
  assert.equal(await p.evaluate(() => Review.snapshot().page), 1);
  await click('tr[data-preview="18"] td:nth-child(2)');
  assert.equal(await p.evaluate(() => Review.snapshot().did), 18);
  await click('tr[data-preview="17"] [data-duel]');
  assert.equal(await p.evaluate(() => Review.snapshot().page), 1);
  await nav(2);
  await click('#rvAllRounds');
  await click('.rvList [data-duel="17"]');
  await shot(2);
  assert(await p.isVisible('#duelTable .rvAction'));
  assert(await p.locator('#duelTable tr.sel').evaluate(row => row.clientHeight < 46));
  await click('[data-pane=weapons]');
  await p.waitForSelector('#speedBuckets svg');
  await shot('weapons');
  await click('[data-pane=sequence]');
  assert.equal(await p.locator('[data-pov]').count(), 2);
  assert(await p.isVisible('[data-tick]'));
  assert.equal(await p.locator('.rvInspect details').count(),0);
  await click('[data-add="17"]');
  assert.equal(await p.locator('[data-add="17"]').count(), 0);
  assert.equal(await p.textContent('#rvSessionCount'), '1');
  assert(await p.isHidden('#sessionDrawer'));
  await click('.rvList [data-duel="18"]');
  await click('[data-add="18"]');
  await nav(4);
  await p.fill('#rvNote0', 'Comparer les deux points de vue');
  await p.locator('#rvNote0').blur();
  await p.fill('#rvQuestion0', 'Quelle information avais-tu à cet instant ?');
  await p.locator('#rvQuestion0').blur();
  await shot(4);
  await click('#rvPlayList');
  await p.waitForTimeout(420);
  await click('#rvPlay');
  await shot(7);
  await click('[data-entry="1"]');
  assert((await p.textContent('#tab-review article h3')).includes('#18'));
  await nav(5);
  const legend = p.locator('.rvHeatLegend span');
  assert.deepEqual(await legend.allTextContents(), ['Gagné', 'Perdu', 'Autre']);
  assert.deepEqual(await legend.locator('i').evaluateAll(dots => dots.map(i => i.style.backgroundColor)),
    ['rgb(134, 239, 174)', 'rgb(255, 104, 99)', 'rgb(255, 206, 101)']);
  await shot(5);
  await p.selectOption('#rvHeat', 'time');
  assert.deepEqual(await legend.allTextContents(), ['Présence']);
  await p.selectOption('#rvHeat', 'all');
  await nav(6);
  await shot(6);
  await nav(8);
  await shot(8);
  await nav(9);
  await shot(9);
  await nav(10);
  assert(await p.isHidden('#rvTitle'));
  await click('[data-choice="result"][value="lost"]');
  await click('[data-choice="over"]');
  await click('#rvNameQuery');
  await p.fill('#rvTitle', 'Défaites en mouvement');
  await click('#rvSaveQ');
  await shot(10);
  await nav(11);
  await shot(11);
  await nav(12);
  await shot(12);
  await nav(2);
  await click('#rvAllRounds');
  await click('.rvList [data-duel="17"]');
  const board = p.locator('#rvBoard'),
    rect = await board.boundingBox();
  const drag = async (a, b, c, d, button = 'left') => {
    await p.mouse.move(rect.x + a * rect.width, rect.y + b * rect.height);
    await p.mouse.down({ button });
    await p.mouse.move(rect.x + c * rect.width, rect.y + d * rect.height, { steps: 10 });
    await p.mouse.up({ button });
  };
  await drag(0.25, 0.55, 0.42, 0.49);
  await drag(0.42, 0.49, 0.43, 0.72);
  await drag(0.25, 0.55, 0.18, 0.52);
  assert.equal(await p.textContent('#rvDrawingCount'), '1');
  const centerX = () => p.evaluate(() => Review.snapshot().center[0]);
  const selectedTool = () => p.getAttribute('[data-tool][aria-pressed=true]', 'data-tool');
  assert.match(await p.getAttribute('[data-tool=pan]', 'title'), /molette/);
  assert.match(await p.getAttribute('[data-tool=erase]', 'title'), /clic droit/);
  await click('#rvPlus');
  const origin = await centerX();
  await drag(.5, .5, .58, .5, 'middle');
  assert((await centerX()) < origin);
  assert.equal(await selectedTool(), 'arrow');
  await click('#rvZoom');
  await click('#rvPlus');
  await click('[data-tool=pan]');
  // Start on the arrow handle. The hand must move the map, never the drawing.
  await drag(.1, .525, .2, .525);
  assert((await centerX()) < origin);
  assert.equal(await selectedTool(), 'pan');
  await click('[data-tool=pan]');
  assert.equal(await selectedTool(), 'arrow');
  await click('#rvZoom');
  await click('[data-tool=erase]');
  await drag(.8, .8, .8, .8);
  assert.equal(await p.textContent('#rvDrawingCount'), '1');
  await drag(.18, .52, .18, .52);
  assert.equal(await p.textContent('#rvDrawingCount'), '0');
  assert.equal(await selectedTool(), 'erase');
  await p.keyboard.press('Control+z');
  assert.equal(await p.textContent('#rvDrawingCount'), '1');
  await p.keyboard.press('Escape');
  assert.equal(await selectedTool(), 'arrow');
  assert.equal(await p.evaluate(() => Review.snapshot().page), 1);
  await click('[data-tool=circle]');
  await drag(0.5, 0.46, 0.59, 0.46);
  await click('[data-tool=note]');
  await drag(0.2, 0.15, 0.55, 0.28);
  await p.fill('#rvText', 'coihzeochzeaz');
  assert(await p.locator('#rvText').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await p.fill('#rvText', 'Contact');
  await p.keyboard.press('Enter');
  await drag(0.35, 0.21, 0.35, 0.21);
  await p.fill('#rvText', 'Contact à revoir');
  await p.keyboard.press('End');
  await p.keyboard.press('Control+Shift+ArrowLeft');
  assert.equal(await p.locator('#rvText').evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'revoir');
  await p.keyboard.press('Control+l');
  assert(await p.isVisible('#rvText'));
  await p.keyboard.press('Control+Shift+ArrowRight');
  await p.keyboard.press('Enter');
  await drag(0.55, 0.28, 0.7, 0.33);
  assert.equal(await p.textContent('#rvDrawingCount'), '3');
  await p.mouse.click(rect.x + 0.18 * rect.width, rect.y + 0.52 * rect.height, { button: 'right' });
  assert.equal(await p.textContent('#rvDrawingCount'), '2');
  await click('#rvUndo');
  await nav(13);
  assert.equal(await p.locator('.rvErase').count(),0);
  await p.click('[data-mark="1"]',{button:'right'});
  assert.equal(await p.locator('[data-mark]').count(),2);
  await click('#rvUndo');
  await click('[data-mark="1"]');
  await p.keyboard.press('Delete');
  assert.equal(await p.locator('[data-mark]').count(), 2);
  await p.keyboard.press('Control+z');
  assert.equal(await p.locator('[data-mark]').count(), 3);
  await p.keyboard.press('Control+y');
  assert.equal(await p.locator('[data-mark]').count(), 2);
  await click('#rvUndo');
  await shot(13);
  await click('#rvImage');
  await p.waitForTimeout(500);
  await nav(14);
  await click('#goalPanel [data-action=new]');
  await click('#goalDialog [data-field=category][value="2"]');
  await click('#goalDialog [data-field=metric][value="win"]');
  await p.fill('#rvTarget', '55');
  await click('#rvGoal');
  await shot(14);
  await click('#goalPanel [data-action=new]');
  await click('#goalDialog [data-field=category][value="4"]');
  await click('#goalDialog [data-field=metric][value="damage"]');
  await click('#goalDialog [data-field=map][value="de_cache"]');
  await click('#rvGoal');
  await click('#goalPanel [data-goal="0"] [data-action=review]');
  await click('#goalDialog [data-action=replay]');
  await p.waitForSelector('#tab-review[data-page="10"] [data-throw][aria-pressed=true]');
  await checkRelease();
  await nav(15);
  await shot(15);
  for (const id of ['CSV', 'Share', 'PDF']) {
    await click('#rv' + id);
    await p.waitForTimeout(850);
  }
  await nav(16);
  await p.locator('#rvTimebar').focus();
  await p.keyboard.press('ArrowRight');
  const previous = +(await p.inputValue('#rvFrom'));
  const range = await p.locator('.rvRange').boundingBox();
  const fraction = await p.evaluate(() => ($('rvFrom').valueAsNumber - +$('rvFrom').min) / (+$('rvFrom').max - +$('rvFrom').min));
  await p.mouse.move(range.x + range.width * fraction - 24, range.y + 10);
  await p.waitForSelector('#rvGhost');
  await p.mouse.down();
  await p.mouse.up();
  const start = +(await p.inputValue('#rvFrom'));
  assert(start < previous);
  await p.focus('#rvUntil');
  await p.keyboard.press('ArrowLeft');
  assert.equal(+(await p.inputValue('#rvUntil')), await currentTick());
  await click('#rvPreview');
  await p.waitForTimeout(140);
  await click('#rvPlay');
  assert((await currentTick()) > start);
  await shot(16);
  await click('#rvClip');
  await p.waitForFunction(() => !document.querySelector('#rvClip').disabled, null, { timeout: 30000 });
  await p.waitForTimeout(500);
  for (const ext of ['png', 'csv', 'json', 'pdf', 'webm'])
    assert(fs.statSync(path.join(dir, 'DuelLens-review.' + ext)).size > 200, ext);
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'DuelLens-review.json')));
  assert.equal(report.notes.length, 3);
  assert(
    Math.abs(report.notes[0].a[0] / 1024 - 0.18) < 0.01 &&
      Math.abs(report.notes[0].b[1] / 1024 - 0.72) < 0.01,
  );
  assert.equal(report.notes[2].text, 'Contact à revoir');
  assert(Math.abs(report.notes[2].b[0] / 1024 - 0.7) < 0.01);
  assert.equal(report.session.length, 2);
  await nav(15);
  const sessionFile = path.join(dir, 'DuelLens-review.json');
  await p.setInputFiles('#rvFile', sessionFile);
  await p.waitForSelector('#actionDialog[open]');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'actionCancel');
  assert.equal(await p.textContent('#actionAccept'), 'Remplacer');
  await shot('replace-session');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#actionDialog', {state:'hidden'});
  await p.setInputFiles('#rvFile', path.join(dir, 'DuelLens-review.json'));
  await click('#actionAccept');
  await p.waitForSelector('#actionDialog', {state:'hidden'});
  await nav(8);
  await click('[data-trade]');
  assert.equal(await p.evaluate(() => Review.snapshot().tradeEvent.tick - Review.snapshot().tick),128);
  await click('[data-pair]');
  await nav(6);
  await click('[data-sub=states]');
  assert(!(await p.locator('#rvStates').count()));
  assert.equal(await p.locator('.rvConversion th abbr[title]').count(), 5);
  const score = p.locator('[data-state="4v5"]');
  await score.scrollIntoViewIfNeeded();
  const scoreTop = (await score.boundingBox()).y;
  await score.click();
  assert.equal((await score.boundingBox()).y, scoreTop);
  assert(await p.locator('.rvHistory [aria-pressed=true]').count());
  await click('#rvStates');
  assert(!(await p.locator('#rvStates').count()));
  await click('[data-sub=moments]');
  await click('[data-lead]');
  assert.equal(await p.evaluate(() => Review.snapshot().page), 5);
  await click('#rvPlay');
  await nav(5);
  await p.selectOption('#rvHeat', 'effects');
  assert.deepEqual(await legend.allTextContents(), ['Effets des grenades']);
  await p.selectOption('#rvHeatRound', '');
  assert.equal(await p.locator('.rvRounds [aria-pressed=true]').count(), 0);
  await click('[data-effect]');
  await checkRelease();
  assert.equal(await p.evaluate(() => Review.snapshot().page), 10);
  assert(await p.isVisible('.rvThrows [aria-pressed=true]'));
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await p.inputValue('#rvHeatRound'), '');
  await board.click();
  await nav(2);
  await click('#rvAllRounds');
  await click('.rvList [data-duel="17"]');
  await click('[data-detail=face]');
  await click('[data-pov]');
  await p.waitForFunction(() => document.querySelector('#rvStatus').textContent.length > 0);
  await nav(1);
  await click('[data-add]');
  assert.equal(await p.textContent('#rvSessionCount'), '3');
  await nav(4);
  await click('[data-remove="2"]');
  assert.equal(await p.textContent('#rvSessionCount'), '2');
  await click('#rvClose');
  if (dirIndex) {
    const files = fs
      .readdirSync(dirIndex)
      .filter((x) => x.endsWith('.dem.json'))
      .map((x) => JSON.parse(fs.readFileSync(path.join(dirIndex, x))));
    const nuke = files.find((h) => h.map === 'de_nuke');
    await nav(9);
    await app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    }, nuke.file);
    await click('#rvIndex');
    await p.waitForFunction(
      () => !Pool.counts().todo && Pool.sources().some((x) => x.map === 'de_nuke' && x.state === 'ready'),
      null,
      { timeout: 600000 },
    );
    console.log('Index', await p.evaluate(() => Pool.counts().ready));
    await nav(10);
    await click('#rvClear');
    await click('[data-choice="map"][value="de_nuke"]');
    await click('[data-result]');
    await p.waitForFunction(
      () =>
        S.header?.meta.map === 'de_nuke' &&
        document.querySelector('.rvList [aria-pressed=true]')?.dataset.duel === '1',
      null,
      { timeout: 180000 },
    );
    await nav(2);
    await click('#rvAllRounds');
    await click('.rvList [data-duel="40"]');
    await click('#rvFit');
    await p.waitForSelector('#rvLayer option[value=auto]', {state:'attached'});
    for (const [time,level] of [[153767,'upper'],[153768,'lower']]) {
      await p.fill('#rvTick',String(time));
      await p.keyboard.press('Enter');
      await p.waitForSelector('#rvBoard[data-floor=' + level + ']');
    }
    await p.selectOption('#rvLayer', 'lower');
    await shot('nuke');
    await click('#rvFit');
    await p.selectOption('#lang', 'en');
    await p.waitForFunction(() => document.documentElement.lang === 'en');
    await nav(1);
    await shot('en');
    assert.match(await p.getAttribute('[data-tool=pan]', 'title'), /middle mouse button/);
    assert.match(await p.getAttribute('[data-tool=erase]', 'title'), /right-click/);
  }
  assert.deepEqual(errors, []);
  console.log('PASS');
}
run()
  .catch(async (e) => {
    console.error(e);
    if (p) {
      console.log((await p.locator('body').innerText()).slice(0, 600));
      await p.screenshot({ path: path.join(dir, 'error.png') });
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await app?.close();
  });
