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
  const duels = [10, 40].map(at => ({
    round: 0, enemy: '3', at, dist: 900, weapon: 'ak47', enemyWeapon: 'ak47', move: 'still',
    shots: [{ dt: 0.1, hit: true }], enemyShots: [{ dt: 0.15, hit: true }],
  }));
  const { raw, tickSource } = buildMatch({ players, me: '1', rounds: 1, duels });
  const header = { meta: { ...raw.meta, file: path.basename(file) }, rounds: raw.rounds, players, movementRoster: players.map(p => p.steamid) };
  const saved = Object.fromEntries(players.map(p => [p.steamid, { ...analyzePlayer(raw, p.steamid, tickSource), timeline: [[900, 0, 1]] }]));
  new AnalysisCache(path.join(profile, 'analysis-cache')).write(file, { header, players: saved, all: [] });
  require('./fixtures/match-cache.cjs')(profile, file, raw, players);
  let gsi;
  GsiServer.prototype.start = function () { gsi = this; return this; };
  Netcon.prototype.connect = function () { this.connected = true; this.emit('status', true); };
  let tick = 900;
  const jumps = [], cameras = [];
  const modes = [];
  Netcon.prototype.send = command => { modes.push(command); return true; };
  require('../src/main/replay-session').ReplaySession.prototype.start = async function (source) {
    assert.equal(source, file);
    return { ok:true, saved:true };
  };
  Netcon.prototype.gotoTick = (target, paused) => { jumps.push([target, paused]); return true; };
  Netcon.prototype.spectate = name => { cameras.push(name); return true; };
  Netcon.prototype.readDemoPosition = async () => `Currently playing ${tick} of 11000 ticks. Minutes:2 File:selection.dem`;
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
    const [first, second] = saved['3'].duels;
    await until(() => read("$('detail').textContent.match(/Next(:| duel) #1/)"));
    await read("api.setSettings({widgets: {duel: {visible:true}}})");
    const hud = js => overlay.executeJavaScript(js);
    await until(() => hud("document.querySelectorAll('.up-row').length === 2"));
    const observe = steamid => gsi.emit('state', { map:{name:raw.meta.map}, player:{steamid} }, Date.now());
    await hud("$('upLock').click()");
    await until(() => read("S.sync.playerLocked && $('lockPlayer').ariaPressed === 'true'"));
    await until(() => hud("$('upLock').ariaPressed === 'true'"));
    observe('1');
    await until(() => hud("O.sync.spectating === '1' && $('chipText').textContent.includes('Alpha')"));
    assert.equal(await read("S.analysis.player.name"), 'Charlie');
    assert.equal(await hud("document.querySelector('#upLock b').textContent"), 'Charlie');
    assert.equal(await hud("document.querySelectorAll('.up-row').length"), 2);
    // The lock keeps Charlie selected, but does not prove that the camera
    // actually left Alpha. Even a fresh update for Alpha must fail.
    const wrong = hud(`api.watchDuel('3', 2, ${second.firstContactTick})`);
    await until(() => jumps.length === 1);
    tick = jumps[0][0];
    await until(() => cameras.length === 1);
    observe('1');
    assert.equal((await wrong).ok, false);
    assert.equal(await read('S.analysis.player.name'), 'Charlie');
    jumps.length = cameras.length = 0;
    tick = 900;
    await until(() => read('S.sync.anchorTick === 900'));
    observe('1');
    await read("api.setSettings({followSpectated:false})");
    await hud("$('upLock').click()");
    await until(() => hud("O.analysis.player.name === 'Alpha' && !O.sync.playerLocked && $('upLock').ariaPressed === 'false'"));
    await until(() => read("S.analysis.player.name === 'Alpha' && !$('followCs2').checked"));
    observe('2');
    await until(() => hud("O.analysis.player.name === 'Bravo'"));
    await read("api.setSettings({followSpectated:true})");
    observe('3');
    await until(() => hud("O.analysis.player.name === 'Charlie' && document.querySelectorAll('.up-row').length === 2"));
    assert.equal((await hud(`api.watchDuel('1', 2, ${second.firstContactTick})`)).ok, false);
    assert.equal(jumps.length, 0);
    await hud("document.querySelectorAll('.up-row')[1].click()");
    await until(() => read('S.sync.awaitingSeek'));
    const target = second.firstContactTick - 4 * raw.meta.tickrate;
    assert.deepEqual(jumps, [[target, true]]);
    assert.deepEqual(cameras, []);
    tick = target;
    await until(() => cameras.length === 1);
    assert.deepEqual(cameras, ['Charlie']);
    observe('3');
    await until(() => hud("!$('upcoming').hidden && !$('upList').querySelector('button').disabled"));
    const seek = read(`api.gotoTick(${second.firstContactTick}, false, true)`);
    await until(() => read('S.sync.awaitingSeek'));
    gsi.emit('state', { map: { name: raw.meta.map, round: 0 }, player: { steamid: '3' },
      phase_countdowns: { phase: 'live', phase_ends_in: '105' } }, Date.now());
    await until(() => read("S.sync.phase === 'live'"));
    assert.deepEqual(await read('[S.sync.anchorTick, S.selectedDuel]'), [null, null]);
    tick = second.firstContactTick;
    assert.ok((await seek).ok);
    await until(() => read("S.selectedDuel === 2 && $('detail').querySelector('h2')?.textContent.includes('Duel 2')"));
    await until(async () => await overlay.executeJavaScript('duelState(nowTick()).active?.id') === second.id);
    // A countdown from another map must not override a confirmed console tick.
    gsi.emit('state', { map: { name: 'de_nuke', round: 0 }, player: { steamid: '1' },
      phase_countdowns: { phase: 'live', phase_ends_in: '105' } }, Date.now());
    await until(() => read("S.sync.spectating === '1'"));
    assert.deepEqual(await read('[S.analysis.player.name, S.selectedDuel]'), ['Charlie', second.id]);
    // A spectator without a matching player must not keep the old duel on screen.
    gsi.emit('state', { map: { name: raw.meta.map } }, Date.now());
    await until(() => read("S.selectedDuel === null && $('detail').textContent.match(/Waiting for a player|Select a player/)"));
    gsi.emit('state', { map: { name: raw.meta.map }, player: { steamid: '3' } }, Date.now());
    await until(() => read('S.selectedDuel === 2'));
    await read("document.querySelector('#duelTable tr[data-id=\"1\"]').click()");
    tick = first.firstContactTick;
    await until(() => read("!$('followCs2').checked && S.sync.anchorTick === " + tick));
    tick = second.firstContactTick;
    await until(() => read('S.sync.anchorTick === ' + tick));
    assert.equal(await read('S.selectedDuel'), first.id);
    await read("$('followCs2').click()");
    await until(() => read("S.selectedDuel === 2 && $('followCs2').checked"));
    if (process.env.COPE_TEST_SCREENSHOT) {
      await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      fs.writeFileSync(process.env.COPE_TEST_SCREENSHOT, (await dash.capturePage()).toPNG());
    }
    if (process.platform === 'win32') {
      tick = 0;
      await until(() => read('S.sync.anchorTick === 0'));
      assert.equal((await read('api.startReplay()')).ok, true);
      observe('1');
      tick = 80;
      await until(() => read('S.sync.aiming && S.sync.anchorTick === 80'));
      assert.deepEqual(cameras, ['Charlie']);
      assert.equal(await read('S.analysis.player.name'), 'Charlie');
      tick = 96;
      await until(() => cameras.length === 2);
      assert.equal(cameras[1], 'Charlie');
      assert.equal(modes.at(-1), 'spec_mode 1');
      observe('3');
      await until(() => read('!S.sync.aiming'));
      await read("$('playerSelect').click(); $('playerChoices').querySelector('button[value=\"1\"]').click()");
      await until(() => cameras.at(-1) === 'Alpha');
      observe('1');
      await until(() => read("!S.sync.aiming && S.analysis.player.name === 'Alpha'"));
    }
    console.log('Camera selection, lock, follow and duel jump passed', hot ? 'with prepared curves' : '');
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
