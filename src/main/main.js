'use strict';
const Messages = require('../i18n/messages');
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, screen, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const Worker = require('./reader-process');
const taskbar = require('./windows-taskbar');
const { GsiServer } = require('./gsi-server');
const { PlaybackRateLabel } = require('./playback-rate-label');
const { PlaybackMonitor, readPosition, currentRecording, recordingIdentity, matchesRecording } = require('./playback-monitor');
const { Netcon } = require('./netcon');
const { ReplaySession } = require('./replay-session');
const { installCfg, ensureCfg, findCs2CfgDir, defaultGsiToken } = require('./gsi-config');
const { ForegroundWatcher, overlayShouldShow, shortcutContext, isCs2 } = require('./foreground');
const { estimateTickFromGsi, DemoClock, duelAt } = require('../core/sync');

const isWindows = process.platform === 'win32';
app.setName('DuelLens');
const windowIcon = isWindows ? taskbar.icon : path.join(__dirname, '../brand/DuelLens.png');
if (isWindows) app.setAppUserModelId(taskbar.appId);
// Renaming the executable must not strand existing settings and demo caches.
if (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', path.join(app.getPath('appData'), 'duellens'));

// ---------------------------------------------------------------- settings
const DEFAULT_SETTINGS = {
  gsiPort: 3555, gsiToken: defaultGsiToken(), netconPort: 2121,
  layout: 5, followSpectated: true, autoInstallGsi: true, autoHideOverlay: true, preRollSec: 4, overlayOpacity: 0.95, overlayScale: 1,
  softwareRendering: false, resumeLast: false, language:'en', theme:'midnight', fontScale:1, expert:false, animate:true, autoUpdate:true,
  widgets: {
    duel: { x: 24, y: 120, visible: false },
    speed: { x: null, y: null, visible: true }, // null = centred near the bottom (movement HUD, includes the timeline)
    keys: { x: null, y: null, visible: true },  // null = bottom-right, level with the HUD
    summary: { x: null, y: 120, visible: false },  // null = right edge
    chip: { x: null, y: null, visible: true },    // null = top-left corner
    playback: { x: null, y: null, visible: true }, // docks above the graph until moved
  },
};
let settings = DEFAULT_SETTINGS;
const { profileStore } = require('./profile-store');
const settingsStore = profileStore(path.join(app.getPath('userData'), 'settings.json'));
function loadSettings() {
  try {
    const saved = settingsStore.load();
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
function saveSettings() { return settingsStore.save(settings, 2); }
function deepMerge(a, b) {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return b === undefined ? a : b;
  const o = { ...a };
  for (const k of Object.keys(b || {})) o[k] = k in a ? deepMerge(a[k], b[k]) : b[k];
  return o;
}

// Electron selects its compositor before the first window is created.
loadSettings();
if (settings.softwareRendering === true) app.disableHardwareAcceleration();

// ---------------------------------------------------------------- session
// Where the user left off, restored on the next start: the open demo and its player
// (their analyses come back from analysis-cache, so nothing is re-analyzed), and the
// Many demos list with its last results. UI state (tab, sorts, scroll) lives in the
// renderer (dashboard/session.js).
const zlib = require('zlib');
let session = {};
const sessionStore = profileStore(path.join(app.getPath('userData'), 'session.json'));
const batchResultFile = () => path.join(app.getPath('userData'), 'batch-session-v2.json.gz');
function loadSession() { session = sessionStore.load(); }
function saveSession(patch) {
  const next = { ...session, ...patch };
  if (!sessionStore.save(next)) return false;
  session = next;
  return true;
}
function saveBatchResult(result) {
  try { const tmp = batchResultFile() + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(result))); fs.renameSync(tmp, batchResultFile()); } catch { /* ignore */ }
}
function readBatchResult() {
  try {
    const result = JSON.parse(zlib.gunzipSync(fs.readFileSync(batchResultFile())).toString('utf8'));
    return result.demos.every(d => !d.ok || (d.weaponData && weaponVersions.compatible(d.weaponData))) ? result : null;
  } catch { return null; }
}
async function restoreSession() {
  if (session.demo && !currentFile && !importing) await loadDemo(session.demo, { restoring: true });
}
const history = () => Array.isArray(session.recent) ? session.recent : [];
function resumeKey(file, stat) {
  return require('node:crypto').createHash('sha256').update(JSON.stringify([file, stat.size, stat.mtimeMs])).digest('hex');
}
function relinkHistory(matches) {
  const byPath = new Map(matches.map(m => [m.oldFile, m]));
  const updated = file => byPath.get(file)?.file ?? file;
  const recent = history().map(item => {
    const m = byPath.get(item.file);
    if (!m) return item;
    m.oldResume = item.key;
    m.newResume = resumeKey(m.file, m);
    return { ...item, file: m.file, key: m.newResume };
  });
  const cfg = findCs2CfgDir();
  const exe = cfg && path.resolve(cfg, '../../bin/win64/cs2.exe');
  const marks = bookmarks().map(mark => {
    const file = updated(mark.file);
    if (file === mark.file) return mark;
    const recording = exe ? require('./replay-session').demoName(file, exe) : file.replaceAll('\\', '/');
    return { ...mark, file, recording: recording || '' };
  });
  return saveSession({
    demo: updated(session.demo),
    recent: recent.filter((item, i) => recent.findIndex(x => x.file === item.file) === i),
    bookmarks: marks,
    batchFiles: (session.batchFiles || []).map(x => ({ ...x, file: updated(x.file) })),
  });
}
let importing = false, batchCount = 0, installAtExit;

// ------------------------------------------------------------------ state
let dashboard = null, overlay = null;
let overlayEdit = false, restoringBookmark = false, watchingDuel = false;
const state = { header: null, analysis: null, selected: null, spectating: null, gsiSeen: 0, gsiSequence: 0, netcon: false, lastPhase: null,
  overlayWanted: false, gsiCfg: null };
const clock = new DemoClock(64);
const rateLabel = new PlaybackRateLabel();
const radar = new (require('./radar-service').RadarService)();
let gsi = null, netcon = null, fgWatch = null;
let replay = null, replayLaunch = false, currentFile = null, recording = null;
function identityFor(file) {
  const cfg = findCs2CfgDir();
  return recordingIdentity(file, cfg && path.dirname(cfg), history().map(item => item.file));
}
const { ReplayCamera } = require('./replay-camera');
const Coach = require('../core/coach');
const { FocusReplay } = require('./focus-replay');
let focus, focusOwner;
function aimAtPlayer(name) {
  if (!netcon.spectate(name)) return false;
  netcon.send('spec_mode 1');
  return true;
}
const replayCamera = new ReplayCamera(aimAtPlayer, player => {
  const message = Messages.text('CS2 did not confirm the camera for {player}. Choose a duel to try again.', settings.language);
  broadcast('status', { error: message.replace('{player}', () => player.name) });
});

// ----------------------------------------------------------------- worker
// workerData.cacheDir: saved analyses (analysis-cache.js), kept between sessions
const selection = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
const playerDetails = new Map();
const recentTimelines = new Map();
const preparedCurves = new Map();
let cachedInWindow = new WeakMap();
// Defer the ordinary foreground decode while the importer prepares the
// camera player's curve. Both renderers acknowledge the packed result.
let choosingFirstPlayer = false, cameraWait = null;
function releaseCameraWait() {
  cameraWait?.resolve();
  cameraWait = null;
}
// Each load owns its own slot. Zero means normal roster order. The worker
// can see the newest choice even while a synchronous native read is running.
function updateImportCamera(id) {
  releaseCameraWait();
  if (!state.importCamera) return;
  const index = id ? state.header.players.findIndex(p => p.steamid === id) : -1;
  Atomics.store(state.importCamera, 0, index + 1);
  worker?.sync(state.loadId, index + 1);
  if (index < 0 || preparedCurves.has(id) ||
      (state.header.movementRoster && !state.header.movementRoster.includes(id))) return;
  const wait = { id };
  wait.ready = new Promise(resolve => { wait.resolve = resolve; });
  cameraWait = wait;
}
function sendPreparedPlayer(win, steamid) {
  if (!win || win.isDestroyed()) return;
  const details = playerDetails.get(steamid);
  const analysis = win === overlay ? { ...details, timeline: preparedCurves.get(steamid) } : details;
  win.webContents.send('player:prepare', { loadId: state.loadId, analysis });
}
ipcMain.on('player:cached', (event, loadId, steamid) => {
  if (state.loadId !== loadId || !preparedCurves.has(steamid)) return;
  if (!cachedInWindow.has(event.sender)) cachedInWindow.set(event.sender, new Set());
  cachedInWindow.get(event.sender).add(steamid);
  if (cameraWait?.id === steamid &&
      [dashboard, overlay].every(win => cachedInWindow.get(win?.webContents)?.has(steamid))) releaseCameraWait();
});
function rememberDetails(details) {
  for (const analysis of details) playerDetails.set(analysis.player.steamid, analysis);
}
const weaponVersions = require('../core/weapon-versions');
const builtIn = require('../renderer/shared/spread-data');
let worker;
const weaponReady = require('./weapon-sync').start(path.join(app.getPath('userData'), 'weapon-data-v1'))
  .catch(() => null).then(result => {
    const catalog = result ?? { current: builtIn, versions: { [builtIn.version]: builtIn }, source:'bundled', changes:[] };
    weaponVersions.install(weaponVersions.profiles(catalog.current, catalog.versions));
    app.whenReady().then(ensureReader);
    return catalog;
  });
ipcMain.handle('weapons:catalog', async () => {
  const { current, versions, previous, source, changes, saved } = await weaponReady;
  const demo = state.header?.meta?.weaponData;
  return { current, previous, source, changes, saved, demo,
    historical: demo?.exact && demo.version !== current.version ? versions[demo.version] : null };
});
let reqId = 0;
const pending = new Map();
let preview = null;
ipcMain.on('demo:priority', (event, loadId, id) => {
  if (event.sender === dashboard?.webContents && importing && preview?.loadId === loadId &&
      preview.players?.some(p => p.steamid === id)) preview.choice = id;
});

function ensureReader() {
  if (worker) return worker;
  const reader = worker = new Worker(path.join(__dirname, 'analysis-worker.js'), {
    workerData: { selection, preview:true, prepareTimelines:true, cacheDir:path.join(app.getPath('userData'), 'analysis-cache') },
  });
  const interrupted = () => {
    if (worker !== reader) return;
    worker = null;
    reader.terminate();
    const problem = Messages.text('Demo reader stopped. Reopen the demo to resume.', settings.language);
    // Only an unanswered open is safe to replay. Preserve its ID so a
    // priority choice made on the preview still belongs to this import.
    let retry;
    for (const [id, request] of pending) {
      if (!flushing && importing && request.open && !retry) {
        retry = request.open;
        request.open = null;
      } else {
        pending.delete(id);
        request.reject(Error(problem));
      }
    }
    state.importCamera = null;
    releaseCameraWait();
    if (retry) {
      try {
        ensureReader().postMessage(retry);
        return;
      } catch (error) {
        pending.get(retry.id)?.reject(error);
        pending.delete(retry.id);
      }
    }
    if (!flushing) {
      state.preparation = { error:problem };
      dashboard?.webContents.send('timeline:progress', state.preparation);
      broadcast('status', {busy:false, opening:false, error:problem});
    }
  };
  reader.on('message', m => { if (worker === reader) onWorkerMessage(m); });
  reader.once('error', interrupted);
  reader.once('exit', interrupted);
  return reader;
}
function onWorkerMessage(m) {
  if (m.preview) {
    if (pending.has(m.loadId) && importing) {
      // A replacement process may publish the roster a second time.
      if (preview?.loadId === m.loadId && preview.choice &&
          (m.preview.saved || m.preview.players?.some(p => p.steamid === preview.choice))) return;
      preview = {...m.preview, loadId:m.loadId};
      dashboard?.webContents.send('demo:preview', preview);
    }
    return;
  }
  if (m.preparedCurve) {
    if (m.loadId === state.loadId) {
      const id = m.details.player.steamid;
      playerDetails.set(id, m.details);
      recentTimelines.delete(id);
      preparedCurves.set(id, m.preparedCurve);
      for (const win of [dashboard, overlay]) sendPreparedPlayer(win, id);
    }
    return;
  }
  if (m.preparation) {
    if (m.preparation.loadId === state.loadId) {
      state.preparation = m.preparation;
      const { ready, total, failed, error } = m.preparation;
      if (m.preparation.roster) state.header.movementRoster = m.preparation.roster;
      if (error || ready + failed >= total) {
        state.importCamera = null;
        releaseCameraWait();
      } else if (cameraWait && !state.header.movementRoster?.includes(cameraWait.id)) {
        releaseCameraWait();
      }
      dashboard?.webContents.send('timeline:progress', m.preparation);
    }
    return;
  }
  if (m.progress?.batch) {
    dashboard?.webContents.send('batch:progress', m.progress.batch);
    return;
  }
  if (m.progress) { broadcast('status', { busy: true, text: m.progress.text }); return; }
  const p = pending.get(m.id); if (p) { pending.delete(m.id); m.ok ? p.resolve(m) : p.reject(new Error(m.error)); }
}
const ask = async (msg) => {
  await weaponReady;
  if (!worker && msg.type === 'flush') return;
  const reader = ensureReader();
  const id = ++reqId;
  try {
    return await new Promise((resolve,reject) => {
      const message = {...msg, id};
      pending.set(id, {resolve, reject, open: msg.type === 'load' ? message : null});
      reader.postMessage(message);
    });
  } finally { pending.delete(id); }
};

function broadcast(channel, payload) {
  for (const w of [dashboard, overlay]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

async function loadDemo(file, { restoring = false } = {}) {
  if (importing) return { ok: false, error: "A demo is already opening." };
  importing = true;
  const absolute = path.resolve(file);
  broadcast('status', { busy: true, opening: true,
    text: Messages.text('Opening {file}…', settings.language).replace('{file}', () => path.basename(file)) });
  try {
    const stat = await fs.promises.stat(absolute);
    if (!stat.isFile() || !/\.dem$/i.test(absolute)) throw Error("Select a CS2 .dem file.");
    const key = resumeKey(absolute, stat);
    const previous = history().find(item => item.file === absolute);
    const player = previous ? (previous.key === key ? previous.player : null) : session.demo === absolute && session.player;
    const importCamera = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const r = await ask({ type: 'load', file, waitForCamera: true, importCamera });
    if (session.demo !== path.resolve(file) && playback) playback.lastSpeed = null;
    state.importCamera = importCamera;
    state.loadId = r.loadId;
    state.board = r.board;
    state.preparation = null;
    choosingFirstPlayer = true;
    releaseCameraWait();
    r.header.resumeKey = key;
    // The session key is path-based. Index membership uses file identity and, later, content.
    r.header.library = { file: absolute, identity: await require('./pool-cache').stamp(absolute), restoring };
    currentFile = absolute;
    recording = identityFor(absolute);
    const item = { file: absolute, key, map: r.header.meta.map, rounds: r.header.rounds.length, openedAt: Date.now(),
      coverage: r.header.meta.coverage,
      player: player || null, name: player ? r.header.players.find(p => p.steamid === player)?.name : null };
    saveSession({ demo: absolute, player: item.player, recent: [item, ...history().filter(x => x.file !== absolute)].slice(0, 60) });
    r.header.savedPlayers = r.savedPlayers;
    onLoaded(r.header, r.fromDisk, r.details);
    const choice = preview?.loadId === r.loadId && r.header.players.some(p => p.steamid === preview.choice)
      ? preview.choice : null;
    await startCameraPreparation(r.loadId, recording, choice || player, choice);
    if (!restoringBookmark && !state.selected && player && r.header.players.some(p => p.steamid === player))
      await selectPlayer(player);
    return { ok: true, header: r.header };
  } catch (e) {
    const error = e.code === 'ENOENT' ? "File not found. Use “Open demo” to locate it." :
      e.code === 'EACCES' ? "Access denied. Copy the demo to Documents and try again." :
      "Could not read the file. Check that the demo is complete and compatible with CS2.";
    broadcast('status', { busy: false, opening: false, error, detail: e.message });
    return { ok: false, error, detail: e.message };
  } finally { preview = null; importing = false; }
}

function onLoaded(header, fromDisk, details) {
  focus?.cancel();
  replayCamera.cancel();
  state.playerLocked = false;
  Atomics.add(selection, 0, 1);
  cancelPlayerSwitch();
  playerDetails.clear();
  recentTimelines.clear();
  preparedCurves.clear();
  cachedInWindow = new WeakMap();
  rememberDetails(details);
  state.header = header; state.analysis = null; state.selected = null; state.loading = null;
  playback?.reset();
  clock.offsetTicks = 0;
  clock.tr = header.meta.tickrate || 64;
  broadcast('demo:loaded', header);
  broadcast('status', { busy: false, text: `${header.meta.map} · ${header.rounds.length} rounds · ${header.players.length} players${fromDisk ? ' · saved analysis' : ''}` });
}

function cameraPlayer() {
  const sid = state.spectating;
  // The lock controls the player. The dashboard checkbox only controls time.
  return !state.playerLocked && sid && state.header && Date.now() - state.gsiSeen <= 3000 &&
    state.cameraMap === state.header.meta.map && state.header.players.some(p => p.steamid === sid) ? sid : null;
}

async function startCameraPreparation(loadId, file, preferred, choice) {
  // Read the latest GSI update after parsing. Two recordings can share both
  // a map and players, so confirm the filename when the console is available.
  let id = cameraPlayer();
  if (id && netcon.connected) {
    try { id = readPosition(await netcon.readDemoPosition(), file) ? cameraPlayer() : null; }
    catch { id = null; } // A closing console connection must not block import.
  }
  if (state.loadId !== loadId) return;
  choosingFirstPlayer = false;
  if (!restoringBookmark && (id || choice)) selectPlayer(id || choice, !!id);
  if (!state.selected && preferred && state.header.players.some(p => p.steamid === preferred))
    updateImportCamera(preferred);
  worker?.postMessage({ type: 'firstPlayer', loadId, steamid: state.selected || id || preferred });
  if (!id) followCamera();
}

function followCamera() {
  const sid = cameraPlayer();
  if (focus?.active || replayLaunch || replayCamera.pending || restoringBookmark || watchingDuel || choosingFirstPlayer || !sid || sid === state.selected) return;
  if (netcon?.connected && !playback?.previous) return;
  selectPlayer(sid, true);
}

// Each renderer receives a different payload. Publish the selection only once
// both have unpacked it, so a large movement curve cannot trail the duel card.
let switching = null;
function cancelPlayerSwitch() {
  switching?.finish(false);
  switching = null;
}
function stagePlayerIn(win) {
  if (!switching || !win || win.isDestroyed()) return;
  switching.waiting.add(win.webContents);
  win.webContents.send('player:stage', { generation: switching.generation,
    analysis: win === overlay ? switching.analysis : switching.details });
}
function restoreWindowPlayers(win) {
  const contents = win.webContents;
  contents.on('did-start-loading', () => cachedInWindow.delete(contents));
  contents.on('did-finish-load', () => {
    for (const id of preparedCurves.keys()) sendPreparedPlayer(win, id);
    stagePlayerIn(win);
  });
}
ipcMain.on('player:ready', (event, generation) => {
  if (switching?.generation !== generation || !switching.waiting.delete(event.sender) || switching.waiting.size) return;
  state.analysis = switching.analysis;
  state.loading = null;
  broadcast('player:commit', { generation, sync: syncPayload() });
  switching.finish(true);
  switching = null;
});

async function selectPlayer(steamid, fromCamera = false) {
  if (!state.header) return { ok: false, error: 'No demo loaded' };
  const generation = Atomics.add(selection, 0, 1) + 1;
  cancelPlayerSwitch();
  const stale = () => Atomics.load(selection, 0) !== generation;
  updateImportCamera(steamid);
  state.selected = steamid;
  const player = state.header.players.find(p => p.steamid === steamid) || { steamid };
  if (!preparedCurves.has(steamid) || state.loading) {
    state.loading = preparedCurves.has(steamid) ? null : player;
    broadcast('player:loading', state.loading);
  }
  try {
    if (cameraWait?.id === steamid) {
      await cameraWait.ready;
      if (stale()) return { ok: true, stale: true };
    }
    const prepared = preparedCurves.has(steamid);
    let details = playerDetails.get(steamid);
    if (!details) {
      broadcast('status', { busy: true, text: `Analyzing duels for ${player.name || steamid}…` });
      const r = await ask({ type: 'playerDetails', steamid, generation });
      if (stale()) return { ok: true, stale: true };
      details = r.details;
      playerDetails.set(steamid, details);
    }
    let timeline = preparedCurves.get(steamid) || recentTimelines.get(steamid);
    if (!timeline) {
      broadcast('status', { busy: true, text: `Loading movement for ${details.player.name}…` });
      const r = await ask({ type: 'timeline', steamid, generation });
      if (stale()) return { ok: true, stale: true };
      timeline = r.timeline;
    }
    if (!prepared) {
      recentTimelines.delete(steamid);
      recentTimelines.set(steamid, timeline);
      if (recentTimelines.size > 3) recentTimelines.delete(recentTimelines.keys().next().value);
    }
    const analysis = { ...details, timeline };
    if (prepared && [dashboard, overlay].every(win => cachedInWindow.get(win?.webContents)?.has(steamid))) {
      state.analysis = analysis;
      state.loading = null;
      broadcast('player:commit', { generation, steamid, sync: syncPayload() });
    } else {
      const committed = await new Promise(finish => {
        switching = { generation, details, prepared, analysis, waiting: new Set(), finish };
        stagePlayerIn(dashboard);
        stagePlayerIn(overlay);
      });
      if (!committed || stale()) return { ok: true, stale: true };
    }
    saveSession({ player: steamid, recent: history().map(item => item.file === currentFile ?
      { ...item, player: steamid, name: details.player.name } : item) });
    broadcast('status', { busy: false, text: `${details.duels.length} duels for ${details.player.name}` });
    return { ok: true };
  } catch (e) {
    if (!stale()) {
      state.loading = null;
      broadcast('player:loading', null);
      broadcast('status', { busy: false, error: e.message });
    }
    return { ok: false, error: e.message };
  }
}

// ------------------------------------------------------------------- sync
function syncPayload() {
  const gsiAge = state.gsiSeen ? Date.now() - state.gsiSeen : null;
  return {
    trueView:!!replay?.session?.trueView,
    focus:focus?.active ? {phase:focus.active.phase,...focus.active.clip} : null,
    generation: playback?.generation, awaitingSeek: restoringBookmark || !!playback?.pending, anchorTick: restoringBookmark ? null : clock.anchorTick, anchorTime: clock.anchorTime, rate: clock.rate, offsetTicks: clock.offsetTicks, maxTick: clock.maxTick(),
    displayRate: rateLabel.read(clock.rate, clock.anchorTime),
    playerLocked: !!state.playerLocked, aiming: !!replayCamera.pending,
    noCameraTarget: !!(!state.playerLocked && !replayCamera.pending && state.header && state.cameraMap === state.header.meta.map &&
      gsiAge != null && gsiAge < 3000 && !state.header.players.some(p => p.steamid === state.spectating)),
    gsiAge, netcon: state.netcon, spectating: state.spectating, phase: state.lastPhase,
  };
}
let syncTimer = null, playback = null;
function pushSync() {
  if (replayCamera.pending && !replayLaunch) {
    if (restoringBookmark || watchingDuel || playback?.pending) replayCamera.cancel();
    else replayCamera.update({ selected: state.selected,
      position: netcon?.connected ? playback?.previous : null,
      camera: state.cameraMap === state.header?.meta.map ? state.spectating : null, seen: state.gsiSeen });
  }
  followCamera();
  if (!switching?.prepared) broadcast('sync', syncPayload());
}

function onGsi(data, at) {
  state.gsiSequence++;
  state.gsiSeen = at;
  state.gameMenu = !data.map && data.player?.activity === 'menu';
  state.spectating = data.player?.steamid ? String(data.player.steamid) : null;
  state.cameraMap = data.map?.name;
  if (!state.header) return;
  state.lastPhase = data.phase_countdowns ? data.phase_countdowns.phase : null;
  // Console readbacks own the playhead during a seek. Let pushSync select
  // the camera player through the same checks as a normal playback update.
  if (!state.netcon && state.cameraMap === state.header.meta.map) {
    const est = estimateTickFromGsi(state.header.rounds, data, clock.tr, clock.tick(at));
    clock.update(est ? est.tick : null, at);
  }
  pushSync();
}

function jumpTo(tick, { preRoll = true, pauseAtTarget = false } = {}) {
  focus?.cancel();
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
  if (target) goToDuel(target);
}

function goToDuel(duel) {
  if (state.playerLocked) return watchDuel(state.analysis.player.steamid, duel.id, duel.firstContactTick);
  return jumpTo(duel.firstContactTick);
}

// ----------------------------------------------------------------- windows
function setDashboardMenu() {
  if (!isWindows || !dashboard) return;
  const { Menu } = require('electron');
  const label = english => Messages.text(english, settings.language);
  const item = (role, english) => ({ role, label:label(english) });
  const line = {type:'separator'};
  dashboard.setMenu(Menu.buildFromTemplate([
    {label:label('File'),submenu:[item('quit','Quit')]},
    {label:label('Edit'),submenu:[
      item('undo','Undo'),item('redo','Redo'),line,
      item('cut','Cut'),item('copy','Copy'),item('paste','Paste'),
      item('delete','Delete'),item('selectAll','Select all')]},
    {label:label('View'),submenu:[
      item('reload','Reload'),item('forceReload','Force reload'),
      item('toggleDevTools','Developer tools'),line,
      item('resetZoom','Actual size'),item('zoomIn','Zoom in'),
      item('zoomOut','Zoom out'),line,item('togglefullscreen','Full screen')]},
    {label:label('Window'),submenu:[item('minimize','Minimize'),item('close','Close')]},
  ]));
}
function createDashboard() {
  dashboard = new BrowserWindow({
    width: 1500, height: 940, minWidth: 960, minHeight: 600, backgroundColor: '#0b0e14', title: 'DuelLens', autoHideMenuBar: true,
    icon: windowIcon, show: !isWindows,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  if (isWindows) {
    // Supply the pinning metadata before the first taskbar button appears.
    dashboard.setAppDetails(taskbar.details({
      packaged: app.isPackaged,
      executable: process.execPath,
      appPath: app.getAppPath(),
      portableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    }));
    dashboard.show();
  }
  setDashboardMenu();
  // Release immediately, before the foreground notification arrives.
  dashboard.on('focus', () => setShortcutScope(''));
  restoreWindowPlayers(dashboard);
  dashboard.loadFile(path.join(__dirname, '../renderer/dashboard/index.html'));
  dashboard.on('app-command', (event, cmd) => {
    if (!['browser-backward', 'browser-forward'].includes(cmd)) return;
    event.preventDefault();
    dashboard.webContents.send('review:history', cmd === 'browser-backward' ? -1 : 1);
  });
  dashboard.on('closed', () => { dashboard = null; app.quit(); });
}

function createOverlay() {
  const { bounds } = screen.getPrimaryDisplay();
  overlay = new BrowserWindow({
    icon: windowIcon, title: 'DuelLens overlay',
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    transparent: true, frame: false, resizable: false, movable: false, hasShadow: false,
    skipTaskbar: true, focusable: false, alwaysOnTop: true, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.on('focus', updateShortcuts);
  overlay.on('blur', updateShortcuts);
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  restoreWindowPlayers(overlay);
  overlay.loadFile(path.join(__dirname, '../renderer/overlay/index.html'));
  overlay.on('closed', () => { overlay = null; });
}

function setOverlayEdit(on) {
  overlayEdit = on;
  if (!overlay) return;
  // Dragging a widget only needs pointer input. Keep the keyboard in CS2
  // throughout in-game edits instead of asking Windows to restore focus later.
  const focusEditor = on && !isCs2(fgWatch?.current);
  overlay.setIgnoreMouseEvents(!on, { forward: true });
  if (overlay.isFocusable() !== focusEditor) overlay.setFocusable(focusEditor);
  if (on) {
    state.overlayWanted = true;
    if (!overlay.isVisible()) overlay.showInactive();
    if (focusEditor) overlay.focus();
    broadcast('overlay:visible', true);
  }
  overlay.webContents.send('overlay:edit', on);
  updateShortcuts();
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
  if (!want && overlayEdit) setOverlayEdit(false);
  applyOverlayVisibility();
  if (want && !overlay.isVisible()) broadcast('status', { busy: false, text: 'Overlay on: it appears when CS2 is the active window' });
  broadcast('overlay:visible', want);
  return want;
}

// An inactive global shortcut still swallows the keystroke. Release the
// accelerators themselves whenever the game loses the foreground.
let shortcutScope = '';
function updateShortcuts() {
  const scope = shortcutContext(fgWatch?.current, overlayEdit && overlay?.isFocused());
  setShortcutScope(scope === 'game' && overlayEdit ? 'editor' : scope);
}
function setShortcutScope(scope) {
  if (scope === shortcutScope) return;
  globalShortcut.unregisterAll();
  shortcutScope = scope;
  if (!scope) return;
  const commands = {
    // Let Electron finish dispatching before changing shortcut registrations.
    O: () => setImmediate(() => toggleOverlay()),
    E: () => setImmediate(() => setOverlayEdit(!overlayEdit)),
    H: () => broadcast('overlay:cycle', null),
  };
  if (scope === 'game') Object.assign(commands, {
    Right: () => stepDuel(1),
    Left: () => stepDuel(-1),
    Up: () => { clock.nudge(0.25); pushSync(); },
    Down: () => { clock.nudge(-0.25); pushSync(); },
    R: () => {
      if (!state.analysis) return;
      const { active } = duelAt(state.analysis.duels, clock.tick(Date.now()) ?? -1);
      if (active) goToDuel(active);
    },
  });
  for (const [key, fn] of Object.entries(commands)) {
    try { globalShortcut.register('CommandOrControl+Shift+' + key, fn); } catch { /* Already in use. */ }
  }
}

// --------------------------------------------------------------------- IPC
ipcMain.handle('player:lock', (_e, id, locked) => {
  if (state.analysis?.player.steamid !== id || !id || state.selected !== id || typeof locked !== 'boolean') return false;
  state.playerLocked = locked;
  if (!locked) replayCamera.cancel();
  pushSync();
  return true;
});
ipcMain.handle('player:select', (_e, steamid) => {
  focus?.cancel();
  const player = state.header?.players.find(p => p.steamid === String(steamid));
  if (!player) return { ok:false, error:'Unknown player' };
  if (replayCamera.pending || (netcon?.connected && playback?.previous && !playback.pending))
    replayCamera.request(player, !!playback?.previous && !replayLaunch);
  return selectPlayer(player.steamid);
});
ipcMain.handle('players:all', async () => {
  const header = state.header;
  try {
    const r = await ask({ type: 'analyzeAll' });
    if (state.header === header) {
      rememberDetails(r.details);
      broadcast('status', { busy: false, text: `Analyzed ${r.rows.length} players` });
    }
    return { ok: true, rows: r.rows };
  }
  catch (e) { broadcast('status', { busy: false, error: e.message }); return { ok: false, error: e.message }; }
});
ipcMain.handle('batch:pick', async (_event, folders) => {
  // On Windows a combined file/directory picker only accepts directories.
  const r = await dialog.showOpenDialog(dashboard, {
    title: Messages.text(folders ? 'Add folders' : 'Add demos', settings.language),
    filters: folders ? [] : [{ name: 'CS2', extensions: ['dem'] }],
    properties: [folders ? 'openDirectory' : 'openFile', 'multiSelections'],
  });
  if (r.canceled) return [];
  const { groupOf } = require('../core/batch');
  const out = [];
  const visited = new Set();
  async function walk(file) {
    const key = process.platform === 'win32' ? file.toLowerCase() : file;
    if (visited.has(key)) return;
    visited.add(key);
    const stat = await fs.promises.stat(file);
    if (stat.isDirectory()) {
      for (const entry of await fs.promises.readdir(file, { withFileTypes: true })) {
        if (entry.isDirectory() || (entry.isFile() && /\.dem$/i.test(entry.name)))
          await walk(path.join(file, entry.name));
      }
    } else if (stat.isFile() && /\.dem$/i.test(file)) {
      out.push({ file, group: groupOf(file) });
    }
  }
  for (const file of r.filePaths) await walk(file);
  return out;
});
ipcMain.handle('batch:run', async (_e, files) => {
  batchCount++;
  try { const r = await ask({ type: 'batch', files: files || [] }); saveSession({ batchFiles: files || [] }); saveBatchResult(r.result); broadcast('status', { busy: false, text: `Batch done: ${r.result.demos.length} demos` }); return { ok: true, result: r.result }; }
  catch (e) { broadcast('status', { busy: false, error: e.message }); return { ok: false, error: e.message }; }
  finally { batchCount--; }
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
ipcMain.handle('library:thumbnail', (e, map) => {
  if (e.sender !== dashboard?.webContents || e.senderFrame !== e.sender.mainFrame ||
      typeof map !== 'string' || !/^(?:workshop\/\d{1,20}\/)?[a-z0-9_-]{1,64}$/.test(map)) return null;
  return radar.request({thumbnail:map});
});
// The renderer can only request validated intervals from its current demo.
ipcMain.handle('demo:spreadShots', async (e, key) => {
  if (e.sender !== dashboard?.webContents || !key || state.header?.resumeKey !== key) return null;
  const loadId = state.loadId;
  const result = await ask({ type: 'spreadShots', loadId });
  return result.ok && state.loadId === loadId && state.header?.resumeKey === key ? result.shots : null;
});
ipcMain.handle('radar:overview', (e, key) => {
  if (e.sender !== dashboard?.webContents || !state.header || key !== state.header.resumeKey) return null;
  return radar.request({map:state.header.meta.map});
});
ipcMain.handle('radar:positions', (e, key, player, id) => {
  if (e.sender !== dashboard?.webContents || !state.header || key !== state.header.resumeKey ||
      state.analysis?.player.steamid !== player || state.selected !== player) return null;
  const duel = state.analysis.duels.find(d => d.id === id);
  if (!duel) return null;
  return radar.request({file:currentFile, start:Math.max(0,duel.startTick), end:duel.endTick,
    players:state.header.players.map(({name,steamid})=>({name,steamid}))});
});
ipcMain.handle('state:get', (_event, detailsOnly) => {
  const analysis = detailsOnly && state.analysis ? playerDetails.get(state.analysis.player.steamid) : state.analysis;
  return { header: state.header, preparation: state.preparation, analysis: analysis || null, loading: state.loading, settings, sync: syncPayload(), overlayVisible: state.overlayWanted, overlayEdit, gsiCfg: state.gsiCfg, replay: replay && { phase: replay.phase } };
});
// every overlay box back to its default spot (or just one: key)
ipcMain.handle('overlay:resetLayout', (_e, key) => {
  const keys = key ? [key] : Object.keys(DEFAULT_SETTINGS.widgets);
  const widgets = {};
  for (const k of keys) if (DEFAULT_SETTINGS.widgets[k]) widgets[k] = { x: DEFAULT_SETTINGS.widgets[k].x, y: DEFAULT_SETTINGS.widgets[k].y };
  settings = deepMerge(settings, { widgets }); saveSettings(); broadcast('settings', settings);
  return settings;
});
ipcMain.handle('settings:set', (_e, patch) => {
  const language = settings.language;
  settings = deepMerge(settings, patch);
  if (settings.language !== language) setDashboardMenu();
  saveSettings();
  broadcast('settings', settings);
  applyOverlayVisibility();
  return settings;
});
ipcMain.handle('overlay:toggle', (_e, force) => toggleOverlay(force));
ipcMain.handle('overlay:edit', (_e, on) => { setOverlayEdit(!!on); return overlayEdit; });
ipcMain.handle('replay:start', async event => {
  if (!replay || event.sender !== dashboard?.webContents || event.senderFrame !== dashboard.webContents.mainFrame)
    return { ok: false, error: "Launch is available in DuelLens on Windows." };
  if (importing || replayLaunch || restoringBookmark || watchingDuel || playback.pending)
    return { ok: false, error: "Wait for the current operation to finish." };
  replayLaunch = true;
  try {
    const file = currentFile;
    const header = state.header;
    const result = await replay.start(file, settings.trueView===true);
    if (!result.ok) return result;
    if (file !== currentFile || state.header !== header) return { ok: false, error: "The demo changed." };
    let alreadyPlaying = false;
    if (result.existing && file) {
      const current = currentRecording(await netcon.readDemoPosition());
      if (!current && !(state.gameMenu && Date.now() - state.gsiSeen < 3000))
        return { ok: false, error: "Wait for CS2 to show the menu or the demo." };
      if (file !== currentFile || !replay.session || !netcon.connected)
        return { ok: false, error: "The demo or session changed." };
      if (!matchesRecording(current, recording)) {
        playback.reset();
        if (!netcon.playDemo(result.demo, 0)) return { ok: false, error: "Could not open the demo." };
      } else alreadyPlaying = true;
    }
    if (file) replayCamera.request(header?.players.find(p => p.steamid === state.selected), alreadyPlaying);
    toggleOverlay(true);
    return { ok: true, saved: result.saved };
  } finally { replayLaunch = false; }
});
// Keep CS2's spelling of the recording path for playdemo.
const bookmarks = () => session.bookmarks || [];
ipcMain.handle('bookmarks:list', () => bookmarks());
function writeBookmarks(list) {
  if (!saveSession({ bookmarks: list })) return { ok: false, error: 'Could not save bookmarks on disk.' };
  return { ok: true };
}
ipcMain.handle('bookmarks:remove', (_e, id) => writeBookmarks(bookmarks().filter(b => b.id !== id)));
ipcMain.handle('bookmarks:add', async (_e, name, chosenRate) => {
  const loadId = state.loadId, file = currentFile, steamid = state.spectating;
  if (!netcon.connected || !file || !steamid || restoringBookmark || playback.pending)
    return { ok: false, error: "Start the replay and select a player in CS2 before adding a bookmark." };
  const pos = currentRecording(await netcon.readDemoPosition());
  const player = state.header?.players.find(p => p.steamid === steamid);
  if (!matchesRecording(pos, recording) || !player || loadId !== state.loadId ||
      state.spectating !== steamid || state.cameraMap !== state.header.meta.map || Date.now() - state.gsiSeen > 3000)
    return { ok: false, error: "The current demo and player must match CS2." };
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
      throw Error("Launch CS2 in replay mode to restore a bookmark.");
    const expected = identityFor(mark.file);
    expected.total = mark.total;
    const matches = pos => matchesRecording(pos, expected);
    if (!matches(current)) {
      const start = Math.max(0, mark.tick - 2 * mark.tickrate);
      const target = matches({ file: mark.recording || '', total: mark.total }) ? mark.recording : mark.file.replaceAll('\\', '/');
      if (!netcon.playDemo(target, start)) throw Error('Could not open the recording in CS2.');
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
    if (currentFile !== mark.file || !state.header) {
      const loaded = await loadDemo(mark.file);
      if (!loaded.ok) throw Error(loaded.error);
    }
    recording.total = mark.total;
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
ipcMain.handle('demo:watchDuel', (_e, player, id, tick, options) => watchDuel(player, id, tick, options));
async function watchDuel(player, id, tick, options) {
  const analysis = state.analysis;
  if (watchingDuel || restoringBookmark || playback?.pending || !playback?.previous || !netcon?.connected)
    return { ok: false, error: 'Wait for CS2 to confirm playback.' };
  if (state.loading || state.selected !== player || analysis?.player.steamid !== player ||
      !analysis.duels.some(d => d.id === id && d.firstContactTick === tick))
    return { ok: false, error: 'The selected player or duel changed.' };

  // Ignore transient camera updates while CS2 loads the target round.
  watchingDuel = true;
  try {
    // The dashboard's between-duels shortcuts land inside the card even when paused.
    const seek = await jumpTo(tick, { preRoll: options?.atContact !== true, pauseAtTarget: clock.rate === 0 });
    if (!seek.ok || state.analysis !== analysis || state.selected !== player || restoringBookmark)
      return { ok: false, error: 'CS2 did not confirm the jump.' };
    // Lock disables automatic selection, never verification of the actual camera.
    const generation = playback.generation;
    const before = state.gsiSequence;
    for (let i = 0; i <= 45; i++) {
      if (playback.generation !== generation || !playback.previous || !netcon.connected ||
          state.analysis !== analysis || state.selected !== player || restoringBookmark || state.loading) break;
      if (state.gsiSequence > before && state.spectating === player &&
          state.cameraMap === state.header.meta.map && Date.now() - state.gsiSeen < 3000) return seek;
      if (i === 45 || (i % 12 === 0 && !aimAtPlayer(analysis.player.name))) break;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    return { ok: false, error: Messages.text('CS2 did not confirm the camera for {player}. Choose a duel to try again.',
      settings.language).replace('{player}', () => analysis.player.name) };
  } finally {
    watchingDuel = false;
    pushSync();
  }
}
ipcMain.handle('demo:focus', async (_e,key,id,kind,tick) => {
  const a=state.analysis, header=state.header;
  if (!header || !a || header.resumeKey!==key || state.selected!==id || a.player.steamid!==id) return false;
  const active=focus?.active;
  if (kind==='cancel') {focus?.cancel();pushSync();return true;}
  const back=kind==='back';
  const clip=back ? active?.clip : Coach.clip(a,kind,tick,header.rounds,header.meta.lastTick);
  if (!clip || (back && !clip.pov) || !netcon?.connected || !playback?.previous ||
      watchingDuel || restoringBookmark || playback.pending || replayLaunch || state.loading) return false;
  const owner=focusOwner={};
  const live=()=>focusOwner===owner && state.header===header && state.analysis===a &&
    state.selected===id && netcon.connected && !restoringBookmark && !state.loading;
  focus?.cancel();
  const runner=focus=new FocusReplay({
    valid:live, wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
    async seek(t) {
      // The first console query after a map switch can be empty, just like
      // a poll during the seek. Never retry a mismatched recording.
      let position=await netcon.readDemoPosition();
      if (!position && live() && runner.active) position=await netcon.readDemoPosition();
      if (!readPosition(position,recording) || !live() || !runner.active) return false;
      // When entering a clip from normal playback CS2 can advance past an
      // exact first readback. Stop before seeking, just as on the way back.
      if (runner.active.phase==='seek' && !netcon.pause()) return false;
      const result=await playback.seek(t,{pauseAtTarget:true});
      return result.ok && result.tick===t;
    },
    aim(target) {
      const player=header.players.find(p=>p.steamid===target);
      return !!player && aimAtPlayer(player.name);
    },
    atPause:t=>!playback.pending && playback.previous?.tick===t && clock.rate===0,
    camera:()=>({sequence:state.gsiSequence,
      player:state.cameraMap===header.meta.map && Date.now()-state.gsiSeen<3000 ? state.spectating : null}),
    resume:()=>netcon.resume(), pause:()=>netcon.pause(),
    tick:()=>playback.previous && clock.tick(Date.now())-clock.offsetTicks,
  });
  replayCamera.cancel();
  const success=await runner.run(clip,back);
  pushSync();
  return success;
});
ipcMain.handle('demo:cmd', (_e, cmd) => {
  focus?.cancel();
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
ipcMain.handle('recent:list', async () => {
  const entries = history().slice();
  if (session.demo && !entries.some(x => x.file === session.demo))
    entries.push({ file: session.demo, player: session.player });
  try {
    const cached = (await ask({ type: 'recent', limit: 60 })).recent;
    for (const item of cached) {
      const known = entries.find(x => x.file === item.file);
      if (known) Object.assign(known, { ...item, ...known });
      else entries.push(item);
    }
  } catch { /* History works even without a saved analysis. */ }
  return Promise.all(entries.slice(0, 60).map(async item => {
    const stat = await fs.promises.stat(item.file).catch(() => null);
    const known = history().find(h => h.file === item.file);
    const valid = stat?.isFile() && (!known || known.key === resumeKey(item.file, stat));
    return { ...item, active: item.file === currentFile, missing: !stat?.isFile(),
      coverage: valid ? item.coverage : undefined };
  }));
});
ipcMain.handle('cache:clear', async () => {
  const loadId = state.loadId;
  await ask({ type: 'clearCache' });
  saveSession({ recent: [], demo: null, player: null });
  if (state.loadId === loadId) {
    state.preparation = null;
    state.importCamera = null;
    releaseCameraWait();
    dashboard?.webContents.send('timeline:progress', null);
  }
  try { fs.unlinkSync(batchResultFile()); } catch { /* none */ }
  return true;
});
ipcMain.handle('session:get', async () => {
  await weaponReady;
  return { batchFiles: session.batchFiles || [], batch: readBatchResult() };
});
ipcMain.handle('session:batchFiles', (_e, files) => { saveSession({ batchFiles: Array.isArray(files) ? files : [] }); return true; });
ipcMain.handle('gsi:cfgDir', () => findCs2CfgDir());
ipcMain.handle('export:json', async () => {
  if (!state.analysis) return { ok: false };
  const r = await dialog.showSaveDialog(dashboard, { defaultPath: `duels-${state.analysis.player.name}.json` });
  if (r.canceled) return { ok: false };
  const { timeline, ...rest } = state.analysis;
  const { library, ...header } = state.header;
  fs.writeFileSync(r.filePath, JSON.stringify({ header, analysis: rest }, null, 1));
  return { ok: true, file: r.filePath };
});
ipcMain.handle('open:external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// --------------------------------------------------------------- lifecycle
app.whenReady().then(() => {
  loadSession();
  createDashboard();
  dashboard.setMinimumSize(960,600);
  dashboard.setAutoHideMenuBar(true);
  setDashboardMenu();
  installAtExit = require('./experience').toolsForDashboard({dashboard, settings:()=>settings, load:loadDemo,
    busy:()=>importing || batchCount > 0 || state.loading || restoringBookmark || replayLaunch,
    setBeta: enabled => { settings = { ...settings, betaUpdates: enabled }; saveSettings(); },
    connection:()=>({
      phase:replay?.phase, configured:!!state.gsiCfg?.ok, receiver:!!gsi?.server?.listening,
      live:Date.now()-state.gsiSeen < 3000, connected:!!netcon?.connected,
      loaded:!!state.header, synced:!!playback?.previous && clock.anchorTick != null, overlay:state.overlayWanted
    })});
  createOverlay();
  // GSI config: installed (or updated) automatically, every start
  if (settings.autoInstallGsi) {
    state.gsiCfg = ensureCfg({ port: settings.gsiPort, token: settings.gsiToken });
    const msg = state.gsiCfg.ok
      ? (state.gsiCfg.changed ? "Sync configured. Restart CS2 once if it was already running." : null)
      : "CS2 sync unavailable. Local analysis is available. See Settings to connect.";
    if (msg) dashboard.webContents.once('did-finish-load', () => broadcast('status', { busy: false, text: state.gsiCfg.ok ? msg : undefined, error: state.gsiCfg.ok ? undefined : msg }));
  }
  fgWatch = new ForegroundWatcher().start();
  fgWatch.on('change', applyOverlayVisibility);
  fgWatch.on('change', updateShortcuts);
  updateShortcuts();
  gsi = new GsiServer({ port: settings.gsiPort, token: settings.gsiToken }).start();
  gsi.on('state', onGsi);
  gsi.on('error', e => broadcast('status', { error: "Sync unavailable. Check that DuelLens isn’t already open.", detail: e.message }));
  netcon = new Netcon({ port: settings.netconPort });
  playback = new PlaybackMonitor(netcon, clock, pushSync);
  netcon.on('line', line => {
    if (!replay?.session || !state.header ||
        !/^Disconnected from server: NETWORK_DISCONNECT_REPLAY_INCOMPATIBLE\b/.test(line)) return;
    // CS2 can briefly report tick zero before it rejects the recording.
    // Keep the local analysis and avoid a misleading camera timeout.
    replayCamera.cancel();
    focus?.cancel();
    playback.reset();
    pushSync();
    broadcast('status', { error: Messages.text(
      'CS2 cannot play this demo version. Use Shot review → 2D.', settings.language) });
  });
  let reconnect = Promise.resolve(false);
  netcon.on('status', (on) => {
    state.netcon = on;
    if (!on) playback.lastSpeed = null;
    playback.reset();
    pushSync();
  });
  if (isWindows) {
    replay = new ReplaySession({
      directory: app.getPath('userData'), safeStorage, netcon, defaultPort: settings.netconPort,
      executable: () => {
        const cfg = findCs2CfgDir();
        return cfg && path.resolve(cfg, '../../bin/win64/cs2.exe');
      },
      notify: status => {
        if (status.phase === 'idle') replayCamera.cancel();
        if (status.phase === 'idle' && state.overlayWanted) toggleOverlay(false);
        if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.send('replay:status', status);
      },
    });
    reconnect = replay.restore().then(restored => {
      if (restored) toggleOverlay(true);
      else netcon.connect();
      return restored;
    });
  } else netcon.connect();
  syncTimer = setInterval(() => {
    if (netcon.connected && state.header) playback.poll(recording);
    else pushSync();
  }, 250);
  const arg = process.argv.find((a) => a.toLowerCase().endsWith('.dem'));
  if (arg) dashboard.webContents.once('did-finish-load', () => loadDemo(path.resolve(arg)));
  else dashboard.webContents.once('did-finish-load', async () => {
    if (await reconnect || settings.resumeLast) await restoreSession();
  });
});
// write any pending saved analysis before the worker goes away
let flushed = false, flushing = false;
app.on('before-quit', (e) => {
  if (flushed) return;
  e.preventDefault();
  if (flushing) return;
  flushing = true;
  Promise.race([ask({ type: 'flush', stopPreparing: true }), new Promise((r) => setTimeout(r, 15000))])
    .then(() => installAtExit?.()).catch(() => {}).finally(() => { flushed = true; app.quit(); });
});
app.on('will-quit', () => { radar.close(); globalShortcut.unregisterAll(); clearInterval(syncTimer); replay?.stop(); gsi && gsi.stop(); netcon && netcon.stop(); fgWatch && fgWatch.stop(); worker?.terminate(); });
app.on('window-all-closed', () => app.quit());

require('./review-service').install(app,()=>({
  weaponReady, relinkHistory,
  win:dashboard,key:state.header?.resumeKey,file:currentFile,player:state.selected,
  board:state.board, recent:history(), loadId:state.loadId, identity:state.header?.library?.identity,
  poolDetails:loadId => ask({ type:'poolDetails', loadId }).then(r => r.prepared),
  async camera(key,target,tick) {
    const header=state.header,player=header?.players.find(p=>p.steamid===target);
    if(!player||header.resumeKey!==key||!netcon?.connected||!playback?.previous||
      !Number.isInteger(tick)||tick<0||tick>header.meta.lastTick||watchingDuel||restoringBookmark||
      replayLaunch||playback.pending||importing)return false;
    watchingDuel=true;
    try {
      if(!readPosition(await netcon.readDemoPosition(),recording)||header!==state.header)return false;
      const seek=await jumpTo(tick,{preRoll:false,pauseAtTarget:true});
      if(!seek.ok||header!==state.header||!aimAtPlayer(player.name))return false;
      const start=Date.now();
      while(Date.now()-start<2300 && header===state.header) {
        if(state.gsiSeen>=start&&state.spectating===target&&state.cameraMap===header.meta.map) {
          state.playerLocked=true;
          return true;
        }
        await new Promise(resolve=>setTimeout(resolve,60));
      }
      return false;
    } catch {return false;}
    finally {watchingDuel=false;pushSync();}
  }
}));
