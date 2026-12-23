'use strict';
// Supply two local recordings. Only native file dialogs are substituted.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { COPE_PACKAGED: binary, COPE_CACHE_DEMO: cache, NUKE_DEMO: nuke, COPE_REVIEW_OUT: out } = process.env;
assert(cache && nuke, 'Set COPE_CACHE_DEMO and NUKE_DEMO');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-compare-'));
const errors = [];
let app, page;
async function launch() {
  app = await _electron.launch({ executablePath: binary || require('electron'),
    args: [...(binary ? [] : [root]), '--user-data-dir=' + dir], cwd: root });
  await app.firstWindow();
  page = app.windows().find(w => w.url().includes('dashboard'));
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(20000);
  await page.waitForFunction(() => window.Session?.ready);
  await page.click('[data-tab="batch"]');
}
async function run() {
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    autoInstallGsi:false, autoUpdate:false, netconPort:0, gsiPort:0, language:'fr', resumeLast:false,
  }));
  const folder = path.join(dir,'Nuke');
  fs.mkdirSync(folder);
  const copy = path.join(folder,path.basename(nuke));
  fs.copyFileSync(nuke,copy);
  // Exercise an already analyzed recording alongside a new recording.
  if (process.env.COPE_TEST_CACHE) {
    const { AnalysisCache } = require('../src/main/analysis-cache');
    const source = new AnalysisCache(process.env.COPE_TEST_CACHE);
    const target = new AnalysisCache(path.join(dir,'analysis-cache'));
    const key = source.keyFor(cache).key;
    if (fs.existsSync(source.fileOf(key))) fs.copyFileSync(source.fileOf(key),target.fileOf(key));
  }
  const csv = path.join(dir,'compare.csv');
  await launch();
  await app.evaluate(({dialog}, {cache,folder,csv}) => {
    dialog.showOpenDialog = async (_, {properties}) => {
      const byFolder = properties.includes('openDirectory');
      if (byFolder === properties.includes('openFile')) throw Error('Ambiguous selection');
      return {canceled:false,filePaths:byFolder ? [folder,folder] : [cache]};
    };
    dialog.showSaveDialog = async () => ({canceled:false,filePath:csv});
  },{cache,folder,csv});
  await page.click('#btnBatchAdd');
  await page.waitForSelector('#batchFiles .bf-group');
  await page.click('#btnBatchFolder');
  await page.waitForSelector('#batchFiles .bf-group:nth-child(2)');
  assert.equal(await page.evaluate(() => V.batchFiles.length),2);
  await page.click('#btnBatchRun');
  await page.waitForSelector('#batchProgress', { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('batchName').textContent.includes('nuke') &&
    document.getElementById('batchMeter').position >= 0.5, null, {timeout: 180000});
  if (out) await page.locator('#tab-batch .card').first().screenshot({path:path.join(out,'comparison-progress.png')});
  await page.waitForSelector('#batchTable tr[data-i]',{timeout:600000});
  assert(await page.isHidden('#batchProgress'));
  const result = await page.evaluate(() => ({
    demos:V.batch.demos.map(d=>[d.map,d.ok,d.players]),
    groups:V.batch.groups.map(g=>[g.name,g.demos,g.all.duels]),
    players:V.batch.players.length,
  }));
  console.log(result);
  assert.deepEqual(result.demos.map(d=>d[0]).sort(),['de_cache','de_nuke']);
  assert(result.demos.every(d=>d[1] && d[2] >= 10));
  assert.equal(result.groups.length,2);
  assert(result.groups.every(g=>g[1] === 1 && g[2] > 0));
  if (out) {
    await page.locator('#groupCharts').scrollIntoViewIfNeeded();
    await page.locator('#groupCharts').screenshot({path:path.join(out,'compare-groups.png')});
  }
  await page.fill('#batchSearch','donk');
  const rows = page.locator('#batchTable tr[data-i]');
  assert.equal(await rows.count(),2);
  await rows.first().click();
  await rows.last().click();
  assert.equal(await page.evaluate(()=>V.sd.batch.players.length),2);
  await page.click('#btnBatchCsv');
  for(let i=0;i<80 && !fs.existsSync(csv);i++) await page.waitForTimeout(100);
  const data = fs.readFileSync(csv,'utf8').trim().split(/\r?\n/);
  assert.equal(data.length,result.players+1);
  assert.equal(data.filter(l=>l.includes('donk')).length,2);
  for(const code of ['fr','en']) {
    await page.selectOption('#lang',code);
    await page.waitForFunction(c=>document.documentElement.lang===c,code);
    await page.waitForTimeout(400);
    const text = await page.innerText('#tab-batch');
    if (code === 'en') assert.doesNotMatch(text,/démos|dégâts|joueur|Précision|sous le seuil/i);
    else assert.doesNotMatch(text,/Compare groups|Players across demos|click a player|shot speed/i);
    if(out) {
      fs.writeFileSync(path.join(out,'compare-'+code+'.txt'),text);
      await page.screenshot({path:path.join(out,'compare-'+code+'.png')});
    }
    assert(text.includes(code==='fr'?'Ajouter des dossiers':'Add folders'));
  }
  await app.close();
  await launch();
  await page.waitForSelector('#batchTable tr[data-i]');
  assert.equal(await page.evaluate(()=>V.batch.players.length),result.players);
  await page.locator('#batchFiles [data-rm]').first().click();
  assert(await page.isHidden('#batchResults'));
  assert(await page.isDisabled('#btnBatchCsv'));
  assert.deepEqual(errors,[]);
  console.log('PASS comparison, filters, charts, CSV, restart and removal');
}
run().catch(e=>{ console.error(e,errors); process.exitCode=1; }).finally(async()=>{
  await app?.close().catch(()=>{});
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});
