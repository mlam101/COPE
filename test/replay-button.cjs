'use strict';
// node test/replay-button.cjs — real Electron bridge, no game or network needed.
require('./isolated-electron.cjs')(async () => {
  const { app, BrowserWindow } = require('electron');
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { ReplaySession } = require('../src/main/replay-session');
  const { Netcon } = require('../src/main/netcon');
  const { GsiServer } = require('../src/main/gsi-server');
  fs.writeFileSync(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify({ language: 'fr', autoInstallGsi: false }));
  Netcon.prototype.connect = function () {};
  GsiServer.prototype.start = function () { return this; };
  let calls = 0, replay;
  ReplaySession.prototype.start = async function (file) {
    calls++;
    assert.equal(file, null);
    replay = this;
    this.status('connecting');
    return { ok: true, saved: true };
  };
  require('../src/main/main');
  try {
    await app.whenReady();
    const windows = BrowserWindow.getAllWindows();
    const dashboard = windows.find(w => !w.isAlwaysOnTop());
    const overlay = windows.find(w => w !== dashboard);
    for (const { webContents: wc } of windows)
      if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    const read = js => dashboard.webContents.executeJavaScript(js);
    const waitFor = async js => {
      for (let i = 0; i < 80; i++) {
        if (await read(js)) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail(js);
    };
    assert.equal(await overlay.webContents.executeJavaScript('api.startReplay().then(r => r.ok)'), false);
    assert.equal(calls, 0);
    if (process.platform === 'win32') {
      await waitFor("!$('btnReplay').hidden && $('btnReplay').innerText.includes('Lancer CS2 en mode replay')");
      await read("$('btnReplay').click(); $('btnReplay').click()");
      await waitFor("$('btnReplay').disabled && $('btnReplay').innerText.includes('Connexion')");
      assert.equal(calls, 1);
      replay.status('connected');
      await waitFor("!$('btnReplay').disabled && $('btnReplay').classList.contains('connected')");
      replay.status('idle');
      await waitFor("$('status').textContent.includes('terminée') && !$('btnReplay').classList.contains('connected')");
    } else assert.ok(await read("$('btnReplay').hidden"));
    console.log('Replay button states and dashboard-only IPC passed');
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
