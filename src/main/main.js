'use strict';
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { GsiServer } = require('./gsi-server');
const { PlaybackMonitor, readPosition, currentRecording } = require('./playback-monitor');
const { Netcon } = require('./netcon');
const { installCfg, ensureCfg, findCs2CfgDir } = require('./gsi-config');
const { ForegroundWatcher, overlayShouldShow } = require('./foreground');
const { estimateTickFromGsi, DemoClock, duelAt } = require('../core/sync');

// ---------------------------------------------------------------- settings
const DEFAULT_SETTINGS = {
  gsiPort: 3555, gsiToken: 'duellens', netconPort: 2121,
  layout: 5, followSpectated: true, autoInstallGsi: true, autoHideOverlay: true, preRollSec: 4, overlayOpacity: 0.95, overlayScale: 1,
  widgets: {
    duel: { x: 24, y: 120, visible: true },
    speed: { x: null, y: null, visible: true }, // null = centred near the bottom (movement HUD, includes the timeline)
    keys: { x: null, y: null, visible: true },  // null = bottom-right, level with the HUD
    summary: { x: null, y: 120, visible: true },  // null = right edge
    chip: { x: null, y: null, visible: true },    // null = top-left corner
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
    // layout 5 removed the timeline and moved the HUD higher
    if ((saved.layout || 1) < 5 && saved.widgets) { delete saved.widgets.speed; delete saved.widgets.keys; }
    saved.layout = 5;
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

// ---------------------------------------------------------------- session
// Where the user left off, restored on the next start: the open demo and its player
// (their analyses come back from analysis-cache, so nothing is re-analyzed), and the
// Many demos list with its last results. UI state (tab, sorts, scroll) lives in the
// renderer (dashboard/session.js).
const zlib = require('zlib');
let session = {};
const sessionFile = () => path.join(app.getPath('userData'), 'session.json');
const batchResultFile = () => path.join(app.getPath('userData'), 'batch-session.json.gz');
function loadSession() { try { session = JSON.parse(fs.readFileSync(sessionFile(), 'utf8')) || {}; } catch { session = {}; } }
function saveSession(patch) {
  const next = { ...session, ...patch }, target = sessionFile();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target + '.tmp', JSON.stringify(next));
    fs.renameSync(target + '.tmp', target);
    session = next;
    return true;
  } catch { return false; }
}
function saveBatchResult(result) {
  try { const tmp = batchResultFile() + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(result))); fs.renameSync(tmp, batchResultFile()); } catch { /* ignore */ }
}
function readBatchResult() { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(batchResultFile())).toString('utf8')); } catch { return null; } }
async function restoreSession() {
  const { demo, player } = session;
  if (!demo || !fs.existsSync(demo)) return;
  const r = await loadDemo(demo);
  if (r.ok && player && state.header && state.header.players.some((p) => p.steamid === player)) await selectPlayer(player);
}

// ------------------------------------------------------------------ state
let dashboard = null, overlay = null;
let overlayEdit = false, restoringBookmark = false;
const state = { header: null, analysis: null, selected: null, spectating: null, gsiSeen: 0, netcon: false, lastPhase: null,
  overlayWanted: false, gsiCfg: null };
const clock = new DemoClock(64);
let gsi = null, netcon = null, fgWatch = null;

// ----------------------------------------------------------------- worker
// workerData.cacheDir: saved analyses (analysis-cache.js), kept between sessions
const worker = new Worker(path.join(__dirname, 'analysis-worker.js'), { workerData: { cacheDir: path.join(app.getPath('userData'), 'analysis-cache') } });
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
    if (session.demo !== path.resolve(file) && playback) playback.lastSpeed = null;
    state.loadId = (state.loadId || 0) + 1;
    onLoaded(r.header, r.fromDisk);
    saveSession({ demo: path.resolve(file), player: null });
    return { ok: true, header: r.header };
  } catch (e) {
    broadcast('status', { busy: false, error: e.message });
    return { ok: false, error: e.message };
  }
}

function onLoaded(header, fromDisk) {
  state.header = header; state.analysis = null; state.selected = null;
  playback?.reset();
  clock.offsetTicks = 0;
  clock.tr = header.meta.tickrate || 64;
  broadcast('demo:loaded', header);
  broadcast('status', { busy: false, text: `${header.meta.map} · ${header.rounds.length} rounds · ${header.players.length} players${fromDisk ? ' · saved analysis' : ''}` });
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
    saveSession({ player: steamid });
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
    generation: playback?.generation, awaitingSeek: restoringBookmark || !!playback?.pending, anchorTick: restoringBookmark ? null : clock.anchorTick, anchorTime: clock.anchorTime, rate: clock.rate, offsetTicks: clock.offsetTicks,
    gsiAge: state.gsiSeen ? Date.now() - state.gsiSeen : null, netcon: state.netcon, spectating: state.spectating, phase: state.lastPhase,
  };
}
let syncTimer = null, playback = null;
function pushSync() {
  broadcast('sync', syncPayload());
}

function onGsi(data, at) {
  state.gsiSeen = at;
  state.gameMenu = !data.map && data.player?.activity === 'menu';
  state.cameraMap = data.map?.name;
  if (!data.player?.steamid) state.spectating = null;
  if (data.player && data.player.steamid) {
    const sid = String(data.player.steamid);
    if (sid !== state.spectating) {
      state.spectating = sid;
      if (!restoringBookmark && settings.followSpectated && state.header && state.header.players.some((p) => p.steamid === sid) && sid !== state.selected) selectPlayer(sid);
    }
  }
  if (!state.header) return;
  state.lastPhase = data.phase_countdowns ? data.phase_countdowns.phase : null;
  const est = estimateTickFromGsi(state.header.rounds, data, clock.tr, clock.tick(at));
  if (est && state.cameraMap === state.header.meta.map && !state.netcon) clock.update(est.tick, at);
  pushSync();
}

function jumpTo(tick, { preRoll = true, pauseAtTarget = false } = {}) {
  const t = Math.max(0, tick - (preRoll ? settings.preRollSec * clock.tr : 0));
  return playback ? playback.seek(Math.round(t), { pauseAtTarget }) : { ok: false, tick: null };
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
  if (on) { state.overlayWanted = true; overlay.showInactive(); overlay.focus(); broadcast('overlay:visible', true); }
  overlay.webContents.send('overlay:edit', on);
  applyOverlayVisibility();
}

// The overlay is on screen when the user has it switched on and, with
// autoHideOverlay, only while CS2 is the active window (not minimized).
function applyOverlayVisibility() {
  if (!overlay) return;
  const show = overlayShouldShow({ wanted: state.overlayWanted, autoHide: settings.autoHideOverlay, fg: fgWatch && fgWatch.current, editing: overlayEdit });
  if (show && !overlay.isVisible()) overlay.showInactive();
  else if (!show && overlay.isVisible()) overlay.hide();
}

function toggleOverlay(force) {
  if (!overlay) createOverlay();
  const want = force ?? !state.overlayWanted;
  state.overlayWanted = want;
  if (!want) setOverlayEdit(false);
  applyOverlayVisibility();
  if (want && !overlay.isVisible()) broadcast('status', { busy: false, text: 'Overlay on: it appears when CS2 is the active window' });
  broadcast('overlay:visible', want);
  return want;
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
ipcMain.handle('batch:run', async (_e, files) => {
  try { const r = await ask({ type: 'batch', files: files || [] }); saveSession({ batchFiles: files || [] }); saveBatchResult(r.result); broadcast('status', { busy: false, text: `Batch done: ${r.result.demos.length} demos` }); return { ok: true, result: r.result }; }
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
  const t = Math.max(0, now + Number(ticks));
  return jumpTo(t, { preRoll: false, pauseAtTarget: true });
});
ipcMain.handle('state:get', () => ({ header: state.header, analysis: state.analysis, settings, sync: syncPayload(), overlayVisible: state.overlayWanted, overlayEdit, gsiCfg: state.gsiCfg }));
// every overlay box back to its default spot (or just one: key)
ipcMain.handle('overlay:resetLayout', (_e, key) => {
  const keys = key ? [key] : Object.keys(DEFAULT_SETTINGS.widgets);
  const widgets = {};
  for (const k of keys) if (DEFAULT_SETTINGS.widgets[k]) widgets[k] = { x: DEFAULT_SETTINGS.widgets[k].x, y: DEFAULT_SETTINGS.widgets[k].y };
  settings = deepMerge(settings, { widgets }); saveSettings(); broadcast('settings', settings);
  return settings;
});
ipcMain.handle('settings:set', (_e, patch) => { settings = deepMerge(settings, patch); saveSettings(); broadcast('settings', settings); applyOverlayVisibility(); return settings; });
ipcMain.handle('overlay:toggle', (_e, force) => toggleOverlay(force));
ipcMain.handle('overlay:edit', (_e, on) => { setOverlayEdit(!!on); return overlayEdit; });
// Bookmarks keep CS2's recording name as well as the local analysis path:
// the game and COPE can open copies in different directories.
const bookmarks = () => session.bookmarks || [];
ipcMain.handle('bookmarks:list', () => bookmarks());
function writeBookmarks(list) {
  if (!saveSession({ bookmarks: list })) return { ok: false, error: 'Could not save bookmarks on disk.' };
  return { ok: true };
}
ipcMain.handle('bookmarks:remove', (_e, id) => writeBookmarks(bookmarks().filter(b => b.id !== id)));
ipcMain.handle('bookmarks:add', async (_e, name, chosenRate) => {
  const loadId = state.loadId, file = session.demo, steamid = state.spectating;
  if (!netcon.connected || !file || !steamid || restoringBookmark || playback.pending)
    return { ok: false, error: 'Wait for CS2 to show a player in the loaded demo.' };
  const pos = currentRecording(await netcon.readDemoPosition());
  const player = state.header?.players.find(p => p.steamid === steamid);
  if (!pos || !player || loadId !== state.loadId || path.basename(file).toLowerCase() !== path.win32.basename(pos.file).toLowerCase() ||
      state.spectating !== steamid || state.cameraMap !== state.header.meta.map || Date.now() - state.gsiSeen > 3000)
    return { ok: false, error: 'The current demo and player must match CS2.' };
  const rate = chosenRate ?? playback.lastSpeed ?? null;
  if (rate !== null && (!Number.isFinite(rate) || rate <= 0 || rate > 10)) return { ok: false, error: 'Invalid playback speed.' };
  const mark = { id: require('node:crypto').randomUUID(), name: String(name || '').trim().slice(0, 100),
    file, recording: pos.file, total: pos.total, map: state.cameraMap, steamid, player: player.name,
    tick: pos.tick, tickrate: clock.tr, rate };
  return { ...writeBookmarks([mark, ...bookmarks()]), mark };
});
ipcMain.handle('bookmarks:open', async (_e, id) => {
  const mark = bookmarks().find(b => b.id === id);
  if (!mark || !fs.existsSync(mark.file)) return { ok: false, error: 'The bookmarked demo file is unavailable.' };
  if (restoringBookmark) return { ok: false, error: 'A bookmark is already opening.' };
  restoringBookmark = true;
  pushSync();
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    const current = currentRecording(await netcon.readDemoPosition());
    if (!current && !(netcon.connected && state.gameMenu && Date.now() - state.gsiSeen < 3000))
      throw Error('Open CS2 at its main menu or start demo playback to restore a bookmark.');
    const matches = pos => pos && pos.file.toLowerCase() === mark.recording.toLowerCase() && pos.total === mark.total;
    if (!matches(current)) {
      const start = Math.max(0, mark.tick - 2 * mark.tickrate);
      if (!netcon.playDemo(mark.recording, start)) throw Error('Could not open the recording in CS2.');
      const end = Date.now() + 20000;
      // demo_goto can already report the new filename at tick zero while CS2
      // is still loading its entity classes. A free camera has no player ID.
      // Wait for playback to advance from the engine's requested start position.
      let firstTick = null, ready = false;
      while (!ready && Date.now() < end) {
        await delay(250);
        const pos = currentRecording(await netcon.readDemoPosition());
        if (!matches(pos) || pos.tick < start || pos.tick === 0) continue;
        if (firstTick == null) firstTick = pos.tick;
        else ready = pos.tick > firstTick;
      }
      if (!ready) throw Error('CS2 did not start playing the bookmarked recording.');
    }
    netcon.pause();
    if (session.demo !== mark.file || !state.header) {
      const loaded = await loadDemo(mark.file);
      if (!loaded.ok) throw Error(loaded.error);
    }
    const seek = await jumpTo(mark.tick, { preRoll: false, pauseAtTarget: true });
    if (!seek.ok || seek.tick !== mark.tick) throw Error('CS2 did not confirm the bookmarked tick.');
    const requestedAt = Date.now(), end = requestedAt + 5000;
    const confirmedCamera = () => state.spectating === mark.steamid && state.cameraMap === mark.map &&
      state.gsiSeen >= requestedAt && Date.now() - state.gsiSeen < 3000;
    if (!netcon.spectate(mark.player)) throw Error('Could not select the bookmarked player.');
    while (!confirmedCamera() && Date.now() < end) await delay(60);
    if (!confirmedCamera()) throw Error('CS2 did not confirm the bookmarked player.');
    if (mark.rate != null) { netcon.timescale(mark.rate); playback.lastSpeed = mark.rate; }
    if (!state.analysis || state.analysis.player.steamid !== mark.steamid || state.selected !== mark.steamid || state.loading) {
      const selected = await selectPlayer(mark.steamid, true);
      if (!selected.ok || selected.stale) throw Error('Player selection changed.');
    }
    const final = currentRecording(await netcon.readDemoPosition());
    if (!matches(final) || final.tick !== mark.tick || !confirmedCamera() || session.demo !== mark.file)
      throw Error('Playback changed while the bookmark was opening.');
    clock.offsetTicks = 0;
    return { ok: true, tick: mark.tick };
  } catch (e) { return { ok: false, error: e.message }; }
  finally { restoringBookmark = false; pushSync(); }
});
ipcMain.handle('demo:goto', (_e, tick, preRoll = true, pauseAtTarget = false) => jumpTo(Number(tick), { preRoll, pauseAtTarget }));
ipcMain.handle('demo:cmd', (_e, cmd) => {
  if (!netcon) return false;
  switch (cmd && cmd.type) {
    case 'pause': return netcon.pause();
    case 'resume': return netcon.resume();
    case 'toggle': return netcon.togglePause();
    case 'timescale': { const speed = Number(cmd.value) || 1; if (!netcon.timescale(speed)) return false; playback.lastSpeed = speed; return true; }
    case 'spectate': return netcon.spectate(cmd.name);
    default: return false;
  }
});
ipcMain.handle('sync:nudge', (_e, sec) => { clock.nudge(Number(sec) || 0); pushSync(); return clock.offsetTicks; });
ipcMain.handle('sync:manual', (_e, tick, rate = 1) => { clock.set(Number(tick), Date.now(), rate); pushSync(); });
ipcMain.handle('gsi:install', () => { state.gsiCfg = installCfg({ port: settings.gsiPort, token: settings.gsiToken }); return state.gsiCfg; });
ipcMain.handle('recent:list', async () => { try { return (await ask({ type: 'recent', limit: 8 })).recent; } catch { return []; } });
ipcMain.handle('cache:clear', async () => { await ask({ type: 'clearCache' }); try { fs.unlinkSync(batchResultFile()); } catch { /* none */ } return true; });
ipcMain.handle('session:get', () => ({ batchFiles: session.batchFiles || [], batch: readBatchResult() }));
ipcMain.handle('session:batchFiles', (_e, files) => { saveSession({ batchFiles: Array.isArray(files) ? files : [] }); return true; });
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
  loadSession();
  createDashboard();
  createOverlay();
  registerShortcuts();
  // GSI config: installed (or updated) automatically, every start
  if (settings.autoInstallGsi) {
    state.gsiCfg = ensureCfg({ port: settings.gsiPort, token: settings.gsiToken });
    const msg = state.gsiCfg.ok
      ? (state.gsiCfg.changed ? 'Installed the GSI config into CS2. If CS2 is already running, restart it once.' : null)
      : state.gsiCfg.error + ' Open ⚙ to install it by hand.';
    if (msg) dashboard.webContents.once('did-finish-load', () => broadcast('status', { busy: false, text: state.gsiCfg.ok ? msg : undefined, error: state.gsiCfg.ok ? undefined : msg }));
  }
  fgWatch = new ForegroundWatcher().start();
  fgWatch.on('change', applyOverlayVisibility);
  gsi = new GsiServer({ port: settings.gsiPort, token: settings.gsiToken }).start();
  gsi.on('state', onGsi);
  gsi.on('error', (e) => broadcast('status', { error: `GSI listener: ${e.message}` }));
  netcon = new Netcon({ port: settings.netconPort });
  playback = new PlaybackMonitor(netcon, clock, pushSync);
  netcon.on('status', (on) => { state.netcon = on; playback.reset(); pushSync(); });
  netcon.connect();
  syncTimer = setInterval(() => {
    if (netcon.connected && state.header) playback.poll(state.header.meta.file);
    else pushSync();
  }, 250);
  const arg = process.argv.find((a) => a.toLowerCase().endsWith('.dem'));
  if (arg) dashboard.webContents.once('did-finish-load', () => loadDemo(path.resolve(arg)));
  else dashboard.webContents.once('did-finish-load', () => restoreSession());
});
// write any pending saved analysis before the worker goes away
let flushed = false;
app.on('before-quit', (e) => {
  if (flushed) return;
  e.preventDefault();
  Promise.race([ask({ type: 'flush' }), new Promise((r) => setTimeout(r, 3000))]).catch(() => {}).finally(() => { flushed = true; app.quit(); });
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); clearInterval(syncTimer); gsi && gsi.stop(); netcon && netcon.stop(); fgWatch && fgWatch.stop(); worker.terminate(); });
app.on('window-all-closed', () => app.quit());
