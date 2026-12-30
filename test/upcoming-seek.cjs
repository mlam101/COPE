'use strict';
// Exercise the real IPC and playback monitor against a controlled CS2 readback.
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
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
    layout: 5, preRollSec: 3, followSpectated: true, autoInstallGsi: false, gsiPort: 0, netconPort: 0,
    widgets: { duel: { visible: true, x: 24, y: 80 } },
  }));
  const players = [{ steamid: '1', name: 'Alpha', team: 2 }, { steamid: '2', name: 'Bravo', team: 3 }];
  const duels = [10, 40].map(at => ({
    round: 0, enemy: '2', at, dist: 900, weapon: 'ak47', enemyWeapon: 'ak47', move: 'still',
    shots: [{ dt: 0.1, hit: true }], enemyShots: [{ dt: 0.15, hit: true }],
  }));
  const { raw, tickSource } = buildMatch({ players, me: '1', rounds: 1, duels });
  const header = { meta: { ...raw.meta, file: path.basename(file) }, rounds: raw.rounds, players, movementRoster: ['1', '2'] };
  const saved = Object.fromEntries(players.map(p => [p.steamid, { ...analyzePlayer(raw, p.steamid, tickSource), timeline: [[900, 0, 1]] }]));
  new AnalysisCache(path.join(profile, 'analysis-cache')).write(file, { header, players: saved, all: [] });
  require('./fixtures/match-cache.cjs')(profile, file, raw, players);
  let gsi, tick = 900;
  const jumps = [], cameras = [];
  const camera = steamid => gsi.emit('state', { map: { name: raw.meta.map }, player: { steamid } }, Date.now());
  GsiServer.prototype.start = function () { gsi = this; return this; };
  Netcon.prototype.connect = function () { this.connected = true; this.emit('status', true); };
  Netcon.prototype.gotoTick = (target, paused) => { jumps.push([target, paused]); return true; };
  Netcon.prototype.send = cmd => { assert.equal(cmd, 'spec_mode 1'); return true; };
  Netcon.prototype.spectate = name => { cameras.push(name); return true; };
  Netcon.prototype.readDemoPosition = async () => `Currently playing ${tick} of 11000 ticks. Minutes:2 File:selection.dem`;
  require('../src/main/main');
  try {
    await app.whenReady();
    const overlay = BrowserWindow.getAllWindows().find(w => w.isAlwaysOnTop()).webContents;
    if (overlay.isLoading()) await new Promise(resolve => overlay.once('did-finish-load', resolve));
    const hud = js => overlay.executeJavaScript(js);
    async function until(fn, label) {
      for (let n = 0; n < 180; n++) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); }
      throw Error('Timed out waiting for ' + label);
    }
    const dashboard = BrowserWindow.getAllWindows().find(w => !w.isAlwaysOnTop()).webContents;
    if (dashboard.isLoading()) await new Promise(resolve => dashboard.once('did-finish-load', resolve));
    assert.ok((await dashboard.executeJavaScript('api.openRecent(' + JSON.stringify(file) + ')')).ok);
    await until(() => hud('O.sync.anchorTick === 900'), 'initial position');
    camera('1');
    await until(() => hud("document.querySelectorAll('.up-row').length === 2"), 'upcoming rows');
    const contact = saved['1'].duels[1].firstContactTick;
    assert.equal((await hud(`api.watchDuel('2', 2, ${contact})`)).ok, false);
    assert.equal((await hud(`api.watchDuel('1', 2, ${contact + 1})`)).ok, false);
    assert.equal(jumps.length, 0);
    await hud("document.querySelectorAll('.up-row')[1].click()");
    await until(() => hud('O.sync.awaitingSeek'), 'pending seek');
    const target = contact - 3 * raw.meta.tickrate;
    camera('2');
    assert.equal((await hud(`api.watchDuel('1', 2, ${contact})`)).ok, false);
    assert.deepEqual(jumps, [[target, true]]);
    assert.deepEqual(cameras, []);
    tick = target;
    await until(() => cameras.length === 1, 'camera request');
    assert.deepEqual(cameras, ['Alpha']);
    camera('1');
    await until(() => hud("!$('upcoming').hidden && !$('upList').querySelector('button').disabled"), 'confirmed position');
    assert.deepEqual(await hud('[O.analysis.player.name, O.sync.anchorTick, O.sync.rate]'), ['Alpha', target, 0]);
    console.log('Confirmed seek and camera passed');
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
