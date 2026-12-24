'use strict';
const Worker = require('./reader-process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ipcMain, dialog } = require('electron');

function install(app, context) {
  const { PoolCache, stamp } = require('./pool-cache');
  const pool = new PoolCache(path.join(app.getPath('userData'), 'review-pool-v1'));
  const library = new Set();
  const indexed = new Map();
  let search;
  let job = null,
    allowed = new Set();
  function handle(channel, fn) {
    ipcMain.handle('review:' + channel, async (e, ...args) => {
      const ctx = context();
      if (!ctx.win || e.sender !== ctx.win.webContents || e.senderFrame !== e.sender.mainFrame) return null;
      if (['pool', 'read', 'goalDetails'].includes(channel)) await ctx.weaponReady;
      return fn(ctx, ...args);
    });
  }
  handle('pick', async ({ win }) => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'CS2', extensions: ['dem'] }],
    });
    const picked = r.filePaths.filter((f) => path.extname(f).toLowerCase() === '.dem');
    for (const file of picked) allowed.add(file);
    return picked;
  });
  handle('cancelSearch', () => search?.abort());
  handle('findMissing', async ({win, relinkHistory}, missing) => {
    if (search || !Array.isArray(missing) || !missing.length) return null;
    const controller = search = new AbortController();
    try {
      const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
      if (result.canceled || !result.filePaths.length) return null;
      const { findRecordings } = require('./relocate');
      const data = await findRecordings(result.filePaths[0], missing, controller.signal, progress => {
        if (!win.isDestroyed()) win.webContents.send('review:search', progress);
      });
      if (win.isDestroyed()) return null;
      if (data.matches.length) {
        for (const match of data.matches) library.add(match.file);
        data.historySaved = relinkHistory(data.matches);
      }
      return data;
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally { search = null; }
  });
  handle('pool', async (ctx, file, key, identity) => {
    if (
      !key &&
      !allowed.has(file) &&
      !library.has(file) &&
      file !== ctx.file &&
      !ctx.recent.some((r) => r.file === file)
    )
      throw Error('Select a recording first');
    if (key && !/^[a-f0-9]{64}$/.test(key)) throw Error('Bad key');
    const row = await pool.prepare(file, key, identity, async (stamp) =>
      stamp === ctx.identity ? ctx.poolDetails(ctx.loadId).catch(() => null) : null,
    );
    if (row.state === 'ready') indexed.set(row.key, { file, identity: row.identity });
    return { ...row, goalSlots: pool.goalSlots };
  });
  handle('goalDetails', async ({win}, key) => {
    const source = indexed.get(key);
    if (!source) return null;
    return pool.enrich(source.file, key, source.identity, path.join(app.getPath('userData'), 'analysis-cache'), stage => {
      if (!win.isDestroyed()) win.webContents.send('review:goals', { key, stage });
    });
  });
  handle('catalog', async (ctx, files) => {
    if (!Array.isArray(files) || files.length > 5000) throw Error('Invalid list');
    const rows = await Promise.all(files.map(async (file) => [file, await stamp(file)]));
    for (const [file, identity] of rows) if (identity) library.add(file);
    return rows;
  });
  handle('poolRemove', (_, key) => {
    search?.abort();
    indexed.delete(key);
    return pool.remove(key);
  });
  const cacheDir = path.join(app.getPath('userData'), 'match-v1');
  handle('poolClear', async () => {
    search?.abort();
    indexed.clear();
    cached = null;
    require('./review-cache').clear(cacheDir);
    await pool.clear();
  });
  // One recording in memory. resumeKey includes path, size and modification time.
  let cached, pathJob;
  async function run(ctx, key, file, paths = false) {
    if (job && !paths) await job.terminate();
    if (!file && await fs.stat(require('./review-cache').filename(cacheDir,key,paths)).catch(()=>null)) {
      const thread = new (require('node:worker_threads').Worker)(path.join(__dirname,'review-cache.js'),
        {workerData:{dir:cacheDir,key,paths}});
      const saved = await new Promise(resolve => {
        thread.once('message',resolve);
        thread.once('error',()=>resolve(null));
        thread.once('exit',()=>resolve(null));
      });
      if (context().key !== key) throw Error('Changed demo');
      if (paths ? saved : saved?.smokeShots) return saved;
    }
    const worker = new Worker(path.join(__dirname, 'review-worker.js'), {
      workerData: {
        file: file || ctx.file,
        player: file ? ctx.player : null,
        board: file || paths ? undefined : ctx.board,
        paths,
        cacheDir: file ? null : cacheDir,
        analysisDir: file || paths ? null : path.join(app.getPath('userData'), 'analysis-cache'),
        key,
      },
    });
    if (paths) pathJob = worker;
    else job = worker;
    try {
      const match = await new Promise((resolve, reject) => {
        worker.on('message', (data) => {
          if (!data?.progress) return resolve(data);
          if (!ctx.win.isDestroyed() && context().key === key)
            ctx.win.webContents.send('review:progress', { key, ...data.progress });
        });
        worker.once('error', reject);
        worker.once('exit', () => reject(Error('Interrupted')));
      });
      if (context().key !== key) throw Error('Changed demo');
      return match;
    } finally {
      await worker.terminate();
      if (job === worker) job = null;
      if (pathJob === worker) pathJob = null;
    }
  }
  handle('read', async (ctx, key, file) => {
    if (!ctx.key || ctx.key !== key || (file && !allowed.has(file))) throw Error('Unavailable');
    if (file) return run(ctx, key, file);
    if (cached?.key === key) return cached.promise;
    pathJob?.terminate();
    const entry = (cached = { key, promise: run(ctx, key) });
    try {
      return await entry.promise;
    } catch (e) {
      if (entry === cached) cached = null;
      throw e;
    }
  });
  handle('path', async (ctx, key) => {
    if (!ctx.key || ctx.key !== key || key !== cached?.key) throw Error('Unavailable');
    const entry = cached;
    entry.paths ??= run(ctx, key, null, true);
    try {
      return await entry.paths;
    } catch (e) {
      entry.paths = null;
      throw e;
    }
  });
  handle('save', async ({ win }, type, bytes) => {
    if (!['pdf', 'json', 'png', 'webm', 'csv'].includes(type)) return false;
    const r = await dialog.showSaveDialog(win, {
      defaultPath: 'DuelLens-review.' + type,
      filters: [{ name: 'DuelLens', extensions: [type] }],
    });
    if (r.canceled || !r.filePath.toLowerCase().endsWith('.' + type)) return false;
    if (type === 'pdf')
      bytes = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        preferCSSPageSize: true,
      });
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 160 * 1024 * 1024) return false;
    await fs.writeFile(r.filePath, bytes);
    return true;
  });
  handle('camera', ({ camera }, ...args) => camera(...args));
  app.on('will-quit', () => {
    search?.abort();
    pool.stop();
    job?.terminate();
    pathJob?.terminate();
  });
}
module.exports = { install };
