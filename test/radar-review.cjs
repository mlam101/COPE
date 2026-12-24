'use strict';
// Optional real recordings, isolated Electron profile, no running game required.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { AnalysisCache } = require('../src/main/analysis-cache');
const root = path.resolve(__dirname, '..');
const out = process.env.COPE_SCREENSHOTS;
async function review(file, nuke) {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cope-radar-'));
  let app;
  try {
    const source = process.env.COPE_TEST_CACHE;
    if (source) {
      const cache = new AnalysisCache(source), key = cache.keyFor(file).key;
      const dest = new AnalysisCache(path.join(profile,'analysis-cache'));
      if (fs.existsSync(cache.fileOf(key))) fs.copyFileSync(cache.fileOf(key),dest.fileOf(key));
    }
    fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({
      autoInstallGsi:false, gsiPort:0, netconPort:0, followSpectated:false
    }));
    app = await _electron.launch({executablePath:require('electron'),cwd:root,args:[root,'--user-data-dir='+profile]});
    await app.firstWindow();
    let page;
    for (const w of app.windows()) if (await w.title()==='DuelLens') page=w;
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.waitForFunction(()=>window.api && document.querySelector('#btnOpen'));
    const result = await page.evaluate(async f=>{
      const result = await api.openRecent(f);
      if (!result.ok) return result;
      const p = result.header.players.find(p=>p.name==='donk');
      return api.selectPlayer(p.steamid);
    }, file);
    assert.ok(result.ok, result.error);
    await page.evaluate(()=>{ window.onSync = () => {}; });
    const jump = async (id,tick,floor,count) => {
      await page.click('#duelTable tr[data-id="'+id+'"]');
      await page.evaluate(t=>{ S.sync={ anchorTick:t, anchorTime:Date.now(), rate:0, netcon:true }; },tick);
      await page.waitForFunction(([t,f,n])=>{
        const c = document.querySelector('#dTrails canvas');
        return +c?.dataset.tick===t && c.dataset.floor===f && +c.dataset.players===n;
      },[tick,floor,count]);
    };
    const capture = async name => {
      await page.mouse.move(1,1);
      if (out) await page.locator('#duelRadar').screenshot({path:path.join(out,name+'.png')});
    };
    if (nuke) {
      await jump(40,153767,'upper',2);
      await capture('upper');
      await jump(40,153768,'lower',2);
      await capture('lower');
      await jump(40,154032,'lower',2);
      await page.selectOption('#duelRadar select','upper');
      assert.equal(await page.getAttribute('#dTrails canvas','data-floor'),'upper');
      await page.selectOption('#duelRadar select','auto');
      assert.equal(await page.getAttribute('#dTrails canvas','data-floor'),'lower');
      const point = await page.evaluate(()=>{
        const b=detailChart.svg.getBoundingClientRect();
        return [b.x+detailChart.x(153750)*b.width/detailChart.width,b.y+45];
      });
      await page.mouse.move(...point);
      await page.waitForSelector('#dTrails canvas[data-floor=upper]');
      await page.mouse.move(0,0);
      await page.waitForSelector('#dTrails canvas[data-floor=lower]');
    } else {
      await jump(17,55795,'upper',2);
      await capture('duel17');
      await page.check('#duelRadar input');
      await page.waitForSelector('#dTrails canvas[data-players="6"]');
      await jump(18,62675,'upper',10);
      await page.click('#duelRadar [data-action=expand]');
      await capture('teams');
      await page.click('#duelRadar [data-action=expand]');
      await page.uncheck('#duelRadar input');
      await capture('duel18');
      await page.dblclick('#dTrails canvas');
      await page.waitForSelector('#duelRadar [data-action=map][aria-pressed=true]');
      await page.evaluate(()=>{for(let id=1;id<=16;id++) selectDuel(id);selectDuel(18);});
      await page.waitForSelector('#dTrails canvas[data-tick="62675"][data-players="2"]');
    }
    assert.deepEqual(errors,[]);
    console.log(nuke?'Nuke altitude crossing and hover passed':'Cache duel views, counts and rapid switches passed');
  } finally {
    if (app) await app.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
}
(async()=>{
  if (process.env.COPE_CACHE_DEMO) await review(process.env.COPE_CACHE_DEMO,false);
  if (process.env.NUKE_DEMO) await review(process.env.NUKE_DEMO,true);
})().catch(err=>{console.error(err);process.exitCode=1;});
