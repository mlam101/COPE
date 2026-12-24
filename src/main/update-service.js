'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Updates } = require('./updates');
const { trackOf } = require('./update-format');

function installService({ app, dashboard, shell, dialog, busy, connection, settings, handle, send, setBeta }) {
  let channel;
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
  if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64') {
    try {
      channel = JSON.parse(fs.readFileSync(path.join(__dirname, '../../config/update-channel.json'), 'utf8'));
      if (portable && !channel.repository) channel = null;
    } catch { /* Local builds do not trust any update server by default. */ }
  }
  const version = app.getVersion();
  const updates = new Updates(channel, path.join(app.getPath('userData'), 'updates'), version, undefined, {
    portable, beta: settings().betaUpdates ?? (trackOf(version) === 'beta'),
    notify: info => send('updates:status', info),
  });
  const blocked = () => busy() || connection().connected || connection().live;
  const confirm = async later => {
    const en = settings().language === 'en';
    const now = en ? 'Close DuelLens and install the verified update?' : 'Fermer DuelLens et installer la mise à jour vérifiée ?';
    const exit = en ? 'Install when you close DuelLens? An active replay or analysis will skip installation.'
      : 'Installer à la fermeture de DuelLens ? Si une analyse ou un replay est en cours, la mise à jour sera reportée.';
    const result = await dialog.showMessageBox(dashboard, {
      type: 'question', title: 'DuelLens', defaultId: 1, cancelId: 1, message: later ? exit : now,
      buttons: en ? ['Install', 'Cancel'] : ['Installer', 'Annuler'],
    });
    return result.response === 0;
  };
  handle('updates:state', () => updates.status);
  handle('updates:check', () => updates.check());
  handle('updates:beta', enabled => {
    if (typeof enabled !== 'boolean' || !channel?.repository || updates.busy || updates.status.scheduled)
      return updates.status;
    setBeta(enabled);
    updates.beta = enabled;
    return updates.check();
  });
  handle('updates:download', () => portable ? updates.check(true) : updates.status);
  handle('updates:apply', async action => {
    const pending = updates.pending;
    if (!pending) return false;
    if (portable) {
      if (action !== 'show') return false;
      const file = await updates.verifiedInstaller().catch(() => null);
      if (!file) return false;
      shell.showItemInFolder(file);
      return true;
    }
    if (action === 'cancel') return updates.schedule(false);
    if (!['now', 'exit'].includes(action) || (action === 'now' && blocked())) return false;
    if (!await confirm(action === 'exit') || pending !== updates.pending) return false;
    if (action === 'exit') return updates.schedule(true);
    const file = await updates.verifiedInstaller().catch(() => null);
    if (!file || blocked() || await shell.openPath(file)) return false;
    updates.schedule(false);
    app.quit();
    return true;
  });
  const autoCheck = () => {
    if (channel && settings().autoUpdate !== false && !updates.status.scheduled) updates.check();
  };
  const timer = setInterval(autoCheck, 86400000);
  timer.unref();
  dashboard.webContents.once('did-finish-load', autoCheck);
  app.on('before-quit', () => clearInterval(timer));
  return async () => {
    if (!updates.status.scheduled || portable || blocked()) return;
    const file = await updates.verifiedInstaller();
    if (file && !blocked()) await shell.openPath(file);
  };
}
module.exports = { installService };
