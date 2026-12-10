#!/usr/bin/env node
'use strict';
/**
 * Renders the dashboard and overlay in Chromium (Playwright) with a mocked
 * Electron bridge and the synthetic sample match, and writes screenshots to
 * docs/. Useful for UI work without launching Electron or CS2.
 *   node scripts/preview.js            (needs `playwright` available)
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { sampleMatch } = require('../src/core/synthetic');
const { analyzePlayer } = require('../src/core/analyze');

const out = path.join(__dirname, '..', 'docs');
fs.mkdirSync(out, { recursive: true });

const { raw, tickSource } = sampleMatch();
const me = raw.players[0].steamid;
const analysis = analyzePlayer(raw, me, tickSource);
const ticks = []; for (let t = 0; t <= raw.meta.lastTick; t += 4) ticks.push(t);
const m = tickSource(ticks, [me]);
analysis.timeline = ticks.map((t) => { const s = m.get(t).get(me); return [t, Math.round(Math.hypot(s.vx, s.vy)), s.alive ? 1 : 0, s.weapon, 0]; });
const header = { meta: raw.meta, players: raw.players, rounds: raw.rounds };
const settings = { followSpectated: true, preRollSec: 2, overlayScale: 1, overlayOpacity: 0.95,
  widgets: { duel: { x: 24, y: 120, visible: true }, speed: { x: 24, y: 470, visible: true }, timeline: { x: null, y: null, visible: true }, summary: { x: null, y: 120, visible: true } } };

function mockApi(state) {
  // runs in the page
  const listeners = {};
  window.__emit = (ch, p) => (listeners[ch] || []).forEach((f) => f(p));
  window.api = new Proxy({
    getState: async () => state,
    on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); return () => {}; },
    selectPlayer: async () => ({ ok: true }),
  }, { get: (t, k) => t[k] || (async () => ({ ok: false })) });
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
  await page.addInitScript(mockApi, { header, analysis, settings, sync, overlayVisible: false, overlayEdit: false });
  await page.goto('file://' + path.join(__dirname, '../src/renderer/dashboard/index.html'));
  await page.waitForTimeout(300);
  await page.evaluate((id) => document.querySelector(`#duelTable tr[data-id="${id}"]`).click(), focus.id);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'dashboard.png'), fullPage: true });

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

  await browser.close();
  if (errors.length) { console.error('page errors:\n' + errors.join('\n')); process.exit(1); }
  console.log('wrote docs/dashboard.png, docs/dashboard-empty.png, docs/overlay.png');
})();
