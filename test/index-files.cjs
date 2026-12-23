'use strict';
// Exercise file changes against private copies of two indexed recordings.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { _electron } = require('playwright');

async function run() {
  const fixtures = process.env.COPE_POOL_FIXTURES;
  const [a, b] = JSON.parse(await fs.readFile(path.join(fixtures, 'verified-index.json'), 'utf8'));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cope-index-files-'));
  const file = path.join(dir, 'original.dem'), moved = path.join(dir, 'renamed.dem');
  const profile = path.join(dir, 'profile');
  const binary = process.env.COPE_PACKAGED;
  let app;
  try {
    await fs.cp(path.join(fixtures, 'all'), path.join(profile, 'review-pool-v1'), {recursive:true});
    await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
      resumeLast:false, autoUpdate:false, autoInstallGsi:false, gsiPort:0, netconPort:0,
    }));
    await fs.copyFile(a.file, file);
    await fs.writeFile(path.join(profile,'session.json'), JSON.stringify({
      recent:[{ file, map:a.map, key:'previous-resume' }],
      bookmarks:[{file, recording:file, tick:1000, name:'Example'}],
    }));
    app = await _electron.launch({
      executablePath: binary || require('electron'),
      args: [...(binary ? [] : [path.resolve(__dirname, '..')]), '--user-data-dir=' + profile],
    });
    await app.firstWindow();
    const p = app.windows().find(w => w.url().includes('dashboard'));
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.waitForFunction(() => window.Session?.ready);
    const verify = async (state, key) => {
      await p.evaluate(() => renderRecent());
      await p.waitForFunction(([state, key]) => {
        const rows = Pool.sources();
        return rows.length === 1 && rows[0].state === state && rows[0].key === key;
      }, [state, key]);
      assert.equal(await p.evaluate(id => Pool.forPlayer(id).length, a.player), state === 'ready' ? 1 : 0);
    };
    const add = f => p.evaluate(async file => {
      await api.poolStamp([file]);
      Pool.add([file]);
    }, f);
    await add(file);
    await verify('ready', a.key);
    await app.evaluate(({shell}) => {
      globalThis.revealed = [];
      shell.showItemInFolder = f => globalThis.revealed.push(f);
    });
    const row = p.locator('#recentList li').filter({hasText:'original.dem'}).first();
    await row.locator('.reveal-demo').click();
    assert.deepEqual(await app.evaluate(() => globalThis.revealed), [file]);
    assert.equal(await p.evaluate(f => api.showInFolder(f), path.join(profile,'settings.json')), false);
    const prior = await p.evaluate(() => Pool.sources()[0].identity);
    await fs.utimes(file, 1700000000, 1700000000);
    await verify('ready', a.key);
    assert.notEqual(await p.evaluate(() => Pool.sources()[0].identity), prior);
    await fs.rename(file, moved);
    await verify('missing', a.key);
    assert.equal(await row.locator('.reveal-demo').count(), 0);
    assert.equal(await p.evaluate(f => api.showInFolder(f), file), false);
    await add(moved);
    await verify('ready', a.key);
    assert.equal(await p.evaluate(() => Pool.sources()[0].file), moved);
    await fs.copyFile(b.file, moved);
    await verify('changed', a.key);
    await verify('changed', a.key);
    await add(moved);
    await verify('ready', b.key);
    await fs.unlink(moved);
    await verify('missing', b.key);
    await fs.copyFile(b.file, moved);
    await verify('ready', b.key);
    await fs.copyFile(a.file, file);
    await add(file);
    await p.waitForFunction(() => Pool.counts().ready === 2);
    await p.evaluate(file => {
      Pool.toggle(Pool.sources().find(r => r.file === file));
      stars.add(file);
      V.batchFiles = [{ file, group: 'Team A' }];
      renderBatchFiles();
    }, file);
    const root = path.join(dir, 'new folder'), nested = path.join(root, 'week 1');
    await fs.mkdir(nested, { recursive: true });
    const newA = path.join(nested, 'renamed again.dem'), newB = path.join(root, 'other.dem');
    await fs.rename(file, newA);
    await fs.rename(moved, newB);
    await fs.writeFile(path.join(root, 'original.dem'), Buffer.alloc(4096));
    await p.evaluate(() => renderRecent());
    await p.waitForFunction(() => Pool.sources().every(row => row.state === 'missing'));
    await p.selectOption('#sourceFilter', 'pool');
    await p.waitForSelector('#findMissing');
    if (process.env.COPE_REVIEW_OUT)
      await p.screenshot({path: path.join(process.env.COPE_REVIEW_OUT, 'missing.png')});
    await app.evaluate(({dialog}, root) => {
      dialog.showOpenDialog = async (_, options) => {
        if (!options.properties.includes('openDirectory')) throw Error('Expected folder picker');
        return { canceled: false, filePaths: [root] };
      };
    }, root);
    await p.click('#findMissing');
    await p.waitForFunction(() => Pool.counts().ready === 2 && !searching);
    assert.match(await p.innerText('#findMissingStatus'), /2 \/ 2/);
    assert.deepEqual(await p.evaluate(() => Pool.sources().map(r => [r.file,r.enabled])), [[newB,true],[newA,false]]);
    assert.equal(await p.evaluate(() => V.batchFiles[0].file), newA);
    assert.equal(await p.evaluate(file => stars.has(file), newA), true);
    const saved = JSON.parse(await fs.readFile(path.join(profile,'session.json')));
    assert.equal(saved.recent[0].file, newA);
    assert.equal(saved.bookmarks[0].file, newA);
    assert.equal(saved.bookmarks[0].tick, 1000);
    assert.equal(saved.batchFiles[0].file, newA);
    if (process.env.COPE_REVIEW_OUT)
      await p.screenshot({path: path.join(process.env.COPE_REVIEW_OUT, 'reconnected.png')});
    console.log('PASS folder search, nested renamed demos, tracking, favorites and comparison');
    assert.deepEqual(errors, []);
    console.log('PASS timestamp, rename, relink, replacement, reindex, removal and restore');
  } finally {
    await app?.close();
    await fs.rm(dir, {recursive:true, force:true, maxRetries:3});
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
