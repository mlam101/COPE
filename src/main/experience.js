'use strict';
const Messages = require('../i18n/messages');
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, ipcMain, shell } = require('electron');
const { inspect } = require('./replay-session');
const { findCs2CfgDir } = require('./gsi-config');
const { prepare, discover, supported } = require('./imports');
const { Updates } = require('./updates');

function toolsForDashboard({ dashboard, settings, load, busy, connection }) {
  const folder = path.join(app.getPath('userData'), 'imports');
  const binary = path.join(app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../vendor'), '7zip/7z.exe');
  const send = (channel, value) => {
    if (!dashboard.isDestroyed()) dashboard.webContents.send(channel, value);
  };
  function handle(channel, fn) {
    ipcMain.handle(channel, (event,...args) => {
      if (event.sender !== dashboard.webContents || event.senderFrame !== dashboard.webContents.mainFrame) throw Error('dashboard only');
      return fn(...args);
    });
  }
  let job, chooseIndex;
  function choose(list, signal) {
    return new Promise(resolve => {
      chooseIndex = index => { chooseIndex = null; resolve(index); };
      signal.addEventListener('abort', () => chooseIndex?.(-1), {once:true});
      send('import:choices', list);
    });
  }
  async function open(source, online = false) {
    if (busy() || job) return {ok:false,error:"A demo is already opening."};
    if (typeof source !== 'string' || source.length > 8192 || !online && !supported.test(source))
      return {ok:false,error:'Choisis un fichier .dem, .zip, .rar, .7z ou .bz2.'};
    if (!online && /\.dem$/i.test(source)) return load(source);
    job = new AbortController();
    const signal = job.signal;
    const timeout = setTimeout(() => job?.abort(),600000);
    try {
      const file = await prepare({source,online,directory:folder,binary,choose,
        report: value => send('import:progress',value),signal});
      signal.throwIfAborted();
      return load(file);
    } catch (e) {
      if (signal.aborted || e.message === 'cancel') return {ok:false,canceled:true};
      const reasons = {size:"File exceeds the 2 GB limit.",entries:"No usable demo in this archive. Check its contents and encryption.",
        format:"Unrecognized file. Choose a CS2 demo or supported archive.",
        https:"Use a direct HTTPS link to a public file."};
      return {ok:false,error:reasons[e.message] || (online ? "Cannot download. Check the URL and your connection." : "Extraction failed. Check that the archive is complete and unencrypted.")};
    } finally { clearTimeout(timeout); job = null; send('import:progress',null); }
  }
  handle('import:link',url => open(url,true));
  handle('import:choose',index => chooseIndex?.(index));
  handle('import:cancel',() => job?.abort());
  handle('demo:openPath',file => open(file));
  handle('demo:open',async () => {
    const local = english => Messages.text(english, settings().language);
    const result = await dialog.showOpenDialog(dashboard,{title:local('Open a demo or archive'),
      filters:[{name:'CS2',extensions:['dem','zip','rar','7z','bz2']}],properties:['openFile']});
    return result.canceled || !result.filePaths[0] ? {ok:false,canceled:true} : open(result.filePaths[0]);
  });
  handle('library:reveal', async file => {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !supported.test(file)) return false;
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) return false;
    shell.showItemInFolder(file);
    return true;
  });
  handle('library:discover',() => discover(findCs2CfgDir(),folder));
  handle('connection:test',async () => {
    const processes = process.platform === 'win32' ? await inspect().catch(()=>null) : null;
    return { ...connection(), gameFound:!!findCs2CfgDir(), steam:processes?.steam, running:processes && !!processes.games.length };
  });
  let channel;
  if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64' && !process.env.PORTABLE_EXECUTABLE_FILE) {
    try { channel = JSON.parse(fs.readFileSync(path.join(__dirname,'../../config/update-channel.json'),'utf8')); }
    catch { /* Local builds do not trust any update server by default. */ }
  }
  const updates = new Updates(channel,path.join(app.getPath('userData'),'updates'),app.getVersion());
  async function check() {
    const next = await updates.check();
    send('updates:status',next);
    return next;
  }
  handle('updates:check',check);
  handle('updates:state',()=>updates.status);
  handle('updates:apply',async () => {
    if (busy() || job || connection().connected || !updates.pending) return false;
    const local = english => Messages.text(english, settings().language);
    const r = await dialog.showMessageBox(dashboard,{type:'question',title:'COPE',defaultId:1,cancelId:1,
      message: local('Close COPE and install the verified update?'),
      buttons: [local('Install'),local('Cancel')]});
    if (r.response !== 0) return false;
    const file = await updates.verifiedInstaller().catch(()=>null);
    if (!file || busy() || job || connection().connected || await shell.openPath(file)) return false;
    app.quit();
    return true;
  });
  const timer = setInterval(() => { if (channel && settings().autoUpdate !== false) check(); },86400000);
  timer.unref();
  if (channel && settings().autoUpdate !== false) dashboard.webContents.once('did-finish-load',check);
  app.on('before-quit',()=>{ job?.abort(); clearInterval(timer); });
}
module.exports = {toolsForDashboard};
