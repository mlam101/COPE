'use strict';
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { GsiServer } = require('./gsi-server');
const { Netcon } = require('./netcon');
const { installCfg, findCs2CfgDir } = require('./gsi-config');
const { estimateTickFromGsi, DemoClock, duelAt } = require('../core/sync');

// ---------------------------------------------------------------- settings
const DEFAULT_SETTINGS = {
  gsiPort: 3555, gsiToken: 'duellens', netconPort: 2121,
  layout: 4, followSpectated: true, preRollSec: 4, overlayOpacity: 0.95, overlayScale: 1,
  widgets: {
    duel: { x: 24, y: 120, visible: true },
    speed: { x: null, y: null, visible: true }, // null = centred near the bottom (movement HUD, includes the timeline)
    keys: { x: null, y: null, visible: true },  // null = bottom-right, level with the HUD
    summary: { x: null, y: 120, visible: true },  // null = right edge
  },
};
let settings = DEFAULT_SETTINGS;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    // layout 2 moved the movement HUD to the bottom centre and folded the timeline into it
    if ((saved.layout || 1) < 2 && saved.widgets) { delete saved.widgets.speed; delete saved.widgets.timeline; }
    // layout 3 raised the HUD and moved the keys into their own panel
    if ((saved.layout || 1) < 3 && saved.widgets) { delete saved.widgets.speed; delete saved.widgets.keys; }
    // layout 4 raised the HUD further; jumps now aim at first contact, so the pre-roll default went 2 -> 4 s
    if ((saved.layout || 1) < 4) {
      if (saved.widgets) { delete saved.widgets.speed; delete saved.widgets.keys; }
      if (saved.preRollSec === 2) saved.preRollSec = 4;
    }
    saved.layout = 4;
    settings = deepMerge(DEFAULT_SETTINGS, saved);
  } catch { settings = structuredClone(DEFAULT_SETTINGS); }
}
function saveSettings() { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch { /* ignore */ } }
function deepMerge(a, b) {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return b === undefined ? a : b;
  const o = { ...a };
  for (const k of Object.keys(b || {})) o[k] = k in a ? deepMerge(a[k], b[k]) : b[k];
  return o;
}

// ------------------------------------------------------------------ state
let dashboard = null, overlay = null;
let overlayEdit = false;
const state = { header: null, analysis: null, selected: null, spectating: null, gsiSeen: 0, netcon: false, lastPhase: null };
const clock = new DemoClock(64);
let gsi = null, netcon = null;

// ----------------------------------------------------------------- worker
const worker = new Worker(path.join(__dirname, 'analysis-worker.js'));
let reqId = 0;
const pending = new Map();
worker.on('message', (m) => {
  if (m.progress) { broadcast('status', { busy: true, text: m.progress.text }); return; }
  const p = pending.get(m.id); if (p) { pending.delete(m.id); m.ok ? p.resolve(m) : p.reject(new Error(m.error)); } });
const ask = (msg) => new Promise((resolve, reject) => { const id = ++reqId; pending.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }); });

function broadcast(channel, payload) {
  for (const w of [dashboard, overlay]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

async function loadDemo(file) {
  broadcast('status', { busy: true, text: `Parsing ${path.basename(file)}…` });
  try {
    const r = await ask({ type: 'load', file });
    onLoaded(r.header);
    return { ok: true, header: r.header };
  } catch (e) {
    broadcast('status', { busy: false, error: e.message });
    return { ok: false, error: e.message };
  }
}

function onLoaded(header) {
  state.header = header; state.analysis = null; state.selected = null;
  clock.tr = header.meta.tickrate || 64;
  broadcast('demo:loaded', header);
  broadcast('status', { busy: false, text: `${header.meta.map} · ${header.rounds.length} rounds · ${header.players.length} players` });
}

async function selectPlayer(steamid) {
  if (!state.header) return { ok: false, error: 'No demo loaded' };
  state.selected = steamid;
  const p = state.header.players.find((x) => x.steamid === steamid);
  broadcast('status', { busy: true, text: `Analyzing duels for ${p ? p.name : steamid}…` });
  try {
    const r = await ask({ type: 'analyze', steamid });
    if (state.selected !== steamid) return { ok: true, stale: true };
    state.analysis = r.analysis;
    broadcast('analysis', r.analysis);
    broadcast('status', { busy: false, text: `${r.analysis.duels.length} duels for ${r.analysis.player.name}` });
    return { ok: true };
  } catch (e) {
    broadcast('status', { busy: false, error: e.message });
    return { ok: false, error: e.message };
  }
}

// ------------------------------------------------------------------- sync
function syncPayload() {
  return {
    anchorTick: clock.anchorTick, anchorTime: clock.anchorTime, rate: clock.rate, offsetTicks: clock.offsetTicks,
    gsiAge: state.gsiSeen ? Date.now() - state.gsiSeen : null, netcon: state.netcon, spectating: state.spectating, phase: state.lastPhase,
  };
}
let syncTimer = null;
function pushSync() { broadcast('sync', syncPayload()); }

function onGsi(data, at) {
  state.gsiSeen = at;
  if (data.player && data.player.steamid) {
    const sid = String(data.player.steamid);
    if (sid !== state.spectating) {
      state.spectating = sid;
      if (settings.followSpectated && state.header && state.header.players.some((p) => p.steamid === sid) && sid !== state.selected) selectPlayer(sid);
    }
  }
  if (!state.header) return;
  state.lastPhase = data.phase_countdowns ? data.phase_countdowns.phase : null;
  const est = estimateTickFromGsi(state.header.rounds, data, clock.tr, clock.tick(at));
  if (est) clock.update(est.tick, at);
  pushSync();
}

function jumpTo(tick, { preRoll = true } = {}) {
  const t = Math.max(0, tick - (preRoll ? settings.preRollSec * clock.tr : 0));
  const sent = netcon && netcon.gotoTick(t);
  clock.set(t, Date.now(), clock.rate || 1);
  pushSync();
  return { ok: !!sent, tick: t, netcon: !!sent };
}

function stepDuel(dir) {
  if (!state.analysis) return;
  const now = clock.tick(Date.now()) ?? 0;
  const ds = state.analysis.duels;
  let target;
  // jump targets are first contact; jumpTo adds the pre-roll
  if (dir > 0) target = ds.find((d) => d.firstContactTick - settings.preRollSec * clock.tr > now + 8);
  else target = [...ds].reverse().find((d) => d.firstContactTick < now - settings.preRollSec * clock.tr - 64);
  if (target) jumpTo(target.firstContactTick);
}

// ----------------------------------------------------------------- windows
function createDashboard() {
  dashboard = new BrowserWindow({
    width: 1500, height: 940, minWidth: 1100, minHeight: 700, backgroundColor: '#0b0e14', title: 'DuelLens',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  dashboard.loadFile(path.join(__dirname, '../renderer/dashboard/index.html'));
  dashboard.on('closed', () => { dashboard = null; app.quit(); });
}

function createOverlay() {
  const { bounds } = screen.getPrimaryDisplay();
  overlay = new BrowserWindow({
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    transparent: true, frame: false, resizable: false, movable: false, hasShadow: false,
    skipTaskbar: true, focusable: false, alwaysOnTop: true, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, '../renderer/overlay/index.html'));
  overlay.on('closed', () => { overlay = null; });
}

function setOverlayEdit(on) {
  overlayEdit = on;
  if (!overlay) return;
  overlay.setIgnoreMouseEvents(!on, { forward: true });
  overlay.setFocusable(on);
  if (on) { overlay.showInactive(); overlay.focus(); }
  overlay.webContents.send('overlay:edit', on);
}

function toggleOverlay(force) {
  if (!overlay) createOverlay();
  const show = force ?? !overlay.isVisible();
  if (show) overlay.showInactive(); else { setOverlayEdit(false); overlay.hide(); }
  broadcast('overlay:visible', show);
  return show;
}

function registerShortcuts() {
  const map = {
    'CommandOrControl+Shift+O': () => toggleOverlay(),
    'CommandOrControl+Shift+E': () => setOverlayEdit(!overlayEdit),
    'CommandOrControl+Shift+Right': () => stepDuel(1),
    'CommandOrControl+Shift+Left': () => stepDuel(-1),
    'CommandOrControl+Shift+Up': () => { clock.nudge(0.25); pushSync(); },
    'CommandOrControl+Shift+Down': () => { clock.nudge(-0.25); pushSync(); },
    'CommandOrControl+Shift+R': () => {
      if (!state.analysis) return;
      const { active } = duelAt(state.analysis.duels, clock.tick(Date.now()) ?? -1);
      if (active) jumpTo(active.firstContactTick);
    },
    'CommandOrControl+Shift+H': () => broadcast('overlay:cycle', null),
  };
  for (const [acc, fn] of Object.entries(map)) { try { globalShortcut.register(acc, fn); } catch { /* taken */ } }
}

// --------------------------------------------------------------------- IPC
ipcMain.handle('demo:open', async () => {
   try {
    const r = await dialog.showOpenDialog(dashboard, { title: 'Open CS2 demo', filters: [{ name: 'CS2 demo', extensions: ['dem'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    return loadDemo(r.filePaths[0]);
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
});
ipcMain.handle('demo:openPath', (_e, file) => (typeof file === 'string' && file.toLowerCase().endsWith('.dem') ? loadDemo(file) : { ok: false, error: 'Not a .dem file' }));
ipcMain.handle('demo:sample', async () => { const r = await ask({ type: 'sample' }); onLoaded(r.header); return { ok: true, header: r.header }; });
ipcMain.handle('player:select', (_e, steamid) => selectPlayer(String(steamid)));
ipcMain.handle('players:all', async () => {
  try { const r = await ask({ type: 'analyzeAll' }); broadcast('status', { busy: false, text: `Analyzed ${r.rows.length} players` }); return { ok: true, rows: r.rows }; }
  catch (e) { broadcast('status', { busy: false, error: e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('batch:pick', async () => {
  const r = await dialog.showOpenDialog(dashboard, { title: 'Add demos (sub-folder name = group)', filters: [{ name: 'CS2 demo', extensions: ['dem'] }], properties: ['openFile', 'openDirectory', 'multiSelections'] });
  if (r.canceled) return [];
  const { groupOf } = require('../core/batch');
  const out = [];
  const walk = (p, root) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) for (const f of fs.readdirSync(p)) walk(path.join(p, f), root);
    else if (p.toLowerCase().endsWith('.dem')) out.push({ file: p, group: groupOf(p, root) });
  };
  for (const p of r.filePaths) walk(p, fs.statSync(p).isDirectory() ? p : path.dirname(p));
  return out;
});
ipcMain.handle('batch:run', async (_e, files, sample) => {
  try { const r = await ask({ type: 'batch', files: files || [], sample: !!sample }); broadcast('status', { busy: false, text: `Batch done: ${r.result.demos.length} demos` }); return { ok: true, result: r.result }; }
  catch (e) { broadcast('status', { busy: false, error: e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('export:csv', async (_e, name, csv) => {
  const r = await dialog.showSaveDialog(dashboard, { defaultPath: name, filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled) return { ok: false };
  fs.writeFileSync(r.filePath, csv);
  return { ok: true, file: r.filePath };
});
ipcMain.handle('overlay:interactive', (_e, on) => { if (overlay && !overlayEdit) overlay.setIgnoreMouseEvents(!on, { forward: true }); });
ipcMain.handle('demo:seek', (_e, deltaSec) => {
  const now = clock.tick(Date.now()); if (now == null) return { ok: false };
  return jumpTo(now + Number(deltaSec) * clock.tr, { preRoll: false });
});
ipcMain.handle('demo:step', (_e, ticks) => {
  const now = clock.tick(Date.now()); if (now == null) return { ok: false };
  netcon && netcon.pause();
  const t = Math.max(0, now + Number(ticks));
  const sent = netcon && netcon.gotoTick(t);
  clock.set(t, Date.now(), 0); pushSync();
  return { ok: !!sent, tick: t };
});
ipcMain.handle('state:get', () => ({ header: state.header, analysis: state.analysis, settings, sync: syncPayload(), overlayVisible: !!(overlay && overlay.isVisible()), overlayEdit }));
ipcMain.handle('settings:set', (_e, patch) => { settings = deepMerge(settings, patch); saveSettings(); broadcast('settings', settings); return settings; });
ipcMain.handle('overlay:toggle', (_e, force) => toggleOverlay(force));
ipcMain.handle('overlay:edit', (_e, on) => { setOverlayEdit(!!on); return overlayEdit; });
ipcMain.handle('demo:goto', (_e, tick, preRoll = true) => jumpTo(Number(tick), { preRoll }));
ipcMain.handle('demo:cmd', (_e, cmd) => {
  if (!netcon) return false;
  switch (cmd && cmd.type) {
    case 'pause': return netcon.pause();
    case 'resume': return netcon.resume();
    case 'toggle': return netcon.togglePause();
    case 'timescale': return netcon.timescale(Number(cmd.value) || 1);
    case 'spectate': return netcon.spectate(cmd.name);
    default: return false;
  }
});
ipcMain.handle('sync:nudge', (_e, sec) => { clock.nudge(Number(sec) || 0); pushSync(); return clock.offsetTicks; });
ipcMain.handle('sync:manual', (_e, tick, rate = 1) => { clock.set(Number(tick), Date.now(), rate); pushSync(); });
ipcMain.handle('gsi:install', () => installCfg({ port: settings.gsiPort, token: settings.gsiToken }));
ipcMain.handle('gsi:cfgDir', () => findCs2CfgDir());
ipcMain.handle('export:json', async () => {
  if (!state.analysis) return { ok: false };
  const r = await dialog.showSaveDialog(dashboard, { defaultPath: `duels-${state.analysis.player.name}.json` });
  if (r.canceled) return { ok: false };
  const { timeline, ...rest } = state.analysis;
  fs.writeFileSync(r.filePath, JSON.stringify({ header: state.header, analysis: rest }, null, 1));
  return { ok: true, file: r.filePath };
});
ipcMain.handle('open:external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// --------------------------------------------------------------- lifecycle
app.whenReady().then(() => {
  loadSettings();
  createDashboard();
  createOverlay();
  registerShortcuts();
  gsi = new GsiServer({ port: settings.gsiPort, token: settings.gsiToken }).start();
  gsi.on('state', onGsi);
  gsi.on('error', (e) => broadcast('status', { error: `GSI listener: ${e.message}` }));
  netcon = new Netcon({ port: settings.netconPort });
  netcon.on('status', (on) => { state.netcon = on; pushSync(); });
  netcon.connect();
  syncTimer = setInterval(pushSync, 1000);
  const arg = process.argv.find((a) => a.toLowerCase().endsWith('.dem'));
  if (arg) dashboard.webContents.once('did-finish-load', () => loadDemo(path.resolve(arg)));
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); clearInterval(syncTimer); gsi && gsi.stop(); netcon && netcon.stop(); worker.terminate(); });
app.on('window-all-closed', () => app.quit());
