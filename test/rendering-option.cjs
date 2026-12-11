'use strict';
// Run twice with Electron, passing "on" and "off". Observe the real startup
// call before app readiness, and check the matching state in the dashboard.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const enabled = process.argv.at(-1) === 'on';
require('./isolated-electron.cjs')(() => {
  const profile = app.getPath('userData');
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
    softwareRendering: enabled, autoInstallGsi: false, gsiPort: 0, netconPort: 0,
  }));
  const disable = app.disableHardwareAcceleration.bind(app);
  const calls = [];
  app.disableHardwareAcceleration = () => { calls.push(app.isReady()); disable(); };
  require('../src/main/main');
  app.whenReady().then(async () => {
    assert.deepEqual(calls, enabled ? [false] : []);
    const dash = BrowserWindow.getAllWindows().find(w => !w.isAlwaysOnTop());
    assert.ok(dash);
    if (dash.webContents.isLoading()) await new Promise(resolve => dash.webContents.once('did-finish-load', resolve));
    const checked = await dash.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 50 && !S.settings; i++) await new Promise(r => setTimeout(r, 20));
      await openSettings();
      return document.getElementById('optSoftwareRendering').checked;
    })()`);
    assert.equal(checked, enabled);
    console.log('Compositor startup and setting verified:', enabled);
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
});
