'use strict';
// Supply the artifact directory from review-index.cjs and a separate output directory.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const {
  COPE_POOL_FIXTURES: fixtures,
  COPE_REVIEW_OUT: out,
  COPE_CACHE_DEMO: file,
  COPE_PACKAGED: binary,
} = process.env;
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cope-pool-'));
const items = JSON.parse(fs.readFileSync(path.join(fixtures, 'verified-index.json')));
const id = items[0].player,
  other = '76561199063238565';
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(
  path.join(profile, 'settings.json'),
  JSON.stringify({
    language: 'fr',
    resumeLast: false,
    autoUpdate: false,
    autoInstallGsi: false,
    gsiPort: 0,
    netconPort: 0,
  }),
);
fs.cpSync(path.join(fixtures, 'all'), path.join(profile, 'review-pool-v1'), { recursive: true });
if (process.env.COPE_MATCH_CACHE)
  fs.cpSync(process.env.COPE_MATCH_CACHE, path.join(profile, 'match-v1'), { recursive: true });
if (process.env.COPE_FIXTURE_CACHE)
  fs.cpSync(process.env.COPE_FIXTURE_CACHE, path.join(profile, 'analysis-cache'), { recursive: true });
let app, p;
const errors = [];
async function launch() {
  app = await _electron.launch({
    executablePath: binary || require('electron'),
    args: [...(binary ? [] : [root]), '--user-data-dir=' + profile],
    cwd: root,
  });
  await app.firstWindow();
  p = app.windows().find((w) => w.url().includes('dashboard'));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('dashboard'))
      .setContentSize(1580, 1030),
  );
  p.setDefaultTimeout(45000);
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.stack);
  });
  await p.waitForFunction(
    () =>
      window.Session?.ready &&
      document.readyState === 'complete' &&
      !!document.getElementById('openMode')?.onchange,
  );
}
const snap = async (name) => {
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, name + '.png') });
};
const pick = async (id) => {
  await p.evaluate((id) => api.selectPlayer(id), id);
  await p.waitForFunction((id) => S.analysis?.player.steamid === id, id);
};
const read = async (n) => {
  if (n === 0) {
    await p.waitForSelector('#rvIncludeCurrent');
    assert.match(await p.innerText('#rvSources summary'), /0 \/ 0/);
    assert.equal(await p.locator('.rvKpis').count(), 0);
    return [];
  }
  await p.waitForFunction((n) => +document.querySelector('.rvKpis strong')?.textContent === n, n);
  const data = await p.locator('.rvKpis strong').allTextContents();
  console.log(data.join(' / '));
  return data;
};
async function testBatch() {
  // Start with nine summaries, plus two recent recordings that aren't in the index.
  fs.writeFileSync(
    path.join(profile, 'session.json'),
    JSON.stringify({ recent: items.map(({ file, map }) => ({ file, map })) }),
  );
  await launch();
  const initial = items.filter((x) => !x.file.includes('nemiga'));
  await p.evaluate((rows) => localStorage.setItem('coach.pool.v1', JSON.stringify(rows)), initial);
  await app.close();
  await launch();
  await p.waitForFunction(() => Pool.counts().ready === 9);
  await p.selectOption('#sourceFilter', 'history');
  const boxes = p.locator('.demo-check input');
  const all = p.locator('#selectAllDemos');
  const chosen = async (n) =>
    p.waitForFunction((n) => document.querySelectorAll('.demo-check :checked').length === n, n);
  const waitRows = async (n) =>
    p.waitForFunction((n) => document.querySelectorAll('#recentList .pool-remove').length === n, n);
  const listTop = () => p.evaluate(() => document.getElementById('recent').scrollIntoView());
  await waitRows(9);
  assert.equal(await boxes.count(), 11);
  await listTop();
  await boxes.first().check();
  assert(await all.evaluate((el) => el.indeterminate));
  await p.click('#bulkExclude');
  await p.waitForFunction(() => Pool.counts().enabled === 8);
  await all.check();
  await chosen(11);
  assert.match(await p.innerText('#bulkIndex'), /2$/);
  assert.match(await p.innerText('#bulkInclude'), /1$/);
  assert.match(await p.innerText('#bulkExclude'), /8$/);
  assert.match(await p.innerText('#bulkRemove'), /9$/);
  await snap('bulk-mixed');
  await p.click('#bulkIndex');
  await waitRows(11);
  await p.waitForFunction(() => Pool.counts().ready === 11);
  assert.equal(await p.evaluate(() => Pool.counts().enabled), 10);
  await chosen(0);
  await all.check();
  await p.click('#bulkInclude');
  await p.waitForFunction(() => Pool.counts().enabled === 11);
  await all.check();
  await p.fill('#demoSearch', 'nemiga');
  await chosen(2);
  assert.equal(await boxes.count(), 2);
  await p.click('#bulkExclude');
  await p.waitForFunction(() => Pool.counts().enabled === 9);
  await p.waitForFunction(
    () =>
      document.querySelectorAll('#recentList .pool-action').length === 2 &&
      [...document.querySelectorAll('#recentList .pool-action')].every((el) => el.textContent.includes('Inclure')),
  );
  await all.check();
  await p.click('#bulkInclude');
  await p.waitForFunction(() => Pool.counts().enabled === 11);
  await p.fill('#demoSearch', '');
  await chosen(0);
  await boxes.nth(1).check();
  await boxes.nth(3).check();
  await listTop();
  await snap('bulk-selection');
  await p.click('#bulkRemove');
  assert.equal(await p.locator('#removeName span').count(), 2);
  await p.keyboard.press('Escape');
  await chosen(2);
  assert.equal(await p.evaluate(() => Pool.counts().ready), 11);
  await p.click('#clearSelection');
  await chosen(0);
  await p.fill('#demoSearch', 'nemiga');
  await all.check();
  await p.click('#bulkRemove');
  await snap('bulk-confirm');
  await p.click('#confirmRemove');
  await waitRows(0);
  assert.equal(await p.evaluate(() => Pool.counts().ready), 9);
  for (const entry of items) {
    const cached = path.join(profile, 'review-pool-v1', entry.key + '.json');
    assert.equal(fs.existsSync(cached), !entry.file.includes('nemiga'));
    assert(fs.existsSync(entry.file));
  }
  await app.close();
  await launch();
  await p.waitForFunction(() => Pool.counts().ready === 9);
  assert.equal(await p.evaluate(() => Pool.sources().length), 9);
  await p.selectOption('#sourceFilter', 'history');
  await p.fill('#demoSearch', 'nemiga');
  await p.selectOption('#lang', 'en');
  await p.waitForFunction(() => document.documentElement.lang === 'en');
  await p.check('#selectAllDemos');
  await chosen(2);
  assert.match(await p.innerText('#bulkIndex'), /^Index .*2$/);
  assert(await p.isDisabled('#bulkRemove'));
  await listTop();
  await snap('bulk-english');
  assert.deepEqual(errors, []);
  console.log('PASS bulk selection, mixed index, tracking, filtering, removal and restart');
}
async function run() {
  if (process.env.COPE_BULK_ONLY) return testBatch();
  await launch();
  assert.equal(await p.inputValue('#openMode'), 'auto');
  await p.selectOption('#openMode', 'off');
  await app.close();
  await launch();
  assert.equal(await p.inputValue('#openMode'), 'off');
  await snap('without-index');
  assert((await p.evaluate((f) => api.openRecent(f), file)).ok);
  await pick(id);
  await p.click('#navProgress');
  await read(0);
  await pick(other);
  await read(0);
  assert.equal(await p.evaluate(() => Pool.sources().length), 0);
  assert(await p.isVisible('#rvIncludeCurrent'));
  await p.click('[data-tab="home"]');
  await p.selectOption('#openMode', 'auto');
  assert.equal(await p.inputValue('#openMode'), 'auto');
  assert.equal(await p.evaluate(() => Pool.sources().length), 0);
  console.log('Read without indexing OK');
  await p.evaluate(
    (items) => localStorage.setItem('coach.history.' + items[0].player, JSON.stringify(items)),
    items,
  );
  await app.close();
  await launch();
  await p.waitForFunction(() => Pool.counts().ready === 11);
  console.log('Migrated');
  await p.click('[data-tab="batch"]');
  await p.click('#btnBatchIndexed');
  assert.equal(await p.locator('#indexedRows input').count(), 11);
  await p.fill('#indexedFind', 'donk');
  assert.equal(await p.locator('#indexedRows input').count(), 11);
  await p.locator('#indexedRows input').first().check();
  await p.fill('#indexedFind', 'no-such-map');
  assert(await p.isVisible('#indexedNone'));
  assert.equal(await p.textContent('#indexedCount'), '1');
  await p.fill('#indexedFind', '');
  await p.fill('#indexedGroup', 'Before');
  await snap('indexed-chooser');
  await p.click('#indexedConfirm button');
  await p.click('#btnBatchIndexed');
  assert.equal(await p.locator('#indexedRows :disabled').count(), 1);
  await p.check('#indexedAll');
  assert.equal(await p.textContent('#indexedCount'), '10');
  await p.fill('#indexedGroup', 'After');
  await p.click('#indexedConfirm button');
  assert.deepEqual(await p.locator('.bf-head b').allTextContents(), ['Before', 'After']);
  assert.equal(await p.evaluate(() => V.batchFiles.length), 11);
  await snap('indexed-groups');
  const groupSizes = () => p.evaluate(() => V.batchFiles.reduce((sizes, f) => {
    sizes[f.group] = (sizes[f.group] || 0) + 1;
    return sizes;
  }, {}));
  await p.click('[data-edit-group="Before"]');
  assert.equal(await p.locator('#indexedRows :checked').count(), 1);
  await p.locator('#indexedRows input').nth(1).check();
  await p.fill('#indexedGroup', 'After');
  assert(await p.isDisabled('#indexedConfirm button'));
  await p.fill('#indexedGroup', 'Baseline');
  await snap('edit-members');
  await p.click('#indexedConfirm button');
  assert.deepEqual(await groupSizes(), {Baseline: 2, After: 9});
  await p.click('[data-edit-group="Baseline"]');
  await p.locator('#indexedRows input').first().uncheck();
  await p.keyboard.press('Escape');
  assert.deepEqual(await groupSizes(), {Baseline: 2, After: 9});
  await p.click('[data-edit-group="Baseline"]');
  await p.locator('#indexedRows input').first().uncheck();
  await p.click('#indexedConfirm button');
  assert.deepEqual(await groupSizes(), {Baseline: 1, After: 9});
  await p.click('[data-edit-group="After"]');
  await p.locator('#indexedRows input:not(:checked)').first().check();
  await p.click('#indexedConfirm button');
  assert.deepEqual(await groupSizes(), {Baseline: 1, After: 10});
  assert.equal(await p.evaluate(() => Pool.counts().ready), 11);
  await p.locator('#batchFiles [data-rm]').first().click();
  await p.click('#batchFiles [data-rm]');
  if (process.env.COPE_COMPARE_PAIR) {
    for (const [index, group] of [[9, 'Cache'], [10, 'Nuke']]) {
      await p.click('#btnBatchIndexed');
      await p.locator('#indexedRows input').nth(index).check();
      await p.fill('#indexedGroup', group);
      await p.click('#indexedConfirm button');
    }
    await p.click('#btnBatchRun');
    await p.waitForSelector('#batchTable tr[data-i]', {timeout: 300000});
    assert.deepEqual(await p.evaluate(() => V.batch.demos.map(d => d.ok)), [true, true]);
    assert.equal(await p.evaluate(() => V.batch.groups.length), 2);
    await p.fill('#batchSearch', 'donk');
    assert.equal(await p.locator('#batchTable tr[data-i]').count(), 2);
    await p.locator('#batchTable tr[data-i]').first().click();
    const counts = () => p.evaluate(() => V.batch.players.filter(r => r.name === 'donk').map(r => r[V.rules].shotsFired));
    const restricted = await counts();
    await p.uncheck('#copeRules');
    const full = await counts();
    assert(full.every((n, i) => n > restricted[i]));
    console.log('Indexed comparison shot counts', restricted, full);
    await p.evaluate(() => document.getElementById('tab-batch').scrollTop = 0);
    await snap('comparison-pair');
    const csv = path.join(profile, 'comparison.csv');
    await app.evaluate(({dialog}, filePath) => {
      dialog.showSaveDialog = async () => ({canceled: false, filePath});
    }, csv);
    await p.click('#btnBatchCsv');
    await p.waitForFunction(() => V.rules === 'all');
    for (let i = 0; i < 80 && !fs.existsSync(csv); i++) await p.waitForTimeout(100);
    const lines = fs.readFileSync(csv, 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, await p.evaluate(() => V.batch.players.length + 1));
    assert.equal(lines.filter(row => row.includes('donk')).length, 2);
    await p.selectOption('#lang', 'en');
    await p.waitForSelector('#speedDistCard .sd-chip:has-text("last 20 maps")');
    assert.match(await p.innerText('#tab-batch'), /To track a player/);
    await p.selectOption('#lang', 'fr');
    await p.waitForSelector('#speedDistCard .sd-chip:has-text("20 dernières cartes")');
    await p.check('#copeRules');
    await p.click('#btnBatchIndexed');
    await p.locator('#indexedRows input').nth(7).check();
    await p.fill('#indexedGroup', 'Dust2');
    await p.click('#indexedConfirm button');
    assert(await p.isHidden('#batchResults'));
    await p.click('#btnBatchRun');
    await p.waitForSelector('#batchTable tr[data-i]', {timeout: 300000});
    assert.equal(await p.evaluate(() => V.batch.groups.length), 3);
    await p.fill('#batchSearch', 'donk');
    assert.equal(await p.locator('#batchTable tr[data-i]').count(), 3);
    assert.equal(await p.locator('#gm0 .hb').count(), 3);
    await snap('comparison-three');
    await p.click('[data-edit-group="Nuke"]');
    await p.fill('#indexedGroup', 'Nuke test');
    await p.click('#indexedConfirm button');
    assert(await p.isDisabled('#btnBatchCsv'));
    assert(await p.isHidden('#batchResults'));
    await p.locator('#batchFiles [data-rm]').first().click();
    await p.locator('#batchFiles [data-rm]').first().click();
    await p.click('#batchFiles [data-rm]');
  }
  await p.click('[data-tab="home"]');
  assert((await p.evaluate((f) => api.openRecent(f), file)).ok);
  await pick(id);
  await p.click('#navProgress');
  assert.equal((await read(11))[1], '675');
  await snap('donk');
  await p.click('#rvPeriod [value="de_cache"]');
  await read(1);
  await p.click('#rvPeriod [value="de_nuke"]');
  await read(1);
  await p.click('#rvPeriod [value="de_nuke"]');
  await read(11);
  await pick(other);
  assert.equal((await read(11))[1], '613');
  await snap('magixx');
  await p.click('#rvSources summary');
  await snap('sources');
  assert.equal(await p.locator('#rvSources tbody tr').count(), 11);
  await p.click('#rvLibrary');
  await p.waitForFunction(() => document.querySelectorAll('#recentList li').length === 11);
  await p.fill('#demoSearch', 'magixx');
  assert.equal(await p.locator('#recentList li').count(), 11);
  await snap('library');
  await p.locator('.pool-action').first().click();
  await p.waitForFunction(() => Pool.counts().enabled === 10);
  await p.click('#navProgress');
  await read(10);
  await p.click('#rvLibrary');
  await p.waitForFunction(() => document.querySelector('.pool-action')?.textContent === 'Inclure dans le suivi');
  await p.locator('.pool-action').first().click();
  await p.waitForFunction(() => Pool.counts().enabled === 11);
  await p.click('#navProgress');
  await read(11);
  await p.click('#tab-review [data-go="9"]');
  assert.match(await p.innerText('#rvCount'), /^613 /);
  assert.equal(await p.locator('#rvMatches tr').count(), 150);
  await p.click('#rvMoreResults');
  assert.equal(await p.locator('#rvMatches tr').count(), 300);
  await snap('search');
  const opponent = await p.innerText('#rvMatches tr:first-child td:nth-child(5)');
  await p.fill('#rvenemy', opponent.toUpperCase());
  assert(await p.isHidden('#rvTitle'));
  const names = await p.locator('#rvMatches td:nth-child(5)').allTextContents();
  assert(names.length && names.every(name => name.toUpperCase().includes(opponent.toUpperCase())));
  await p.click('[data-sort="damage"]');
  await p.click('[data-sort="damage"]');
  const values = (await p.locator('#rvMatches td:nth-child(9)').allTextContents()).map(Number);
  assert.deepEqual(values, [...values].sort((a, b) => b - a));
  await snap('filtered');
  await p.click('#rvNameQuery');
  await p.fill('#rvTitle', 'Opponent + damage');
  await p.press('#rvTitle', 'Enter');
  await p.click('#rvClear');
  await p.click('[data-query="0"]');
  assert.equal(await p.inputValue('#rvenemy'), opponent.toUpperCase());
  assert(await p.isVisible('th[aria-sort="descending"] [data-sort="damage"]'));
  await p.fill('#rvenemy', 'no such player 999999');
  assert(await p.isVisible('#rvEmpty'));
  await p.click('#rvClear');
  assert.match(await p.innerText('#rvCount'), /^613 /);
  if (process.env.COPE_CHECK_GOALS) {
    await app.evaluate(({utilityProcess}) => {
      const fork = utilityProcess.fork.bind(utilityProcess);
      globalThis.goalWorkerThreads = [];
      utilityProcess.fork = (entry, args, options) => {
        const child = fork(entry, args, options);
        if (entry.endsWith('goal-worker.js')) {
          const attempts = globalThis.goalWorkerThreads;
          attempts.push(options.env.RAYON_NUM_THREADS);
          if (attempts.length === 1) child.once('spawn', () => child.kill());
        }
        return child;
      };
    });
  }
  const goalStart = Date.now();
  await p.click('#tab-review [data-go="13"]');
  await snap('goal-suggestions');
  if (process.env.COPE_CHECK_GOALS) assert((await p.innerText('#goalPreparation')).length > 0);
  await p.locator('#goalPanel [data-action=adopt]').first().click();
  await p.locator('#goalPanel [data-action=edit]').first().click();
  await p.click('#goalDialog [data-field=n][value="10"]');
  await p.click('#rvGoal');
  assert.equal(await p.evaluate(id=>JSON.parse(localStorage.getItem('coach.goals.'+id))[0].n,other),10);
  await p.click('#goalPanel [data-action=new]');
  for (let group=0; group<5; group++) {
    await p.click('#goalDialog [data-field=category][value="' + group + '"]');
    assert.equal(await p.locator('#goalDialog [data-field=metric]').count(),3);
  }
  await snap('goal-editor');
  if (process.env.COPE_CHECK_GOALS) {
    await p.waitForFunction(() => Pool.sources().some(h=>h.map==='de_nuke' &&
      h.players?.every(x=>Array.isArray(x.events))), null, {timeout:150000});
    assert(await p.isVisible('#goalDialog[open]'));
    const threads = await app.evaluate(()=>globalThis.goalWorkerThreads);
    assert.equal(threads[0],'4');
    assert(threads.includes('1'));
    console.log('PASS isolated parser interruption and retry with editor open');
  }
  await p.click('#goalDialog [data-action=close]');
  await p.locator('#goalPanel [data-action=sources]').first().click();
  assert(await p.locator('#goalDialog p').count()>0);
  await p.keyboard.press('Escape');
  await p.locator('#goalPanel [data-action=remove]').first().click();
  await p.click('#goalDialog [data-action=confirm]');
  assert.equal(await p.locator('#goalPanel [data-action=remove]').count(),0);
  if (process.env.COPE_CHECK_GOALS) {
    await p.waitForSelector('#goalPreparation', {state:'detached',timeout:150000});
    console.log('All 11 demos ready in',Date.now()-goalStart,'ms');
    assert(await p.evaluate(() => Pool.sources().every(h => h.map==='de_cache' ||
      h.players.every(x=>Array.isArray(x.events) && x.duels.every(d=>Number.isFinite(d.shots))))));
  }
  await p.selectOption('#lang','en');
  await p.waitForSelector('#goalPanel [data-action=new]:has-text("Create a goal")');
  await snap('goals-en');
  await p.selectOption('#lang','fr');
  await p.waitForSelector('#goalPanel [data-action=new]:has-text("Créer un objectif")');
  await p.click('#tab-review [data-go="8"]');
  await pick(id);
  await read(11);
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, file);
  await p.click('#rvIndex');
  await p.waitForFunction(() => !Pool.counts().todo && !!Pool.counts().notice);
  assert.equal(await p.evaluate(() => Pool.sources().length), 11);
  await app.close();
  await launch();
  await p.waitForFunction(() => Pool.counts().ready === 11);
  assert.equal(await p.evaluate(() => Pool.forPlayer('76561199063238565').length), 11);
  await p.selectOption('#sourceFilter', 'ready');
  await p.waitForFunction(() => document.querySelectorAll('.pool-remove').length === 11);
  const cache = items.find((r) => r.map === 'de_cache');
  const summary = path.join(profile, 'review-pool-v1', cache.key + '.json');
  const row = p.locator('#recentList li').filter({ hasText: 'spirit-vs-nemiga-m1-cache' });
  await row.locator('.pool-remove').click();
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(() => Pool.counts().ready), 11);
  await row.locator('.pool-remove').click();
  await snap('remove');
  await p.click('#confirmRemove');
  await p.waitForFunction(
    () => Pool.counts().ready === 10 && document.querySelectorAll('.pool-remove').length === 10,
  );
  assert(!fs.existsSync(summary));
  assert(fs.existsSync(file));
  assert.equal(await p.evaluate(() => Pool.forPlayer('76561199063238565').length), 10);
  await app.close();
  await launch();
  await p.waitForFunction(() => Pool.counts().ready === 10);
  assert((await p.evaluate((f) => api.openRecent(f), file)).ok);
  await pick(id);
  await p.click('#navProgress');
  await read(10);
  await pick(other);
  await read(10);
  assert.equal(await p.evaluate(() => Pool.sources().length), 10);
  console.log('Removal persisted');
  const started = Date.now();
  await p.click('#indexNow');
  await p.waitForFunction(() => Pool.counts().ready === 11, null, { timeout: 150000 });
  await read(11);
  console.log('Reindexed Cache in', Date.now() - started, 'ms');
  assert(fs.existsSync(summary));
  const result = JSON.parse(fs.readFileSync(summary));
  const baseline = JSON.parse(fs.readFileSync(path.join(fixtures, 'all', cache.key + '.json')));
  const stats = (data) =>
    data.players.map((p) => [p.steamid, p.duels.length, p.duels.filter((d) => d.side === 2).length]).sort();
  assert.deepEqual(stats(result), stats(baseline));
  await p.click('[data-tab="home"]');
  await p.selectOption('#sourceFilter', 'ready');
  await snap('indexed');
  await p.selectOption('#lang', 'en');
  await p.waitForFunction(() => document.querySelector('#sourceFilter :checked').textContent.includes('Indexed'));
  await snap('english');
  await p.evaluate(() => Pool.clear());
  assert.equal(await p.evaluate(() => Pool.sources().length), 0);
  assert((await p.evaluate((f) => api.openRecent(f), file)).ok);
  await p.waitForFunction(() => Pool.counts().ready === 1, null, { timeout: 150000 });
  const players = await p.evaluate(() =>
    Pool.sources()[0].players.map((p) => [p.name, Pool.forPlayer(p.steamid).length]),
  );
  console.log('Automatic', players);
  assert.equal(players.length, 10);
  assert(players.every(([, n]) => n === 1));
  assert.deepEqual(errors, []);
  console.log('PASS');
}
async function testGoalCycle() {
  const panel = '#tab-review [data-go="13"]';
  const getGoal = () => p.evaluate(id => JSON.parse(localStorage.getItem('coach.goals.' + id))[0], id);
  const open = async () => {
    assert((await p.evaluate(f => api.openRecent(f), file)).ok);
    await pick(id);
    await p.click('#navProgress');
    await p.click(panel);
    await p.waitForSelector('#goalPanel');
  };
  await launch();
  await open();
  await p.waitForFunction(() => Pool.counts().ready === 1);
  await p.click('#goalPanel [data-action=new]');
  await p.click('#goalDialog [data-field=metric][value="first"]');
  await p.click('#rvGoal');
  const first = await getGoal();
  assert.equal(first.seen.length,1);
  assert.equal(first.n,5);
  assert.equal(first.base,77);
  assert.equal(first.target,78);
  const nuke = items.find(row=>row.map === 'de_nuke');
  await app.evaluate(({dialog},f) => {
    dialog.showOpenDialog = async () => ({ canceled:false,filePaths:[f] });
  }, nuke.file);
  await p.click('#rvIndex');
  await p.waitForFunction(() => Pool.counts().ready === 2);
  await p.waitForSelector('.goalTracking article:has-text("1 / 5")');
  await snap('goal-tracking');
  await pick(other);
  assert.equal(await p.locator('.goalTracking article').count(),0);
  await p.evaluate(other=>localStorage.setItem('coach.goals.'+other, JSON.stringify([{k:1,target:55,n:3}])),other);
  await p.click('#tab-review [data-go="8"]');
  await p.click(panel);
  await p.waitForSelector('.goalTracking article:has-text("Suivi glissant")');
  await app.close();
  await launch();
  await open();
  await p.waitForSelector('.goalTracking article:has-text("1 / 5")');
  assert.deepEqual(await getGoal(),first);
  await p.click('.goalTracking [data-action=review]');
  await p.locator('#goalDialog [data-action=replay]').first().click();
  await p.waitForFunction(()=>S.header.meta.map==='de_nuke' && document.querySelector('#tab-review[data-page="1"]'));
  assert.deepEqual(errors,[]);
  console.log('PASS personal baseline, new recording, player switch, legacy goal, restart, replay');
}
(process.env.COPE_GOAL_CYCLE ? testGoalCycle() : run())
  .catch(async (e) => {
    console.error(e);
    if (p && !p.isClosed()) {
      console.log((await p.innerText('body')).slice(0, 750));
      await snap('error');
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await app?.close();
  });
