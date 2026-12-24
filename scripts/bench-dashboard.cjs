'use strict';
// node scripts/bench-dashboard.cjs <Windows executable> <demo paths...>
const { _electron } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const [binary, ...files] = process.argv.slice(2);
async function run(file, profile, warm) {
  const app = await _electron.launch({ executablePath:path.resolve(binary), args:['--user-data-dir='+profile] });
  try {
    await app.firstWindow();
    const pg = app.windows().find(w=>w.url().includes('dashboard'));
    pg.on('pageerror',err=>console.error(err.message));
    pg.on('console',m=>{ if(m.type()==='error')console.error(m.text()); });
    await pg.waitForFunction(()=>window.Session?.ready);
    await pg.setViewportSize({width:1466,height:935});
    await pg.evaluate(()=>localStorage.setItem('coach.autoIndex','off'));
    const times = await pg.evaluate(async ({file,warm})=>{
      const t = performance.now(), ms=()=>Math.round(performance.now()-t);
      const result = {warm};
      const ready = new Promise((resolve,reject)=>api.on('timeline:progress',p=>{
        if (p?.error) reject(Error(p.error));
        if(p?.total && p.ready===p.total){result.all=ms();resolve();}
      }));
      let frame;
      const watch = ()=>{
        if(!result.skeleton && document.querySelector('.dlSkeleton')?.offsetWidth) result.skeleton=ms();
        if(!result.preview && document.querySelector('[data-preview-player]')?.offsetWidth){
          result.preview=ms();
          document.querySelector('[data-preview-player="76561198386265483"]')?.click();
        }
        if(!result.duels && document.querySelector('#duelTable tr[data-id]')?.offsetWidth && !$('tab-review').inert)
          result.duels=ms();
        if ($('rvRetry')?.offsetWidth && !result.retry) {
          result.retry=ms();
          $('rvRetry').click();
        }
        if(window.Review?.focusReady() && S.analysis?.player.name==='donk') result.board=ms();
        else frame=requestAnimationFrame(watch);
      };
      frame=requestAnimationFrame(watch);
      const r=await api.openRecent(file);
      if(!r.ok)throw Error(r.error+' '+r.detail);
      result.header=ms();
      const id=r.header.players.find(p=>p.name==='donk').steamid;
      if(!result.preview && !S.loading && !S.analysis)await api.selectPlayer(id);
      await Promise.race([ready, new Promise((_,no)=>setTimeout(()=>no(Error('Import timeout')),240000))]);
      while(!result.board && ms()<240000 && !$('rvRetry')?.offsetWidth)await new Promise(r=>setTimeout(r,20));
      cancelAnimationFrame(frame);
      result.count=S.analysis?.duels.length;
      result.engine=S.header.meta.shotEngine?.status;
      result.eager=!!document.querySelector('.aw-total');
      return result;
    },{file,warm});
    assert(times.duels && times.board && times.all && times.count,JSON.stringify(times));
    assert.equal(times.engine,'ready');
    console.log(JSON.stringify({version:await app.evaluate(({app})=>app.getVersion()),file:path.basename(file),...times}));
  } finally {await app.close();}
}
(async()=>{
  for(const name of files){
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),'duellens-dashboard-'));
    fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({autoInstallGsi:false,gsiPort:0,netconPort:0,language:'fr',resumeLast:false,autoUpdate:false,followSpectated:true,trueView:true}));
    console.log('Isolated profile',profile);
    try {
      const saved = process.env.DUELLENS_BENCH_SAVED;
      if (saved) {
        for(const entry of ['session.json','analysis-cache','match-v1'])
          fs.cpSync(path.join(saved,entry),path.join(profile,entry),{recursive:true});
        await run(path.resolve(name),profile,true);
      } else {
        for(const warm of [false,true]) await run(path.resolve(name),profile,warm);
      }
    } finally {
      if(!process.env.DUELLENS_KEEP_BENCH)fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
    }
  }
})().catch(err=>{console.error(err);process.exitCode=1});
