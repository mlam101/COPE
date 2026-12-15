'use strict';
/* global window, document, F, requestAnimationFrame, getComputedStyle, api, performance */
// `api` is window.api from preload (contextBridge). Don't redeclare it: the bridge property is non-configurable, so `const api` here is a SyntaxError in Electron.
const $ = (id) => document.getElementById(id);

const pageReaders = new WeakMap();
const O = { header: null, analysis: null, sync: null, settings: null, density: 0, edit: false, lastKey: null, lastLimit: null };
const AFTERGLOW_SEC = 3;
const upcoming = createUpcoming(() => O, () => {
  if (lastFrameTick != null && O.analysis) renderDuel(lastFrameTick, duelState(lastFrameTick));
});

api.getState().then((st) => {
  O.settings = st.settings; O.header = st.header; O.analysis = st.analysis?.timeline ? st.analysis : null; O.loading = st.loading; O.sync = st.sync;
  applySettings(); renderSummary(); updateLock();
});
api.on('demo:loaded', (h) => { O.header = h; O.analysis = null; O.loading = null; O.lastLimit = null; upcoming.reset(); renderSummary(); });
api.on('player:loading', (loading) => { O.loading = loading; renderFrame(); });
onPlayerSelection((analysis, sync) => {
  O.analysis = analysis; O.sync = sync; O.loading = null; O.lastKey = null; O.lastLimit = null;
  renderSummary();
  updateLock();
  renderFrame();
});
api.on('sync', (s) => {
  const changed = s?.playerLocked !== O.sync?.playerLocked;
  O.sync = s;
  // Paused or hidden overlays can go without an animation frame.
  if (changed) updateLock();
});
$('upLock').onclick = () => {
  if (!O.edit && O.analysis && !O.loading) api.lockPlayer(O.analysis.player.steamid, !O.sync?.playerLocked);
};
function updateLock() {
  const pinned = !!O.sync?.playerLocked, lock = $('upLock');
  if (lock.getAttribute('aria-pressed') !== String(pinned) || !lock.title) {
    lock.setAttribute('aria-pressed',String(pinned));
    lock.querySelector('span').textContent = pinned ? 'Verrouillé' : 'Verrouiller';
    lock.title = pinned ? 'Déverrouiller le joueur' : 'Garder ses duels même si la caméra change';
  }
  const name = O.analysis?.player.name || '';
  if (lock.querySelector('b').textContent !== name) lock.querySelector('b').textContent = name;
}
api.on('settings', (s) => { O.settings = s; applySettings(); });
api.on('overlay:edit', (on) => { O.edit = on; document.body.classList.toggle('edit', on); applyDensity(); upcoming.refresh(); });
api.on('overlay:cycle', () => {
  if (!O.settings) return;
  const keys = ['duel', 'summary', 'speed', 'keys'];
  const visible = k => O.settings.widgets[k].visible !== false;
  const all = keys.every(visible), none = keys.every(k => !visible(k));
  const widgets = Object.fromEntries(keys.map(k => [k, { visible: !all && (!none || k === 'speed' || k === 'keys') }]));
  api.setSettings({ widgets });
});

// ------------------------------------------------------------------ layout
function applySettings() {
  window.Locale?.use(O.settings?.language);
  document.body.classList.toggle('still', O.settings?.animate === false);
  const s = O.settings; if (!s) return;
  applyDensity();
  const root = $('root');
  root.style.transform = `scale(${s.overlayScale || 1})`;
  root.style.width = 100 / (s.overlayScale || 1) + 'vw'; root.style.height = 100 / (s.overlayScale || 1) + 'vh';
  root.style.opacity = s.overlayOpacity ?? 0.95;
  const W = window.innerWidth / (s.overlayScale || 1);
  const H = window.innerHeight / (s.overlayScale || 1);
  const { playback: controls = {}, ...widgets } = s.widgets || {};
  for (const [key, pos] of Object.entries({ ...widgets, playback: controls })) {
    const el = document.querySelector(`[data-key="${key}"]`);
    if (!el) continue;
    const w = el.offsetWidth || 300, h = el.offsetHeight || 40;
    // defaults: movement HUD centred, HUD_BOTTOM px above the bottom edge; keys bottom-right, level with it; chip top-left
    const hud = document.getElementById('w-speed');
    const hudY = H - (hud.offsetHeight || 280) - Math.max(80, 0.14 * H);
    let x = pos.x ?? ((key === 'speed' || key === 'keys') ? (W - w) / 2 : key === 'chip' ? 10 : W - w - 24);
    let y = pos.y ?? (key === 'speed' ? hudY : key === 'keys' ? hudY - h - 10 : key === 'chip' ? 10 : H - 170);
    if (key === 'playback') {
      x = pos.x ?? hud.offsetLeft + hud.offsetWidth - w;
      y = pos.y ?? hud.offsetTop - h - 2;
    }
    x = Math.max(0, Math.min(W - w, x));
    if (['keys','playback','speed'].includes(key)) y = Math.max(0, Math.min(H - h, y));
    // keep at least part of every box on screen (a saved spot from a bigger monitor)
    x = Math.max(-w + 60, Math.min(W - 60, x)); y = Math.max(0, Math.min(H - Math.min(h, 40), y));
    if (key === 'duel') {
      x = Math.max(0, Math.min(W - w, x));
      y = Math.min(y, Math.max(0, H - 300));
      el.style.maxHeight = Math.max(0, H - y - 10) + 'px';
    }
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }
  applyDensity();
}

function applyDensity() {
  lastFrameTick = undefined;
  for (const el of document.querySelectorAll('.w')) {
    const key = el.dataset.key === 'playback' ? 'speed' : el.dataset.key;
    el.classList.toggle('hidden', !O.edit && O.settings?.widgets[key]?.visible === false);
  }
  // Keep the menu accessible when the graph is off or the camera has no samples.
  positionMenu();
}
function positionMenu() {
  const panel = $('w-speed');
  const onGraph = !panel.classList.contains('hidden') && panel.style.visibility !== 'hidden';
  const host = onGraph ? $('graphMenuSlot') : $('chip');
  const options = $('hudOptions');
  if (options.parentNode !== host) host.insertBefore(options,host.querySelector(':scope > .w-handle'));
}

// Moving boxes: every box (and the status chip) has a ⠿ handle, so it can be dragged at
// any time. The overlay stays click-through except while the mouse is over a handle.
// In edit mode (Ctrl+Shift+E) the whole box drags. Double-click a handle, or
// "Reset to default" in edit mode, to put boxes back.
for (const el of document.querySelectorAll('[data-key]')) {
  const h = document.createElement('div');
  h.className = 'w-handle'; h.title = 'Drag to move · double-click for the default spot';
  h.innerHTML = '<svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">' +
    [3,8,13].map(y => '<circle cx="3" cy="'+y+'" r="1.5"/><circle cx="9" cy="'+y+'" r="1.5"/>').join('') + '</svg>';
  el.appendChild(h);
  h.addEventListener('mouseenter', () => { if (!O.edit) api.setInteractive(true); });
  h.addEventListener('mouseleave', () => { if (!O.edit && !drag) api.setInteractive(false); });
  h.addEventListener('dblclick', (e) => { e.stopPropagation(); api.resetOverlayLayout(el.dataset.key); });
}
$('resetLayout').addEventListener('click', (e) => { e.stopPropagation(); api.resetOverlayLayout(); });

let drag = null;
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  const handle = e.target.closest('.w-handle');
  if (!O.edit && !handle) return;
  const w = e.target.closest('[data-key]'); if (!w) return;
  const sc = (O.settings && O.settings.overlayScale) || 1;
  drag = { w, dx: e.clientX / sc - w.offsetLeft, dy: e.clientY / sc - w.offsetTop, sc, moved: false };
  w.classList.add('dragging');
  (handle || w).setPointerCapture(e.pointerId);
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.moved = true;
  const {w,sc,dx,dy} = drag;
  w.style.left = Math.max(0, Math.min(innerWidth / sc - w.offsetWidth, Math.round(e.clientX / sc - dx))) + 'px';
  w.style.top = Math.max(0, Math.min(innerHeight / sc - Math.min(w.offsetHeight, 100), Math.round(e.clientY / sc - dy))) + 'px';
  if (w.id === 'w-speed' && O.settings.widgets.playback?.x == null) {
    const ctrl = $('w-playback');
    ctrl.style.left = w.offsetLeft + w.offsetWidth - ctrl.offsetWidth + 'px';
    ctrl.style.top = Math.max(0, w.offsetTop - ctrl.offsetHeight - 2) + 'px';
  }
});
function endDrag(e) {
  if (!drag) return;
  const { w, moved } = drag;
  drag = null;
  w.classList.remove('dragging');
  if (moved) api.setSettings({ widgets: { [w.dataset.key]: { x: w.offsetLeft, y: w.offsetTop } } });
  // give the mouse back to CS2 unless it is still on a handle
  const over = e && document.elementFromPoint(e.clientX, e.clientY);
  if (!O.edit && !over?.closest('.w-handle, #pb, #hudOptions, #upcoming')) api.setInteractive(false);
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ------------------------------------------------------------------ clock
function tr() { return (O.analysis && O.analysis.tickrate) || (O.header && O.header.meta.tickrate) || 64; }
// the synced clock from main (anchor + rate, never past maxTick)
function syncedTick() {
  const s = O.sync;
  if (!s || s.anchorTick == null) return null;
  let t = s.anchorTick + ((Date.now() - s.anchorTime) / 1000) * s.rate * tr();
  if (s.maxTick != null) t = Math.min(t, s.maxTick);
  return t + (s.offsetTicks || 0);
}
// What the overlay draws: runs at the playback rate and eases toward the synced clock
// instead of jumping to it, so GSI corrections (big at slow timescales) don't show as
// nudges. It never runs backwards while playing; a real seek (> 0.5 s off) snaps.
let shown = null;
function nowTick() {
  const target = syncedTick(), now = performance.now();
  if (target == null) { shown = null; return null; }
  const rate = O.sync.rate || 0;
  // Apply the confirmed console position on the first paused frame.
  if (!shown || (O.sync.netcon && rate === 0) || Math.abs(target - shown.tick) > 0.5 * tr()) {
    shown = { tick: target, time: now };
    return target;
  }
  const dt = Math.min(0.1, (now - shown.time) / 1000);
  const pred = shown.tick + rate * tr() * dt;
  let next = pred + (target - pred) * (1 - Math.exp(-dt / (rate ? 0.3 : 0.08)));
  if (rate > 0 && next < shown.tick) next = shown.tick;
  shown = { tick: next, time: now };
  return next;
}

function roundAt(tick) {
  if (!O.header) return null;
  let r = null;
  for (const rd of O.header.rounds) if (rd.startTick <= tick) r = rd; else break;
  return r;
}

function movementRow(tl, t) {
  if (!tl?.length) return null;
  if (tl.pages) {
    if (!pageReaders.has(tl)) pageReaders.set(tl, MovementPages.reader(tl));
    return pageReaders.get(tl)(t);
  }
  let lo = 0, hi = tl.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tl[m][0] <= t) lo = m; else hi = m - 1; }
  return tl[lo][0] === t ? tl[lo] : null;
}

// speed at a tick: duel trace (every tick) when available, otherwise the always-on timeline
// (every recorded tick). `point` carries the key / stance data for the key panel.
function speedAt(tick, duel) {
  const t = Math.floor(tick);
  if (duel && duel.speedTrace.length) {
    const p = duel.speedTrace[t - duel.speedTrace[0].tick];
    if (p && p.tick === t) return { speed: p.speed, limit: p.limit, weapon: duel.weapon, point: p };
  }
  const row = movementRow(O.analysis?.timeline, t);
  if (!row) return null;
  if (!row[2]) return { speed: 0, limit: null, dead: true, weapon: row[3] };
  return { speed: row[1], limit: limitFor(row[3], row[4]), weapon: row[3],
    point: { lat: row[5] || 0, crouch: !!row[6], air: !!row[7], walk: !!row[8], buttons: row[9] ?? null } };
}
// Cache integer samples shared by the graph and keyboard across adjacent frames.
const samples = new Map();
let sampleAnalysis;
function speedNow(t) {
  t = Math.floor(t);
  if (O.analysis !== sampleAnalysis || samples.size > 2048) {
    samples.clear();
    sampleAnalysis = O.analysis;
  }
  if (!samples.has(t)) samples.set(t, speedAt(t, traceDuelAt(t)));
  return samples.get(t);
}
function displaySpeed(tick, current) {
  if (current?.speed == null || current.dead) return current?.speed;
  const next = speedNow(Math.floor(tick) + 1);
  if (next?.speed == null || next.dead || next.weapon !== current.weapon) return current.speed;
  return current.speed + (next.speed - current.speed) * (tick - Math.floor(tick));
}

const SPEEDS = { awp: [200, 100], scar20: [215, 120], g3sg1: [215, 120], ssg08: [230], ak47: [215], galilar: [215], m4a1: [225], m4a1_silencer: [225], famas: [220], aug: [220], sg556: [210],
  deagle: [230], revolver: [220], mp7: [220], mp5sd: [235], ump45: [230], p90: [230], nova: [220], xm1014: [215], mag7: [225], sawedoff: [210], m249: [195], negev: [150] };
const ALIAS = { 'ak-47': 'ak47', 'm4a4': 'm4a1', 'm4a1-s': 'm4a1_silencer', 'galil ar': 'galilar', 'sg 553': 'sg556', 'desert eagle': 'deagle', 'r8 revolver': 'revolver', 'ssg 08': 'ssg08', 'scar-20': 'scar20', 'mp5-sd': 'mp5sd', 'ump-45': 'ump45', 'sawed-off': 'sawedoff' };
function limitFor(weapon, scoped) {
  if (!weapon) return null;
  const k0 = String(weapon).toLowerCase().replace(/^weapon_/, '');
  const k = ALIAS[k0] || k0;
  if (/knife|bayonet|karambit|dagger|c4|grenade|flashbang|smoke|molotov|decoy|incgren/.test(k)) return null;
  const s = SPEEDS[k] || [240];
  return (scoped && s[1] ? s[1] : s[0]) * 0.34;
}

function duelState(tick) {
  return window.DemoSync.duelCardAt(O.analysis?.duels || [], tick, tr());
}
function traceDuelAt(tick) {
  for (const d of (O.analysis && O.analysis.duels) || []) if (tick >= d.startTick && tick <= d.endTick) return d;
  return null;
}

// ------------------------------------------------------------------ render
function renderChip(tick) {
  const s = O.sync, chip = $('chip');
  let text, cls = '';
  if (!O.header) text = 'No demo loaded in COPE';
  else if (s?.aiming) text = (O.settings?.language === 'en' ? 'Selecting camera · ' : 'Sélection de la caméra · ') + (O.analysis?.player.name || '');
  else if (s?.noCameraTarget) text = 'Waiting for a player in the CS2 camera';
  else if (O.loading) text = 'Loading ' + (O.loading.name || 'player') + '…';
  else if (!O.analysis) text = 'Pick a player in COPE';
  else if (s?.awaitingSeek) text = 'Waiting for CS2 to confirm the seek';
  else if (s?.netcon && tick == null) text = 'Waiting for the selected demo in CS2';
  else if (!s || (!s.netcon && (s.gsiAge == null || s.gsiAge > 3000))) {
    if (tick != null) { text = `Following ${O.analysis.player.name} · manual sync`; cls = 'warn'; }
    else text = 'Waiting for CS2 · start the demo';
  } else {
    const r = roundAt(tick);
    // player · round · demo playback speed · manual sync nudge (only when not zero)
    text = `${O.analysis.player.name} · Round ${r ? r.index + 1 : '?'} · ${s.rate === 0 ? 'paused' : F.playbackRate(s) + '× speed'}${s.offsetTicks ? ` · sync ${s.offsetTicks > 0 ? '+' : ''}${(s.offsetTicks / tr()).toFixed(2)}s` : ''}`;
    cls = 'live';
    if (s.playerLocked) {
      const observed = s.gsiAge != null && s.gsiAge < 3000 && O.header.players?.find(p => p.steamid === s.spectating);
      if (observed && observed.steamid !== O.analysis.player.steamid) {
        text += (O.settings?.language === 'en' ? ' · Camera ' : ' · Caméra ') + observed.name;
        cls = 'warn';
      }
    }
  }
  chip.className = 'chip ' + cls + (drag?.w === chip ? ' dragging' : '');
  $('chipText').innerHTML = `<span class="brand">COPE</span> ${F.esc(text)}`;
}

function renderDuel(tick, st) {
  const body = $('duelBody');
  const next = upcoming.render(O.analysis, tick);
  const d = st.active || st.recent;
  if (!d) {
    const sameRound = next && roundAt(tick)?.index === next.roundIndex;
    const seconds = sameRound && Math.max(0, (next.firstContactTick - tick) / tr()).toFixed(1);
    const key = 'next:' + next?.id + ':' + seconds;
    if (O.lastKey === key) return;
    O.lastKey = key;
    if (next) {
      body.innerHTML = `<div class="d-head"><span class="d-title">Next duel</span><span class="dim">#${next.id} · R${next.round}</span></div>
        <div class="d-next">vs <b>${F.esc(next.enemyName)}</b> · ${F.esc(F.weapon(next.weapon))} ${sameRound ? `in <b>${seconds}s</b>` : `in round ${next.round}`}</div>`;
    } else body.innerHTML = '<div class="d-idle">No upcoming duels.</div>';
    return;
  }
  const live = !!st.active;
  const shown = d.shots.filter((s) => s.tick <= tick);
  // rebuild only when the duel or revealed shots change (keeps the pop animation sane)
  const resolved = (d.killTick && tick >= d.killTick) || (d.deathTick && tick >= d.deathTick) || tick > d.lastContactTick;
  const key = `${d.id}:${shown.length}:${resolved}`;
  if (key === O.lastKey) { updateLiveStats(d, tick); return; }
  O.lastKey = key;
  const o = F.outcome(d.outcome);
  const hits = shown.filter((s) => s.hit).length;
  const s0 = d.shots[0];
  const fsShown = s0 && s0.tick <= tick;
  body.innerHTML = `
    <div class="d-head"><span class="d-title">Duel ${d.id} · R${d.round}${d.opening ? ' · opening' : ''}</span>${live && !resolved ? '<span class="d-live">LIVE</span>' : ''}</div>
    <div class="d-vs"><span class="me">${F.esc(O.analysis.player.name)}</span><span class="x">vs</span><span class="en">${F.esc(d.enemyName)}</span></div>
    <div class="d-wp"><span>${F.weapon(d.weapon)} · ${d.healthStart ?? '–'} HP</span><span>${F.weapon(d.enemyWeapon)} · ${d.enemyHealthStart ?? '–'} HP</span></div>
    <div class="shots">${shown.map((s) => s.accurate == null ? '<span title="Unknown speed">?</span>' : s.accurate ? `<i class="shot ${s.hit ? 'hit' : 'miss'}${s.headshot ? ' hs' : ''}${s.taggedSlowdown ? ' tag' : ''}" title="${s.tick} · ${Math.round(s.speed)} u/s"></i>` : `<i class="shot x ${s.hit ? 'hit' : 'miss'}" title="${s.tick} · ${Math.round(s.speed)} u/s">✕</i>`).join('') || '<span class="dim">no shots yet</span>'}</div>
    <div class="d-stats">
      <div class="st"><span>Hits</span><b>${hits}/${shown.length}</b></div>
      <div class="st"><span>Accuracy</span><b>${shown.length ? Math.round((hits / shown.length) * 100) + '%' : '–'}</b></div>
      <div class="st"><span>1st shot spd</span><b class="${fsShown && s0.speed != null ? (s0.accurate ? 'good' : 'bad') : ''}">${fsShown && s0.speed != null ? Math.round(s0.speed) : '–'}</b></div>
      <div class="st"><span>Movement</span><b class="${fsShown && d.counterStrafe === 'moving' ? 'bad' : fsShown && d.counterStrafe === 'counter-strafed' ? 'good' : ''}" style="font-size:12px">${fsShown && d.counterStrafe ? F.csLabel[d.counterStrafe] : '–'}</b></div>
      <div class="st"><span>Dmg dealt</span><b id="liveDmg">–</b></div>
      <div class="st"><span>${resolved && d.timeToKillMs != null ? 'TTK' : 'Elapsed'}</span><b id="liveT">–</b></div>
    </div>
    ${resolved ? `<div class="d-result"><span class="badge ${o.cls}">${o.icon} ${o.label}</span>${d.killFlags.length ? `<span class="d-flags">${d.killFlags.map(F.esc).join(' · ')}</span>` : ''}${d.shotFirst ? '<span class="d-flags">shot first</span>' : ''}</div>` : ''}`;
  updateLiveStats(d, tick);
}

function updateLiveStats(d, tick) {
  const dmg = d.shots.filter((s) => s.tick <= tick).reduce((a, s) => a + (s.damage || 0), 0);
  const el = $('liveDmg'); if (el) el.textContent = dmg;
  const t = $('liveT');
  if (t) {
    const resolved = (d.killTick && tick >= d.killTick) || (d.deathTick && tick >= d.deathTick) || tick > d.lastContactTick;
    t.textContent = resolved && d.timeToKillMs != null ? F.ms(d.timeToKillMs) : Math.max(0, (Math.min(tick, d.lastContactTick) - d.firstContactTick) / tr()).toFixed(1) + 's';
  }
}

// speed widget + sparkline
const spark = $('spark'), sctx = spark.getContext('2d');
const shotHover = $('shotHover');
const visibleShots = [];
let pointer = null, hoveredShot = null;
let pressedMarker = null, markerInteractive = false;
function syncMarkerMouse() {
  const active = !O.edit && !!(hoveredShot || pressedMarker);
  if (active === markerInteractive) return;
  markerInteractive = active;
  spark.style.cursor = active ? 'pointer' : '';
  api.setInteractive(active);
}
function updateShotHover() {
  let nearest = null;
  if (pointer && visibleShots.length && !O.edit && !drag && !$('w-speed').classList.contains('hidden')) {
    const rect = spark.getBoundingClientRect();
    const x = (pointer.x - rect.left) * spark.clientWidth / rect.width;
    const y = (pointer.y - rect.top) * spark.clientHeight / rect.height;
    let distance = 12 * 12;
    for (const mark of visibleShots) {
      const squared = (mark.x - x) ** 2 + (mark.y - y) ** 2;
      if (squared <= distance) { distance = squared; nearest = mark; }
    }
  }
  if (!nearest) {
    if (hoveredShot) shotHover.hidden = true;
    hoveredShot = null;
    syncMarkerMouse();
    return;
  }
  const { x, y, shot, duelShot } = nearest;
  if (hoveredShot !== shot) {
    $('shotTitle').textContent = `${F.weapon(shot.weapon)} · Tick ${shot.tick}`;
    const outcome = shot.headshot ? 'Headshot' : shot.hit ? 'Hit' : 'Miss';
    const result = [outcome];
    if (duelShot?.damage > 0) result.push(`${duelShot.damage} damage`);
    if (shot.speed != null && shot.limit != null) {
      result.push(shot.speed <= shot.limit ? 'Within limit' : 'Moving shot');
      if (duelShot?.accurateForMs != null) result.push(`${duelShot.accurateForMs} ms within limit`);
    }
    $('shotResult').textContent = result.join(' · ');
    const speed = shot.speed == null ? 'Speed unknown' : `${Math.round(shot.speed)} u/s`;
    const limit = shot.limit == null ? 'limit unknown' : `limit ${Math.round(shot.limit)} u/s`;
    $('shotSpeed').textContent = speed + ' · ' + limit;
    hoveredShot = shot;
  }
  syncMarkerMouse();
  shotHover.hidden = false;
  shotHover.style.left = x + 'px'; shotHover.style.top = y + 'px';
  shotHover.classList.toggle('to-left', x > spark.clientWidth / 2);
  shotHover.classList.toggle('above', y > spark.clientHeight / 2);
}
// Electron forwards mouse movement even while clicks pass through to CS2.
spark.addEventListener('mousemove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  updateShotHover();
});
spark.addEventListener('mouseleave', () => { pointer = null; updateShotHover(); });
spark.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || O.edit) return;
  pointer = { x: event.clientX, y: event.clientY };
  updateShotHover();
  if (!hoveredShot) return;
  pressedMarker = { tick: hoveredShot.tick, analysis: O.analysis, x: event.clientX, y: event.clientY, id: event.pointerId };
  spark.setPointerCapture(event.pointerId);
});
spark.addEventListener('pointerup', (event) => {
  const mark = pressedMarker;
  if (!mark || mark.id !== event.pointerId) return;
  pressedMarker = null;
  syncMarkerMouse();
  if (mark.analysis === O.analysis && !O.edit && Math.hypot(event.clientX - mark.x, event.clientY - mark.y) <= 5) {
    api.gotoTick(mark.tick, false, true);
  }
});
spark.addEventListener('lostpointercapture', () => { pressedMarker = null; syncMarkerMouse(); });
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const COL = {};
// Give individual impacts two rows above the trace. Only combine the closest
// neighbours when neither row can fit all the labels at their impact positions.
function layoutImpacts(impacts, left, right) {
  const groups = impacts.map(({ x, damage, drop }) => ({ x, damage, drop, count: 1 }));
  while (groups.length) {
    const ends = [left - 4, left - 4];
    let fits = true;
    for (const g of groups) {
      const hits = g.count === 1 ? 'Hit' : g.count + ' hits';
      const loss = g.drop ? ' · ' + (g.count === 1 ? 'slowed ' : 'max slowdown ') + g.drop + ' u/s' : '';
      g.text = hits + ' −' + g.damage + ' HP' + loss;
      g.width = Math.ceil(sctx.measureText(g.text).width) + 10;
      g.left = Math.max(left, Math.min(g.x - g.width / 2, right - g.width));
      g.row = ends.findIndex(end => end + 4 <= g.left);
      if (g.row < 0) { fits = false; break; }
      ends[g.row] = g.left + g.width;
    }
    if (fits || groups.length === 1) return groups;
    let pair = 0;
    for (let i = 1; i < groups.length - 1; i++) {
      if (groups[i + 1].x - groups[i].x < groups[pair + 1].x - groups[pair].x) pair = i;
    }
    const a = groups[pair], b = groups[pair + 1];
    a.x = (a.x * a.count + b.x * b.count) / (a.count + b.count);
    a.count += b.count; a.damage += b.damage; a.drop = Math.max(a.drop, b.drop);
    groups.splice(pair + 1, 1);
  }
  return groups;
}
function renderSpeed(tick, st, cur) {
  const d = st.active;
  const max = 260;
  if (!cur) { $('spdVal').textContent = '–'; $('spdState').textContent = 'NO SAMPLE'; $('spdState').className = 'spd-state'; $('hudWeapon').textContent = $('hudLimit').textContent = $('spdOver').textContent = ''; $('gFill').style.width = $('gZone').style.width = '0'; $('gLimit').style.left = '-10px'; sctx.clearRect(0, 0, spark.width, spark.height); return; }
  const speed = displaySpeed(tick, cur);
  const sp = speed == null ? 0 : Math.round(speed);
  $('spdVal').textContent = cur.dead || cur.speed == null ? '–' : sp;
  if (cur.limit != null) O.lastLimit = cur.limit;
  const limit = cur.limit;
  // knife / grenade out: keep showing the last gun's green zone so it doesn't blink away
  const zoneLim = limit ?? (cur.dead ? null : O.lastLimit);
  $('gZone').style.width = zoneLim ? (zoneLim / max) * 100 + '%' : '0';
  $('gLimit').style.left = zoneLim ? (zoneLim / max) * 100 + '%' : '-10px';
  const fill = $('gFill');
  fill.style.width = Math.min(100, (sp / max) * 100) + '%';
  let state = 'mov', label = '✕ MOVING';
  if (cur.dead) { state = ''; label = 'DEAD'; }
  else if (cur.speed == null) { state = ''; label = 'UNKNOWN SPEED'; }
  else if (limit == null) { state = ''; label = 'NO GUN'; }
  else if (cur.point?.air) { state = 'mov'; label = '↑ IN AIR'; }
  else if (speed != null && speed <= limit) {
    state = 'acc'; label = '✔ WITHIN LIMIT';
    const before = speedAt(tick - 0.25 * tr(), d);
    if (before && before.limit && before.speed > before.limit * 1.6) { state = 'cs'; label = '✔ STOPPED'; }
  }
  $('hudWeapon').textContent = cur.weapon ? F.weapon(String(cur.weapon).replace(/^weapon_/, '')) : '–';
  $('hudLimit').textContent = limit ? `limit ${Math.round(limit)}` : '';
  const over = $('spdOver');
  if (cur.point?.air && limit) { over.textContent = 'Airborne'; over.className = 'spd-over'; }
  else if (limit && !cur.dead && speed != null) { const dv = Math.round(sp - limit); over.textContent = dv > 0 ? `${dv} over limit` : `${-dv} under limit`; over.className = 'spd-over ' + (dv > 0 ? 'mov' : 'acc'); }
  else { over.textContent = ''; over.className = 'spd-over'; }
  fill.className = 'g-fill ' + (state === 'cs' ? 'acc' : state);
  const se = $('spdState'); se.textContent = label; se.className = 'spd-state ' + state;

  // graph: last 4 s, always on (in and out of duels)
  if (!COL.ink) Object.assign(COL, { ink: css('--ink'), ink3: css('--ink-3'), zone: css('--zone'), edge: css('--zone-edge'), hit: css('--hit'), miss: css('--miss'), serious: css('--serious'), critical: css('--critical'), font: css('--font') });
  const dpr = window.devicePixelRatio || 1, W = spark.clientWidth, H = spark.clientHeight;
  if (spark.width !== Math.round(W * dpr) || spark.height !== Math.round(H * dpr)) { spark.width = Math.round(W * dpr); spark.height = Math.round(H * dpr); }
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sctx.clearRect(0, 0, W, H);
  const span = 4 * tr(), t1 = tick, t0 = t1 - span;
  const hurts = (O.analysis.hurtMarks || []).filter(h => h.tick >= t0 + 1 && h.tick <= t1);
  const m = { l: 30, r: 6, t: hurts.length ? 39 : 8, b: 16 };
  const X = (t) => m.l + ((t - t0) / span) * (W - m.l - m.r), Y = (v) => H - m.b - (Math.min(v, max) / max) * (H - m.t - m.b);
  // speed grid
  sctx.font = '600 10px ' + COL.font; sctx.textAlign = 'right'; sctx.fillStyle = COL.ink3;
  for (const v of [0, 100, 200]) { sctx.fillText(v, m.l - 5, Y(v) + 3); sctx.fillStyle = 'rgba(255,255,255,.06)'; sctx.fillRect(m.l, Y(v), W - m.l - m.r, 1); sctx.fillStyle = COL.ink3; }
  // one sample per tick, from the same function the shot markers use, so they sit on the line
  const at = (t) => speedNow(t);
  const pts = [];
  // a knife, grenade or bomb has no limit: carry the last gun's limit so the green zone stays continuous
  let carry = null;
  for (let t = Math.floor(t0) - 1; t >= Math.floor(t0) - 30 * tr() && carry == null; t -= 4) { const p = at(t); if (p && p.limit != null) carry = p.limit; }
  if (carry == null) carry = O.lastLimit ?? null;
  for (let t = Math.ceil(t0); t <= t1; t++) {
    const p = at(t); if (!p || p.dead || p.speed == null) continue;
    if (p.limit != null) carry = p.limit;
    pts.push([t, p.speed, carry]);
  }
  if (pts.length) {
    sctx.fillStyle = COL.zone;
    sctx.beginPath(); sctx.moveTo(X(pts[0][0]), Y(0));
    for (const p of pts) sctx.lineTo(X(p[0]), Y(p[2] || 0));
    sctx.lineTo(X(pts[pts.length - 1][0]), Y(0)); sctx.fill();
    const stroke = sctx.createLinearGradient(0, Y(max), 0, Y(0));
    stroke.addColorStop(0, '#ff624e');
    stroke.addColorStop(0.45, '#ffc364');
    stroke.addColorStop(0.8, '#f4f4ef');
    sctx.strokeStyle = stroke; sctx.lineWidth = 2; sctx.lineJoin = 'round';
    sctx.beginPath();
    pts.forEach((p, i) => (i && pts[i - 1][0] === p[0] - 1 ? sctx.lineTo(X(p[0]), Y(p[1])) : sctx.moveTo(X(p[0]), Y(p[1]))));
    if (t1 > Math.floor(t1) && pts[pts.length - 1][0] === Math.floor(t1) && speed != null && !cur.dead) sctx.lineTo(X(t1), Y(speed));
    sctx.stroke();
  }
  const lim = pts.length ? pts[pts.length - 1][2] : null;
  if (lim) { sctx.setLineDash([5, 4]); sctx.strokeStyle = COL.edge; sctx.lineWidth = 1.2; sctx.beginPath(); sctx.moveTo(m.l, Y(lim)); sctx.lineTo(W - m.r, Y(lim)); sctx.stroke(); sctx.setLineDash([]); }
  // tick axis
  sctx.fillStyle = COL.ink3; sctx.font = '600 10px ' + COL.font;
  sctx.textAlign = 'center';
  for (let t = Math.ceil(t0 / tr()) * tr(); t <= t1; t += tr()) sctx.fillText(t, X(t), H - 3);
  // hits taken: ▼ at the hit, and when the bullet slowed the player (tagging) the speed
  // lost is shaded red between the speed before the hit and the line, until it recovers
  const impacts = [];
  for (const hm of hurts) {
    const before = at(hm.tick - 1); if (!before || before.dead || before.speed == null) continue;
    const v0 = before.speed, x = X(hm.tick);
    let tMin = hm.tick, vMin = Infinity;
    const lookEnd = Math.min(t1, hm.tick + Math.round(0.4 * tr()));
    for (let t = hm.tick; t <= lookEnd; t++) { const p = at(t); if (p && !p.dead && p.speed != null && p.speed < vMin) { vMin = p.speed; tMin = t; } }
    const drop = vMin === Infinity ? 0 : Math.round(v0 - vMin);
    const slowed = v0 >= 40 && drop >= 25;
    sctx.strokeStyle = COL.critical; sctx.globalAlpha = 0.55; sctx.lineWidth = 1; sctx.setLineDash([3, 3]);
    sctx.beginPath(); sctx.moveTo(Math.round(x) + 0.5, m.t + 6); sctx.lineTo(Math.round(x) + 0.5, Y(0)); sctx.stroke(); sctx.setLineDash([]); sctx.globalAlpha = 1;
    if (slowed) {
      let tEnd = tMin;
      const recEnd = Math.min(t1, hm.tick + Math.round(0.8 * tr()));
      while (tEnd < recEnd) { const p = at(tEnd + 1); if (!p || p.dead || p.speed == null || p.speed >= v0 - 5) break; tEnd++; }
      sctx.beginPath(); sctx.moveTo(x, Y(v0));
      for (let t = hm.tick; t <= tEnd; t++) { const p = at(t); if (p && !p.dead && p.speed != null) sctx.lineTo(X(t), Y(p.speed)); }
      sctx.lineTo(X(tEnd), Y(v0)); sctx.closePath();
      sctx.fillStyle = 'rgba(229,72,77,.30)'; sctx.fill();
      sctx.strokeStyle = COL.critical; sctx.lineWidth = 1.5; sctx.beginPath(); sctx.moveTo(x, Y(v0)); sctx.lineTo(X(tEnd), Y(v0)); sctx.stroke();
    }
    sctx.fillStyle = COL.critical; sctx.beginPath(); sctx.moveTo(x - 4, m.t); sctx.lineTo(x + 4, m.t); sctx.lineTo(x, m.t + 6); sctx.closePath(); sctx.fill();
    impacts.push({ x, damage: hm.dmg, drop: slowed ? drop : 0 });
  }
  sctx.font = '700 12px ' + COL.font; sctx.textAlign = 'left';
  const labels = layoutImpacts(impacts, m.l, W - m.r);
  for (const label of labels) {
    const y = label.row * 18;
    sctx.strokeStyle = '#d8918b'; sctx.lineWidth = 1;
    sctx.beginPath(); sctx.moveTo(label.x, y + 16); sctx.lineTo(label.x, m.t); sctx.stroke();
  }
  for (const label of labels) {
    const y = label.row * 18;
    sctx.fillStyle = '#291b20'; sctx.fillRect(label.left, y, label.width, 16);
    sctx.fillStyle = '#ffd8d2'; sctx.fillText(label.text, label.left + 5, y + 12);
  }
  // every shot of the match in the window: ● accurate / ✕ moving, blue hit / grey miss.
  // Placed at the line's value at that tick (no guide line or text label: kept clean).
  const duelShot = new Map();
  for (const du of O.analysis.duels) if (du.endTick >= t0 && du.startTick <= t1) for (const x of du.shots) duelShot.set(x.tick, x);
  let last = null;
  for (const f of O.analysis.fireMarks || []) {
    if (f.tick < t0 || f.tick > t1) continue;
    const ds = duelShot.get(f.tick);
    const known = f.speed != null && f.limit != null;
    const x = X(f.tick), y = known ? Y(f.speed) : m.t + 6;
    visibleShots.push({ x, y, shot: f, duelShot: ds });
    if (f.speed == null || f.limit == null) {
      sctx.textAlign = 'center'; sctx.fillStyle = COL.ink; sctx.fillText('?', x, y + 4);
      continue;
    }
    const accurate = ds ? ds.accurate : f.speed <= f.limit;
    const col = f.hit ? COL.hit : COL.miss;
    // marker size: ~20% smaller than before (dot r 4, X arm 3.6)
    sctx.beginPath(); sctx.arc(x, y, 6, 0, Math.PI * 2); sctx.fillStyle = 'rgba(11,14,20,.92)'; sctx.fill();
    if (accurate) { sctx.beginPath(); sctx.arc(x, y, 4, 0, Math.PI * 2); sctx.fillStyle = col; sctx.fill(); }
    else { sctx.strokeStyle = col; sctx.lineWidth = 2.2; sctx.lineCap = 'round'; sctx.beginPath(); sctx.moveTo(x - 3.6, y - 3.6); sctx.lineTo(x + 3.6, y + 3.6); sctx.moveTo(x + 3.6, y - 3.6); sctx.lineTo(x - 3.6, y + 3.6); sctx.stroke(); }
    if (f.headshot) { sctx.beginPath(); sctx.arc(x, y, 6.5, 0, Math.PI * 2); sctx.strokeStyle = COL.hit; sctx.lineWidth = 1.3; sctx.stroke(); }
    last = { x, y, accurate, ds, speed: f.speed, limit: f.limit };
  }
  if (last) {
    const t = last.accurate ? (last.ds && last.ds.accurateForMs != null ? `+${last.ds.accurateForMs} ms` : '') : `+${Math.round(last.speed - (last.limit || 0))} u/s over`;
    if (t) { sctx.font = '800 11px ' + COL.font; sctx.fillStyle = last.accurate ? COL.edge : COL.serious; const right = last.x > W - 110; sctx.textAlign = right ? 'right' : 'left'; sctx.fillText(t, last.x + (right ? -9 : 9), Math.max(m.t + 4, last.y - 8)); }
  }
}

// Discrete key state follows the current integer demo tick.
const BTN = { M1: 1, JUMP: 2, DUCK: 4, W: 8, S: 16, A: 512, D: 1024, M2: 2048, WALK: 65536 };
const keycaps = Array.from($('keys').querySelectorAll('kbd'));
let lastButtons;
function renderKeys(point) {
  const mask = point?.buttons == null ? null : Number(point.buttons);
  if (mask === lastButtons) return;
  lastButtons = mask;
  for (const key of keycaps) key.classList.toggle('on', mask != null && (mask & BTN[key.dataset.k]) !== 0);
  $('keys').classList.toggle('off', mask == null);
  $('keysNote').textContent = mask == null ? 'Inputs unavailable' : '';
}

// playback controls: the overlay is click-through, so take the mouse only while it is over the bar
const pb = $('pb');
if (!$('optionsButton')) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'pause-fallback';
  toggle.title = toggle.ariaLabel = 'Pause or resume playback';
  toggle.textContent = '⏯';
  toggle.onclick = () => api.demoCmd({ type: 'toggle' });
  pb.appendChild(toggle);
}
pb.addEventListener('mouseenter', () => api.setInteractive(true));
pb.addEventListener('mouseleave', () => api.setInteractive(false));
pb.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.seek) api.seek(+b.dataset.seek);
  else if (b.dataset.step) api.step(+b.dataset.step);
  else if ('toggle' in b.dataset) api.demoCmd({ type: 'toggle' });
});

const options = $('hudOptions');
const optionsButton = $('optionsButton');
if (typeof api.addBookmark === 'function') {
  const button = document.createElement('button');
  button.id = 'menuBookmark';
  button.textContent = 'Bookmark this moment';
  const notice = document.createElement('span');
  notice.id = 'menuNotice';
  notice.setAttribute('role', 'status');
  $('menuLayout').before(button, notice);
  button.onclick = async event => {
    event.stopPropagation();
    const result = await api.addBookmark();
    notice.textContent = result.ok ? 'Bookmark saved' : result.error;
  };
}
function showOptions(open) {
  $('optionsPanel').hidden = !open;
  optionsButton.setAttribute('aria-expanded', String(open));
  if (!open) return;
  $('menuLayout').textContent = O.edit ? 'Finish moving panels' : 'Move panels';
  $('menuPlayback').textContent = O.sync?.rate === 0 ? 'Resume playback' : 'Pause playback';
  for (const button of $('optionsPanel').querySelectorAll('[data-panel]')) {
    button.setAttribute('aria-checked', String(O.settings?.widgets[button.dataset.panel]?.visible !== false));
  }
}
options.addEventListener('mouseenter', () => api.setInteractive(true));
options.addEventListener('mouseleave', () => { showOptions(false); api.setInteractive(false); });
optionsButton.addEventListener('click', () => showOptions($('optionsPanel').hidden));
options.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { showOptions(false); optionsButton.focus(); }
});
$('optionsPanel').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  showOptions(false);
  if (button.id === 'menuLayout') api.setOverlayEdit(!O.edit);
  else if (button.id === 'menuReset') api.resetOverlayLayout();
  else if (button.id === 'menuPlayback') api.demoCmd({ type: 'toggle' });
  else if (button.dataset.panel) {
    const key = button.dataset.panel;
    api.setSettings({ widgets: { [key]: { visible: O.settings.widgets[key].visible === false } } });
  }
});

function renderSummary() {
  const el = $('sumBody');
  if (!O.analysis) { el.innerHTML = '<div class="dim">Select a player in COPE.</div>'; return; }
  const s = O.analysis.summary;
  el.innerHTML = `<div class="s-name">${F.esc(O.analysis.player.name)}</div><div class="s-sub">${s.duels} duels this match</div>
    <div class="s-row"><span>Duels W–L–T</span><b>${s.won}–${s.lost}–${s.traded}</b></div>
    <div class="s-row"><span>Win rate</span><b>${F.pct(s.winRate)}</b></div>
    <div class="s-row"><span>Accuracy</span><b>${F.pct(s.accuracy)}</b></div>
    <div class="s-row"><span>Headshot %</span><b>${F.pct(s.hsRate)}</b></div>
    <div class="s-row"><span>First-shot acc.</span><b>${F.pct(s.firstShotAccuracy)}</b></div>
    <div class="s-sep"></div>
    <div class="s-row"><span>Shots at accurate spd</span><b>${F.pct(s.accurateShotPct)}</b></div>
    <div class="s-row"><span>Opposite-key rate</span><b>${F.pct(s.counterStrafeRate)}</b></div>
    <div class="s-row"><span>Bullets fired running</span><b>${F.pct(s.cope && s.cope.all.inaccuratePct)}</b></div>
    <div class="s-row"><span>1st bullet running</span><b>${F.pct(s.cope && s.cope.all.firstShotInaccuratePct)}</b></div>
    <div class="s-row"><span>Still before shot</span><b>${F.ms(s.cope && s.cope.all.medianStillMs)}</b></div>
    <div class="s-row"><span>Median TTK</span><b>${F.ms(s.medianTimeToKillMs)}</b></div>`;
}

let lastFrameTick, lastFrameAnalysis, lastFrameSync, lastLoading, lastNoTarget;
function renderFrame() {
  const tick = nowTick();
  const connectionChanged = O.sync?.netcon !== lastFrameSync?.netcon;
  if (O.sync !== lastFrameSync || O.analysis !== lastFrameAnalysis || O.loading !== lastLoading) renderChip(tick);
  lastFrameSync = O.sync;
  if (!connectionChanged && tick === lastFrameTick && O.analysis === lastFrameAnalysis && O.loading === lastLoading && lastNoTarget === O.sync?.noCameraTarget) return;
  lastNoTarget = O.sync?.noCameraTarget;
  lastLoading = O.loading;
  lastFrameTick = tick; lastFrameAnalysis = O.analysis;
  visibleShots.length = 0;
  if (tick != null && O.analysis && !O.loading && !O.sync?.noCameraTarget) {
    const speedVisible = !$('w-speed').classList.contains('hidden');
    const keysVisible = !$('w-keys').classList.contains('hidden');
    const duelVisible = !$('w-duel').classList.contains('hidden');
    const st = speedVisible || duelVisible ? duelState(tick) : null;
    const cur = speedVisible || keysVisible ? speedNow(tick) : null;
    if (duelVisible) renderDuel(tick, st);
    if (speedVisible) renderSpeed(tick, st, cur);
    if (keysVisible) renderKeys(cur?.point);
  } else {
    O.lastKey = null;
    upcoming.render(null, null);
    $('duelBody').textContent = O.sync?.awaitingSeek ? 'Waiting for the seek…' : 'Waiting for playback…';
  }
  for (const id of ['w-speed', 'w-keys']) $(id).style.visibility = tick == null || O.loading || O.sync?.noCameraTarget || !O.analysis ? 'hidden' : '';
  positionMenu();
  updateShotHover();
}
window.addEventListener('resize', () => { lastFrameTick = undefined; applySettings(); });
requestAnimationFrame(function frame() {
  renderFrame();
  requestAnimationFrame(frame);
});
