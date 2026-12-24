#!/usr/bin/env node
'use strict';
/**
 * Renders the dashboard and overlay in Chromium (Playwright) with a mocked
 * Electron bridge and a generated test match (test/fixtures), and writes screenshots to
 * docs/. Useful for UI work without launching Electron or CS2.
 *   node scripts/preview.js            (needs `playwright` available)
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { generateMatch } = require('../test/fixtures/match-generator');
const { analyzePlayer } = require('../src/core/analyze');
const B = require('../src/core/batch');

// DEMO=path/to/match.dem renders a real demo into a separate folder instead of docs/
const demoFile = process.env.DEMO;
const out = demoFile ? path.join(require('os').tmpdir(), 'DuelLens-preview') : path.join(__dirname, '..', 'docs');
fs.mkdirSync(out, { recursive: true });

const { timelineRow, TIMELINE_EVERY, loadDemo, speedTimeline } = require('../src/core/demo-loader');
const loaded = demoFile ? loadDemo(demoFile) : generateMatch();
const { raw, tickSource } = loaded;
const me = demoFile ? (raw.players.find((p) => p.name === process.env.PLAYER) || raw.players.find((p) => raw.fires.some((f) => f.steamid === p.steamid))).steamid : raw.players[0].steamid;
const analysis = analyzePlayer(raw, me, tickSource);
if (demoFile) analysis.timeline = speedTimeline(loaded.buffer, me, raw.meta.lastTick, TIMELINE_EVERY, raw.meta.buttonsProp, raw.meta.tickrate || 64);
else {
  const ticks = []; for (let t = 0; t <= raw.meta.lastTick; t += TIMELINE_EVERY) ticks.push(t);
  const m = tickSource(ticks, [me]);
  analysis.timeline = ticks.map((t) => timelineRow(t, m.get(t).get(me)));
}
const header = { meta: raw.meta, players: raw.players, rounds: raw.rounds };
const allRows = B.playerRows(B.analyzeAllPlayers(raw, tickSource), { demo: raw.meta.file });
const batchItems = [];
[['faceit lvl 5', 3, 0.1], ['faceit lvl 10', 11, 0.5], ['pro', 29, 0.9]].forEach(([group, seed, skill]) => {
  for (let k = 0; k < 2; k++) { const mm = generateMatch(seed + k, skill); batchItems.push({ file: `${group}/m${k}.dem`, group, analyses: B.analyzeAllPlayers(mm.raw, mm.tickSource) }); }
});
const batch = { ...B.aggregate(batchItems), demos: batchItems.map((i) => ({ file: i.file, group: i.group, ok: true })) };
const settings = { followSpectated: true, preRollSec: 2, overlayScale: 1, overlayOpacity: 0.95,
  widgets: { duel: { x: 24, y: 120, visible: true }, speed: { x: null, y: null, visible: true }, keys: { x: null, y: null, visible: true }, summary: { x: null, y: 120, visible: true } } };

function mockApi(state) {
  // runs in the page
  const listeners = {};
  window.__emit = (ch, p) => (listeners[ch] || []).forEach((f) => f(p));
  // like contextBridge.exposeInMainWorld: a non-configurable, read-only global, so a `const api` in a page script fails here too
  Object.defineProperty(window, 'api', { configurable: false, enumerable: true, writable: false, value: new Proxy({
    getState: async () => state,
    on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); return () => {}; },
    selectPlayer: async () => ({ ok: true }),
    analyzeAll: async () => ({ ok: true, rows: state.allRows }),
    runBatch: async () => ({ ok: true, result: state.batch }),
    pickBatch: async () => state.batchFiles || [],
    recentDemos: async () => state.recent || [],
  }, { get: (t, k) => t[k] || (async () => ({ ok: false })) }) });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1560, height: 1000 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  // pick an interesting duel (won, several shots) for the detail panel
  const focus = analysis.duels.find((d) => d.outcome === 'won' && d.shots.length >= 4) || analysis.duels[0];
  const sync = { anchorTick: null, anchorTime: 0, rate: 1, offsetTicks: 0, gsiAge: 200, netcon: true };
  await page.addInitScript(mockApi, { header, analysis, settings, sync, overlayVisible: false, overlayEdit: false, allRows, batch,
    batchFiles: batchItems.map((i) => ({ file: i.file, group: i.group })) });
  await page.goto('file://' + path.join(__dirname, '../src/renderer/dashboard/index.html'));
  await page.waitForTimeout(300);
  if (errors.length) console.error(errors.join('\n'));
  await page.evaluate((id) => document.querySelector(`#duelTable tr[data-id="${id}"]`).click(), focus.id);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'dashboard.png'), fullPage: true });
  const tab = async (name, file, prep) => {
    await page.click(`#tabs button[data-tab="${name}"]`);
    await page.waitForTimeout(200);
    if (prep) await prep();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, file), fullPage: true });
  };
  await tab('all', 'all-players.png');
  await tab('batch', 'groups.png', async () => { await page.click('#btnBatchAdd'); await page.waitForTimeout(100); await page.click('#btnBatchRun'); });
  await tab('lab', 'spread-lab.png');
  await tab('player', 'dashboard-duellens-rules.png', async () => page.click('#copeRules'));

  // empty state
  const p2 = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2 });
  await p2.addInitScript(mockApi, { header: null, analysis: null, settings, sync: null });
  await p2.goto('file://' + path.join(__dirname, '../src/renderer/dashboard/index.html'));
  await p2.waitForTimeout(200);
  await p2.screenshot({ path: path.join(out, 'dashboard-empty.png') });

  // overlay: freeze the clock in the middle of the focus duel, after its 3rd shot
  const at = focus.shots[Math.min(focus.shots.length - 1, 3)].tick + 2;
  const ov = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  ov.on('pageerror', (e) => errors.push('overlay: ' + e.message));
  await ov.addInitScript(mockApi, { header, analysis, settings, sync: { anchorTick: at, anchorTime: 0, rate: 0, offsetTicks: 0, gsiAge: 150, netcon: true } });
  await ov.goto('file://' + path.join(__dirname, '../src/renderer/overlay/index.html'));
  // stand-in "game" backdrop so the translucent panels read as they would over CS2
  await ov.addStyleTag({ content: `html{background:radial-gradient(ellipse at 60% 40%,#6b7a86,#2b333b 55%,#14181c)!important}
    html::before{content:'demo playback';position:fixed;inset:auto 0 46% 0;text-align:center;font:600 28px system-ui;color:#ffffff30;letter-spacing:.3em;text-transform:uppercase}` });
  await ov.waitForTimeout(600);
  await ov.screenshot({ path: path.join(out, 'overlay.png') });

  // between duels: the HUD keeps running
  const gap = analysis.duels.find((d, i) => analysis.duels[i + 1] && analysis.duels[i + 1].startTick - d.endTick > 6 * 64);
  if (gap) {
    await ov.evaluate((t) => { window.__emit('sync', { anchorTick: t, anchorTime: 0, rate: 0, offsetTicks: 0, gsiAge: 150, netcon: true }); }, gap.endTick + 2 * 64);
    await ov.waitForTimeout(300);
    await ov.screenshot({ path: path.join(out, 'overlay-between-duels.png') });
  }
  // a moment where the player is strafing with A held (key panel + HOLDING annotation)
  const strafe = analysis.duels.flatMap((d) => d.speedTrace.map((p, i) => ({ d, p, i })))
    .find(({ d, p, i }) => i > 20 && (p.buttons & 512) && d.speedTrace.slice(i - 12, i).every((q) => q.buttons & 512));
  if (strafe) {
    await ov.evaluate((t) => { window.__emit('sync', { anchorTick: t, anchorTime: 0, rate: 0, offsetTicks: 0, gsiAge: 150, netcon: true }); }, strafe.p.tick);
    await ov.waitForTimeout(300);
    await ov.screenshot({ path: path.join(out, 'overlay-hud.png'), clip: { x: 300, y: 600, width: 1620, height: 420 } });
  }

  await browser.close();
  if (errors.length) { console.error('page errors:\n' + errors.join('\n')); process.exit(1); }
  console.log(`wrote ${out}/*.png`);
})();
