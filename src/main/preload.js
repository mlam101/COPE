'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = ['demo:loaded', 'timeline:progress', 'player:prepare', 'player:loading', 'player:stage', 'player:commit', 'status', 'sync', 'settings', 'overlay:edit', 'overlay:visible', 'overlay:cycle', 'replay:status', 'updates:status'];

CHANNELS.push('import:progress', 'import:choices');
contextBridge.exposeInMainWorld('api', {
  downloadDemo: url => ipcRenderer.invoke('import:link',url),
  chooseEntry: index => ipcRenderer.invoke('import:choose',index),
  cancelImport: () => ipcRenderer.invoke('import:cancel'),
  discover: () => ipcRenderer.invoke('library:discover'),
  diagnostics: () => ipcRenderer.invoke('connection:test'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  updateState: () => ipcRenderer.invoke('updates:state'),
  applyUpdate: (action = 'now') => ipcRenderer.invoke('updates:apply', action),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  betaUpdates: enabled => ipcRenderer.invoke('updates:beta', enabled),
  startReplay: () => ipcRenderer.invoke('replay:start'),
  lockPlayer: (id, locked) => ipcRenderer.invoke('player:lock', id, locked),
  addBookmark: (name, rate) => ipcRenderer.invoke('bookmarks:add', name, rate),
  openBookmark: id => ipcRenderer.invoke('bookmarks:open', id),
  listBookmarks: () => ipcRenderer.invoke('bookmarks:list'),
  removeBookmark: id => ipcRenderer.invoke('bookmarks:remove', id),
  openDemo: () => ipcRenderer.invoke('demo:open'),
  openDemoFile: (file) => ipcRenderer.invoke('demo:openPath', webUtils.getPathForFile(file)),
  selectPlayer: (steamid) => ipcRenderer.invoke('player:select', steamid),
  playerReady: (generation) => ipcRenderer.send('player:ready', generation),
  playerCached: (loadId, steamid) => ipcRenderer.send('player:cached', loadId, steamid),
  radarOverview: key => ipcRenderer.invoke('radar:overview',key),
  radarPositions: (key,player,id) => ipcRenderer.invoke('radar:positions',key,player,id),
  getState: (detailsOnly = false) => ipcRenderer.invoke('state:get', detailsOnly),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  toggleOverlay: (force) => ipcRenderer.invoke('overlay:toggle', force),
  setOverlayEdit: (on) => ipcRenderer.invoke('overlay:edit', on),
  gotoTick: (tick, preRoll, pauseAtTarget) => ipcRenderer.invoke('demo:goto', tick, preRoll, pauseAtTarget),
  watchDuel: (player, id, tick, options) => options?.atContact
    ? ipcRenderer.invoke('demo:watchDuel', player, id, tick, { atContact: true })
    : ipcRenderer.invoke('demo:watchDuel', player, id, tick),
  demoCmd: (cmd) => ipcRenderer.invoke('demo:cmd', cmd),
  nudgeSync: (sec) => ipcRenderer.invoke('sync:nudge', sec),
  manualSync: (tick, rate) => ipcRenderer.invoke('sync:manual', tick, rate),
  installGsi: () => ipcRenderer.invoke('gsi:install'),
  recentDemos: () => ipcRenderer.invoke('recent:list'),
  clearSaved: () => ipcRenderer.invoke('cache:clear'),
  openRecent: (file) => ipcRenderer.invoke('demo:openPath', file),
  exportJson: () => ipcRenderer.invoke('export:json'),
  analyzeAll: () => ipcRenderer.invoke('players:all'),
  pickBatch: () => ipcRenderer.invoke('batch:pick'),
  runBatch: (files) => ipcRenderer.invoke('batch:run', files),
  exportCsv: (name, csv) => ipcRenderer.invoke('export:csv', name, csv),
  setInteractive: (on) => ipcRenderer.invoke('overlay:interactive', on),
  seek: (sec) => ipcRenderer.invoke('demo:seek', sec),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  getSession: () => ipcRenderer.invoke('session:get'),
  resetOverlayLayout: (key) => ipcRenderer.invoke('overlay:resetLayout', key),
  saveBatchFiles: (files) => ipcRenderer.invoke('session:batchFiles', files),
  step: (ticks) => ipcRenderer.invoke('demo:step', ticks),
  on: (channel, fn) => {
    if (!CHANNELS.includes(channel)) throw new Error('bad channel ' + channel);
    const h = (_e, payload) => fn(payload);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
});
