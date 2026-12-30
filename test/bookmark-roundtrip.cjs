'use strict';
// Exercise the renderer bridge, session persistence, worker cache and playback
// monitor together. Only the two external CS2 data sources are simulated.
require('./isolated-electron.cjs')(async () => {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { app, BrowserWindow } = require('electron');
  const { Netcon } = require('../src/main/netcon');
  const { GsiServer } = require('../src/main/gsi-server');
  const { AnalysisCache } = require('../src/main/analysis-cache');
  const { buildMatch } = require('./fixtures/match-generator');
  const { analyzePlayer } = require('../src/core/analyze');
  const profile = app.getPath('userData'), file = path.join(profile, 'fixture.dem');
  const damaged = '{"bookmarks":[';
  fs.writeFileSync(path.join(profile, 'session.json'), damaged);
  fs.writeFileSync(file, 'cache identity fixture');
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
    followSpectated: false, autoInstallGsi: false, gsiPort: 0, netconPort: 0,
  }));
  const players = [{ steamid: '11', name: 'Viewer', team: 2 }, { steamid: '22', name: 'Opponent', team: 3 }];
  const { raw, tickSource } = buildMatch({ players, me: '11', rounds: 1, duels: [] });
  const header = { meta: { ...raw.meta, file: path.basename(file) }, rounds: raw.rounds, players, movementRoster: ['11'] };
  header.meta.coverage = { total: 3, measured: 3, judged: 2, status:'ready' };
  const analysis = { ...analyzePlayer(raw, '11', tickSource), timeline: [[900, 0, 1]] };
  new AnalysisCache(path.join(profile, 'analysis-cache')).write(file, { header, players: { 11: analysis }, all: [] });
  require('./fixtures/match-cache.cjs')(profile, file, raw, players);
  let recording = 'fixture.dem', tick = 900, gsi;
  const report = () => gsi.emit('state', { map: { name: raw.meta.map }, player: { steamid: '11' } }, Date.now());
  GsiServer.prototype.start = function () { gsi = this; return this; };
  Netcon.prototype.connect = function () { this.connected = true; this.emit('status', true); };
  Netcon.prototype.readDemoPosition = async () => 'Currently playing ' + tick + ' of 11000 ticks. Minutes:2 File:' + recording;
  Netcon.prototype.send = command => {
    if (command.startsWith('demo_gototick ')) tick = Number(command.split(' ')[1]);
    if (command === 'spec_player "Viewer"') setImmediate(report);
    return true;
  };
  require('../src/main/main');
  try {
    await app.whenReady();
    const wc = BrowserWindow.getAllWindows().find(w => !w.isAlwaysOnTop()).webContents;
    if (wc.isLoading()) await new Promise(resolve => wc.once('did-finish-load', resolve));
    const read = js => wc.executeJavaScript(js);
    assert.ok((await read('api.openRecent(' + JSON.stringify(file) + ')')).ok);
    assert.equal(fs.readFileSync(path.join(profile, 'session.json.bak'), 'utf8'), damaged);
    assert.deepEqual((await read('api.recentDemos()'))[0].coverage, header.meta.coverage);
    await read('renderRecent()');
    assert.match(await read("document.querySelector('.coverage-summary').textContent"), /2 \/ 3/);
    assert.match(await read("$('dataQuality').textContent"), /Coverage/);
    report();
    const mark = await read("api.addBookmark('First duel', 0.25)");
    assert.ok(mark.ok, mark.error);
    assert.equal(mark.mark.tick, 900);
    recording = 'other.dem';
    assert.equal((await read("api.addBookmark('Wrong demo', null)")).ok, false);
    recording = 'D:/unrelated/fixture.dem';
    assert.equal((await read("api.addBookmark('Same name, other folder', null)")).ok, false);
    recording = 'fixture.dem'; tick = 950;
    const opened = await read('api.openBookmark(' + JSON.stringify(mark.mark.id) + ')');
    assert.ok(opened.ok, opened.error);
    assert.equal(opened.tick, 900);
    assert.equal((await read('api.getState()')).analysis.player.steamid, '11');
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'session.json')));
    assert.equal(saved.bookmarks[0].rate, 0.25);
    await read("document.getElementById('btnBookmarks').click()");
    for (let i = 0; i < 50 && !await read("document.querySelector('.open-mark') !== null"); i++) await new Promise(r => setTimeout(r, 20));
    assert.match(await read("document.querySelector('.open-mark').textContent"), /First duel.*Viewer.*0.25/);
    if (process.env.COPE_TEST_SCREENSHOT) fs.writeFileSync(process.env.COPE_TEST_SCREENSHOT, (await wc.capturePage()).toPNG());
    await read('api.removeBookmark(' + JSON.stringify(mark.mark.id) + ')');
    assert.deepEqual(await read('api.listBookmarks()'), []);
    console.log('Bookmark saved, restored, displayed and removed');
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
