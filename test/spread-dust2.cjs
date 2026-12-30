'use strict';
// node test/spread-dust2.cjs path/to/furia-vs-spirit-m2-dust2.dem
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require('playwright');
const root = path.resolve(__dirname, '..');
const binary = process.env.COPE_PACKAGED;
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'duellens-spread-'));
const errors = [];
let app;
async function run() {
  fs.writeFileSync(path.join(profile,'settings.json'), JSON.stringify({
    autoInstallGsi:false, gsiPort:0, netconPort:0, autoUpdate:false, language:'fr', resumeLast:false
  }));
  app = await _electron.launch({ executablePath:binary || require('electron'),
    args:[...(binary ? [] : [root]), '--user-data-dir='+profile],cwd:root });
  await app.firstWindow();
  const pg = app.windows().find(w=>w.url().includes('dashboard'));
  pg.on('pageerror', e => { errors.push(e.message); console.error(e); });
  await pg.waitForFunction(()=>window.Session?.ready);
  await pg.evaluate(()=>localStorage.setItem('coach.autoIndex','off'));
  const player = await pg.evaluate(async file=>{
    const result = await api.openRecent(file);
    if (!result.ok) throw Error(result.error);
    return result.header.players.find(p=>p.name==='donk').steamid;
  },path.resolve(process.argv[2]));
  await pg.evaluate(id=>api.selectPlayer(id),player);
  await pg.waitForFunction(()=>window.Review?.focusReady() && S.analysis?.player.name==='donk',null,{timeout:160000});
  await pg.click('#navProgress');
  await pg.click('.rvNav [data-go="16"]');
  const screenshot = async name => {
    if (process.env.COPE_SCREENSHOTS) await pg.locator('.lab.card').screenshot({
      path:path.join(process.env.COPE_SCREENSHOTS,name+'.png')
    });
  };
  await pg.fill('#labSpeed','39');
  assert.equal(await pg.textContent('#labValue'),'20.76 mrad');
  await pg.click('#labModes [data-mode=transition]');
  await pg.fill('#labPhase','50');
  await screenshot('transition');
  await pg.click('#labModes [data-mode=steady]');
  await pg.check('#labCrouch');
  assert.equal(await pg.textContent('#labPct'),'34%');
  assert.equal(await pg.textContent('#labValue'),'4.81 mrad');
  await screenshot('stable');
  await pg.click('#labModes [data-mode=demo]');
  await pg.waitForSelector('#labDetail:visible');
  const count = () => pg.locator('#labCurve .lab-dot').count();
  const stats = async label => console.log(label,await count(),await pg.innerText('#labSummary'));
  await stats('AK-47');
  assert.equal(await count(),1240);
  assert.equal(await pg.textContent('#labDirect'),'0');
  assert.equal(await count(),Number(await pg.textContent('#labDerived')));
  assert.equal(await pg.evaluate(()=>api.spreadShots('wrong-key')),null);
  await pg.check('#labMoving');
  await stats('above threshold');
  assert.equal(await count(),205);
  await pg.selectOption('#labPose','duck');
  await stats('ducking above threshold');
  assert.equal(await count(),17);
  const example = await pg.locator('#labShot option').filter({ hasText:'220706' }).getAttribute('value');
  await pg.selectOption('#labShot',example);
  console.log(await pg.innerText('#labDetail'));
  assert.match(await pg.textContent('#labObservedSpeed'),/73\.5851/);
  assert.equal(await pg.textContent('#labObserved'),'43.29 mrad');
  assert.equal(await pg.textContent('#labPredicted'),'43.17 mrad');
  assert(await pg.isVisible('#labLimit'));
  await pg.check('#labZoom');
  await screenshot('dust2');
  await pg.check('#labStable');
  await stats('confirmed stable above threshold');
  assert.equal(await count(),13);
  assert.match(await pg.textContent('#labStance'),/confirmée sur deux ticks/);
  await pg.uncheck('#labStable');
  await pg.selectOption('#labPlayer',player);
  assert(await count()>0);
  assert.equal(await pg.locator('#labShot option:not(:has-text("donk"))').count(),0);
  await pg.selectOption('#lang','en');
  await pg.waitForSelector('#labModes button:has-text("Demo shots")');
  await pg.waitForSelector('#labMethod:has-text("Reconstructed")');
  await pg.click('#labModes [data-mode=steady]');
  assert.equal(await pg.textContent('#labPct'),'34%');
  assert.deepEqual(errors,[]);
}
run().catch(e=>{ console.error(e); process.exitCode = 1; }).finally(async()=>{
  if (app) await app.close();
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:4});
});
