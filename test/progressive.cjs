'use strict';
// node test/progressive.cjs path/to/furia-vs-spirit-m2-dust2.dem
// Optional COPE_TEST_CACHE points to an existing analysis folder (copied).
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const file = path.resolve(process.argv[2]);
const binary = process.env.COPE_PACKAGED;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'duellens-progress-'));
const errors = [];
let app;
async function test() {
  if (process.env.COPE_TEST_CACHE) fs.cpSync(process.env.COPE_TEST_CACHE,path.join(profile,'analysis-cache'),{recursive:true});
  fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({
    autoInstallGsi:false,gsiPort:0,netconPort:0,language:process.env.DL_LANG || 'fr',resumeLast:false,autoUpdate:false,
  }));
  app = await _electron.launch({executablePath:binary || require('electron'),
    args:[...(binary ? [] : [process.cwd()]),'--user-data-dir='+profile]});
  await app.firstWindow();
  const pg=app.windows().find(w=>w.url().includes('dashboard'));
  pg.on('pageerror',err=>errors.push(err.message));
  await pg.waitForFunction(()=>window.Session?.ready);
  await pg.setViewportSize({width:1466,height:935});
  await pg.evaluate(()=>localStorage.setItem('coach.autoIndex','off'));
  const capture = async name=>{
    if(process.env.COPE_REVIEW_OUT) await pg.screenshot({path:path.join(process.env.COPE_REVIEW_OUT,name+'.png')});
  };
  // Stop only this test profile's first map reader. Verify that the table,
  // filters and charts survive, then retry with the real reader.
  await app.evaluate(({utilityProcess})=>{
    const fork=utilityProcess.fork;
    utilityProcess.fork=function(entry,args,opts) {
      const child=fork.call(this,entry,args,opts);
      if(opts?.serviceName==='DuelLens review-worker'){
        utilityProcess.fork=fork;
        child.once('spawn',()=>child.kill());
      }
      return child;
    };
  });
  // Target only the utility process belonging to this isolated profile.
  const stopReader = async previous => app.evaluate(async ({app}, previous) => {
    const until = Date.now() + 10000;
    while (Date.now() < until) {
      const reader = app.getAppMetrics().find(p => p.type === 'Utility' &&
        p.name === 'DuelLens analysis-worker' && p.pid !== previous);
      if (reader) {
        process.kill(reader.pid);
        return reader.pid;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Test analysis reader not found');
  }, previous);
  const pick = '[data-preview-player="76561198386265483"]';
  if (!process.env.COPE_TEST_CACHE) {
    const interrupted = pg.evaluate(f => api.openRecent(f), file);
    await pg.waitForSelector(pick, {timeout:45000});
    const first = await stopReader();
    await stopReader(first);
    const failed = await interrupted;
    assert.equal(failed.ok, false);
    assert(await pg.evaluate(() => !S.header && !S.analysis));
    await pg.waitForSelector(pick, {state:'detached'});
    console.log('PASS · two interrupted attempts stop without publishing partial data');
  }
  const open = pg.evaluate(file=>api.openRecent(file),file);
  if (!process.env.COPE_TEST_CACHE) {
    await pg.click(pick,{timeout:45000});
    assert.equal(await pg.locator('#dlChoices [aria-pressed=true]').innerText(),'donk');
    assert(await pg.evaluate(()=>!S.analysis && !S.header));
    await capture('loading');
    await stopReader();
  }
  const r=await open;
  assert(r.ok,r.detail);
  if (!process.env.COPE_TEST_CACHE) {
    await pg.waitForFunction(() => S.analysis?.player.name === 'donk', null, {timeout:120000});
    console.log('PASS · automatic restart kept the preview choice');
  }
  if(process.env.COPE_TEST_CACHE)
    await pg.evaluate(()=>api.selectPlayer('76561198386265483'));
  await pg.waitForSelector('#rvRetry',{timeout:180000});
  await capture('retry');
  assert.equal(await pg.locator('#rvFallback #duelTable tr[data-id]').count(),96);
  assert.equal(await pg.locator('.aw-total').count(),0);
  await pg.click('#duelTable tr[data-id="6"]');
  await pg.click('[data-panel=report]');
  assert(await pg.isVisible('#kpis'));
  await pg.click('[data-panel=weapons]');
  await pg.waitForSelector('#awSpeed svg');
  assert.match(await pg.innerText('.aw-total'),/299\s*\/\s*355/);
  assert.equal(await pg.locator('.aw-watch').count(),0);
  await pg.click('[data-panel=sequence]');
  await pg.click('#rvRetry');
  await pg.waitForSelector('#rvFallback #duelTable',{timeout:15000});
  await capture('progressive');
  await pg.waitForSelector('#rvBoard',{timeout:90000});
  assert.equal(await pg.locator('#rvFallback, #dlOpening').count(),0);
  assert.equal(await pg.locator('#duelTable').count(),1);
  assert.equal(await pg.evaluate(()=>Review.selection()),6);
  await pg.click('[data-pane=weapons]');
  await pg.waitForSelector('.aw-watch');
  await stopReader();
  await pg.waitForFunction(()=>document.querySelector('#timelineProgress').classList.contains('warning'),null,{timeout:6000});
  assert.equal(await pg.evaluate(()=>S.analysis.duels.length),96);
  const reopened=await pg.evaluate(f=>api.openRecent(f),file);
  assert(reopened.ok,reopened.detail);
  await pg.waitForFunction(()=>Review.focusReady()&&S.analysis?.player.name==='donk',null,{timeout:14000});
  console.log('PASS · analysis reader termination and saved-file recovery');
  assert.deepEqual(errors,[]);
  console.log('PASS · selected duel, deferred charts, isolated map failure, retry and 2D replay controls');
}
test().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  await app?.close();
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
});
