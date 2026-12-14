'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, ipcMain, shell } = require('electron');
const { inspect } = require('./replay-session');
const { findCs2CfgDir } = require('./gsi-config');
const { discover } = require('./imports');

function toolsForDashboard({ dashboard, settings, load, busy, connection }) {
  const folder = path.join(app.getPath('userData'), 'imports');
  const send = (channel, value) => {
    if (!dashboard.isDestroyed()) dashboard.webContents.send(channel, value);
  };
  function handle(channel, fn) {
    ipcMain.handle(channel, (event,...args) => {
      if (event.sender !== dashboard.webContents || event.senderFrame !== dashboard.webContents.mainFrame) throw Error('dashboard only');
      return fn(...args);
    });
  }
  handle('demo:openPath', file => typeof file === 'string' && /\.dem$/i.test(file)
    ? load(file) : { ok:false, error:'Select a .dem file.' });
  handle('demo:open',async () => {
    const result = await dialog.showOpenDialog(dashboard,{title:settings().language==='en'?'Open a demo':'Ouvrir une démo',
      filters:[{name:'CS2',extensions:['dem']}],properties:['openFile']});
    return result.canceled || !result.filePaths[0] ? {ok:false,canceled:true} : load(result.filePaths[0]);
  });
  handle('library:discover',() => discover(findCs2CfgDir(),folder));
  handle('connection:test',async () => {
    const processes = process.platform === 'win32' ? await inspect().catch(()=>null) : null;
    return { ...connection(), gameFound:!!findCs2CfgDir(), steam:processes?.steam, running:processes && !!processes.games.length };
  });
  const { Updates } = require('./updates');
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
    if (busy() || connection().connected || !updates.pending) return false;
    const en = settings().language === 'en';
    const r = await dialog.showMessageBox(dashboard,{type:'question',title:'COPE',defaultId:1,cancelId:1,
      message: en ? 'Close COPE and install the verified update?' : 'Fermer COPE et installer la mise à jour vérifiée ?',
      buttons: en ? ['Install','Cancel'] : ['Installer','Annuler']});
    if (r.response !== 0) return false;
    const file = await updates.verifiedInstaller().catch(()=>null);
    if (!file || busy() || connection().connected || await shell.openPath(file)) return false;
    app.quit();
    return true;
  });
  const timer = setInterval(() => { if (channel && settings().autoUpdate !== false) check(); },86400000);
  timer.unref();
  if (channel && settings().autoUpdate !== false) dashboard.webContents.once('did-finish-load',check);
  app.on('before-quit',()=>{ clearInterval(timer); });
}
module.exports = {toolsForDashboard};
