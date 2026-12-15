'use strict';
// Run the interaction test with Node. The real renderer and preload receive a deterministic
// match through IPC. No Steam, game connection or installed GSI file is used.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildMatch } = require('./fixtures/match-generator');
const { analyzePlayer } = require('../src/core/analyze');
const { timelineRow } = require('../src/core/demo-loader');

module.exports = function checkOverlay(check) {
  require('./isolated-electron.cjs')(() => {
    app.whenReady().then(async () => {
      const players = [{ steamid: '1', name: 'Review', team: 2 }, { steamid: '2', name: 'Opponent', team: 3 }];
      const { raw, tickSource } = buildMatch({ players, me: '1', rounds: 1, duels: [{
        round: 0, enemy: '2', at: 10, dist: 800, weapon: 'ak47', enemyWeapon: 'ak47', move: 'moving',
        shots: [{ dt: 0.1, hit: true }, { dt: 0.3, hit: true }],
        enemyShots: [{ dt: 0, hit: true }, { dt: 0.08, hit: true }],
      }] });
      const analysis = analyzePlayer(raw, '1', tickSource);
      const shot = analysis.duels[0].shots.at(-1), tick = shot.tick;
      const ticks = Array.from({ length: 270 }, (_, i) => tick - 269 + i);
      const frames = tickSource(ticks, ['1']);
      analysis.timeline = ticks.map(t => timelineRow(t, frames.get(t)?.get('1')));
      const sync = { anchorTick: tick, anchorTime: Date.now(), rate: 0, netcon: true, gsiAge: 0 };
      const settings = { widgets: Object.fromEntries(['chip', 'keys', 'speed', 'duel', 'summary', 'playback'].map(k => [k, { visible: true, x: null, y: null }])) };
      settings.widgets.duel = { visible: true, x: 24, y: 80 };
      settings.widgets.summary.y = 80;
      const calls = [];
      const win = new BrowserWindow({ width: 1440, height: 900, show: false, useContentSize: true,
        webPreferences: { backgroundThrottling: false, preload: path.join(__dirname, '../src/main/preload.js') } });
      const wc = win.webContents;
      ipcMain.handle('state:get', () => ({ settings, analysis, sync, header: { meta: raw.meta, rounds: raw.rounds, players } }));
      for (const channel of ['overlay:interactive', 'demo:seek', 'demo:goto', 'demo:watchDuel', 'demo:step']) {
        ipcMain.handle(channel, (_event, ...args) => {
          calls.push([channel, ...args]);
          return channel === 'demo:watchDuel' ? { ok: true } : true;
        });
      }
      ipcMain.handle('settings:set', (_e, patch) => {
        for (const [key, values] of Object.entries(patch.widgets)) Object.assign(settings.widgets[key], values);
        wc.send('settings', settings);
        return settings;
      });
      const errors = [];
      wc.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
      await win.loadFile(path.join(__dirname, '../src/renderer/overlay/index.html'));
      const read = js => wc.executeJavaScript(js);
      async function until(js) {
        for (let n = 0; n < 100; n++) {
          if (await read(js)) return;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        throw new Error('Timed out waiting for ' + js + '\n' + errors.join('\n'));
      }
      await until("document.getElementById('spdVal').textContent.match(/[0-9]/)");
      const selectors = await check({ read, until, wc, calls, tick, settings, assert });
      assert.deepEqual(errors, []);
      if (process.env.COPE_TEST_SCREENSHOT) {
        const area = await read(`(() => {
          const boxes = ${JSON.stringify(selectors)}.map(s => document.querySelector(s).getBoundingClientRect());
          const x = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.left))) - 8);
          const y = Math.max(0, Math.floor(Math.min(...boxes.map(b => b.top))) - 8);
          const right = Math.min(innerWidth, Math.ceil(Math.max(...boxes.map(b => b.right))) + 8);
          const bottom = Math.min(innerHeight, Math.ceil(Math.max(...boxes.map(b => b.bottom))) + 8);
          return { x, y, width: right - x, height: bottom - y };
        })()`);
        fs.writeFileSync(process.env.COPE_TEST_SCREENSHOT, (await wc.capturePage(area)).toPNG());
      }
      console.log('Overlay interaction passed');
      app.exit(0);
    }).catch(error => { console.error(error); app.exit(1); });
  });
};
