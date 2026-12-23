'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, ipcMain, shell } = require('electron');
const { inspect } = require('./replay-session');
const { findCs2CfgDir } = require('./gsi-config');
const { prepare, discover, supported } = require('./imports');

function toolsForDashboard({ dashboard, settings, load, busy, connection, setBeta }) {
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
  app.on('before-quit',()=>{ job?.abort(); });
  const appBusy = busy;
  busy = () => !!job || appBusy();
  function choose(list, signal) {
    return new Promise(resolve => {
      chooseIndex = index => { chooseIndex = null; resolve(index); };
      signal.addEventListener('abort', () => chooseIndex?.(-1), {once:true});
      send('import:choices', list);
    });
  }
  async function open(source, online = false) {
    if (busy()) return {ok:false,error:'Une démo est déjà en cours d’ouverture.'};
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
      const reasons = {size:'Le fichier dépasse la limite de 2 Go.',entries:'Aucune démo exploitable dans cette archive. Vérifie son contenu et son mot de passe.',
        format:'Format inconnu. Choisis une démo CS2 ou une archive compatible.',
        https:'Utilise un lien HTTPS direct vers un fichier public.'};
      return {ok:false,error:reasons[e.message] || (online ? 'Téléchargement impossible. Vérifie le lien et ta connexion.' : 'Décompression impossible. Vérifie que l’archive est complète et non protégée.')};
    } finally { clearTimeout(timeout); job = null; send('import:progress',null); }
  }
  handle('import:link',url => open(url,true));
  handle('import:choose',index => chooseIndex?.(index));
  handle('import:cancel',() => job?.abort());
  handle('demo:openPath',file => open(file));
  handle('demo:open',async () => {
    const en = settings().language === 'en';
    const result = await dialog.showOpenDialog(dashboard,{title:en?'Open a demo or archive':'Ouvrir une démo ou une archive',
      filters:[{name:'CS2',extensions:['dem','zip','rar','7z','bz2']}],properties:['openFile']});
    return result.canceled || !result.filePaths[0] ? {ok:false,canceled:true} : open(result.filePaths[0]);
  });
  handle('library:discover',() => discover(findCs2CfgDir(),folder));
  handle('connection:test',async () => {
    const processes = process.platform === 'win32' ? await inspect().catch(()=>null) : null;
    return { ...connection(), gameFound:!!findCs2CfgDir(), steam:processes?.steam, running:processes && !!processes.games.length };
  });
  return require('./update-service').installService({
    app, dashboard, shell, dialog, busy, connection, settings, handle, send, setBeta,
  });
}
module.exports = {toolsForDashboard};
