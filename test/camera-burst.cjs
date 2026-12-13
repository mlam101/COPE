'use strict';
require('./isolated-electron.cjs')(async () => {
  const { app, BrowserWindow } = require('electron');
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { Netcon } = require('../src/main/netcon');
  const { GsiServer } = require('../src/main/gsi-server');
  const { AnalysisCache } = require('../src/main/analysis-cache');
  const { buildMatch } = require('./fixtures/match-generator');
  const { analyzePlayer } = require('../src/core/analyze');
  const profile = app.getPath('userData'), file = path.join(profile, 'selection.dem');
  fs.writeFileSync(file, 'cache identity fixture');
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ followSpectated: true, autoInstallGsi: false, gsiPort: 0, netconPort: 0 }));
  const players = ['Alpha', 'Bravo', 'Charlie'].map((name, i) => ({ steamid: String(i + 1), name, team: i ? 3 : 2 }));
  const { raw, tickSource } = buildMatch({ players, me: '1', rounds: 1, duels: [] });
  const header = { meta: { ...raw.meta, file: path.basename(file) }, rounds: raw.rounds, players, movementRoster: players.map(p => p.steamid) };
  const saved = Object.fromEntries(players.map(p => [p.steamid, { ...analyzePlayer(raw, p.steamid, tickSource), timeline: [[900, 0, 1]] }]));
  new AnalysisCache(path.join(profile, 'analysis-cache')).write(file, { header, players: saved, all: [] });
  let gsi;
  GsiServer.prototype.start = function () { gsi = this; return this; };
  Netcon.prototype.connect = function () { this.connected = true; this.emit('status', true); };
  Netcon.prototype.readDemoPosition = async () => 'Currently playing 900 of 11000 ticks. Minutes:2 File:selection.dem';
  require('../src/main/main');
  try {
    await app.whenReady();
    const windows = BrowserWindow.getAllWindows();
    const dash = windows.find(w => !w.isAlwaysOnTop()).webContents, overlay = windows.find(w => w.isAlwaysOnTop()).webContents;
    for (const wc of [dash, overlay]) if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    const read = js => dash.executeJavaScript(js);
    async function until(fn) {
      for (let n = 0; n < 180; n++) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); }
      throw Error('Timed out waiting for the camera transition');
    }
    const hot = process.argv.includes('--prepared');
    if (hot) await overlay.executeJavaScript("window.readyIds = new Set(); api.on('player:prepare', p => readyIds.add(p.analysis.player.steamid)); void 0");
    assert.ok((await read('api.openRecent(' + JSON.stringify(file) + ')')).ok);
    await until(() => read('api.getState().then(s => s.sync.anchorTick === 900)'));
    if (hot) await until(() => overlay.executeJavaScript('readyIds.size === 3'));
    await dash.executeJavaScript("window.loadNames = []; api.on('player:loading', p => { if (p) loadNames.push(p.name); }); void 0");
    for (const steamid of ['1', '2', '1', '3']) gsi.emit('state', { map: { name: raw.meta.map }, player: { steamid } }, Date.now());
    await until(async () => await read("document.querySelector('#playerSelect').value === '3'") &&
      await overlay.executeJavaScript("document.getElementById('chip').textContent.includes('Charlie')"));
    assert.equal(await read("S.analysis.player.name"), 'Charlie');
    assert.equal(await overlay.executeJavaScript("O.analysis.player.name"), 'Charlie');
    if (hot) assert.deepEqual(await read('loadNames'), []);
    console.log('Both renderers committed the last of four camera updates', hot ? 'with prepared curves' : '');
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
