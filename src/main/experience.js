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
}
module.exports = {toolsForDashboard};
