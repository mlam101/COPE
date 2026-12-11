'use strict';
/* global window, document, F, requestAnimationFrame, getComputedStyle, api */
// `api` is window.api from preload (contextBridge). Don't redeclare it: the bridge property is non-configurable, so `const api` here is a SyntaxError in Electron.
const $ = (id) => document.getElementById(id);

const O = { header: null, analysis: null, sync: null, settings: null, density: 0, edit: false, lastKey: null };
const AFTERGLOW_SEC = 3;
const HUD_BOTTOM = 240; // default gap under the movement HUD (px)

api.getState().then((st) => {
  O.settings = st.settings; O.header = st.header; O.analysis = st.analysis; O.sync = st.sync;
  applySettings(); renderSummary();
});
api.on('demo:loaded', (h) => { O.header = h; O.analysis = null; renderSummary(); });
api.on('analysis', (a) => { O.analysis = a; O.lastKey = null; renderSummary(); });
api.on('sync', (s) => { O.sync = s; });
api.on('settings', (s) => { O.settings = s; applySettings(); });
api.on('overlay:edit', (on) => { O.edit = on; document.body.classList.toggle('edit', on); applyDensity(); });
api.on('overlay:cycle', () => { O.density = (O.density + 1) % 3; applyDensity(); });

// ------------------------------------------------------------------ layout
function applySettings() {
  const s = O.settings; if (!s) return;
  const root = $('root');
  root.style.transform = `scale(${s.overlayScale || 1})`;
  root.style.width = 100 / (s.overlayScale || 1) + 'vw'; root.style.height = 100 / (s.overlayScale || 1) + 'vh';
  root.style.opacity = s.overlayOpacity ?? 0.95;
  const W = window.innerWidth / (s.overlayScale || 1);
  const H = window.innerHeight / (s.overlayScale || 1);
  for (const [key, pos] of Object.entries(s.widgets || {})) {
    const el = document.querySelector(`[data-key="${key}"]`);
    if (!el) continue;
    const w = el.offsetWidth || 300, h = el.offsetHeight || 40;
    // defaults: movement HUD centred, HUD_BOTTOM px above the bottom edge; keys bottom-right, level with it; chip top-left
    const hud = document.getElementById('w-speed');
    const hudY = H - (hud.offsetHeight || 280) - HUD_BOTTOM;
    let x = pos.x ?? (key === 'speed' ? (W - w) / 2 : key === 'chip' ? 10 : W - w - 24);
    let y = pos.y ?? (key === 'speed' ? hudY : key === 'keys' ? hudY + (hud.offsetHeight || 280) - (el.offsetHeight || 200) : key === 'chip' ? 10 : H - 170);
    // keep at least part of every box on screen (a saved spot from a bigger monitor)
    x = Math.max(-w + 60, Math.min(W - 60, x)); y = Math.max(0, Math.min(H - Math.min(h, 40), y));
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }
  applyDensity();
}

function applyDensity() {
  // 0 = everything, 1 = duel + speed only, 2 = chip only
  const vis = { duel: O.density < 2, speed: O.density < 2, keys: O.density < 2, summary: O.density === 0 };
  lastFrameTick = undefined;
  for (const el of document.querySelectorAll('.w')) {
    const k = el.dataset.key;
    const userOn = !O.settings || !O.settings.widgets[k] || O.settings.widgets[k].visible !== false;
    el.classList.toggle('hidden', !O.edit && !(vis[k] && userOn));
  }
  $('w-duel').classList.toggle('compact', O.density === 1);
}

// Moving boxes: every box (and the status chip) has a ⠿ handle, so it can be dragged at
// any time. The overlay stays click-through except while the mouse is over a handle.
// In edit mode (Ctrl+Shift+E) the whole box drags. Double-click a handle, or
// "Reset to default" in edit mode, to put boxes back.
for (const el of document.querySelectorAll('[data-key]')) {
  const h = document.createElement('div');
  h.className = 'w-handle'; h.textContent = '⠿'; h.title = 'Drag to move · double-click for the default spot';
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
  w.setPointerCapture(e.pointerId);
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.moved = true;
  drag.w.style.left = Math.round(e.clientX / drag.sc - drag.dx) + 'px';
  drag.w.style.top = Math.round(e.clientY / drag.sc - drag.dy) + 'px';
});
function endDrag(e) {
  if (!drag) return;
  const { w, moved } = drag;
  drag = null;
  w.classList.remove('dragging');
  if (moved) api.setSettings({ widgets: { [w.dataset.key]: { x: w.offsetLeft, y: w.offsetTop } } });
  // give the mouse back to CS2 unless it is still on a handle
  const over = e && document.elementFromPoint(e.clientX, e.clientY);
  if (!O.edit && !(over && over.closest('.w-handle'))) api.setInteractive(false);
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ------------------------------------------------------------------ clock
function tr() { return (O.analysis && O.analysis.tickrate) || (O.header && O.header.meta.tickrate) || 64; }
// Ease sub-tick corrections over successive display frames. A pause or seek
// always takes effect at its confirmed position.
let presentation = null;
function projectedTick(view, now) {
  const age = Math.max(0, now - view.start);
  const remaining = Math.max(0, 1 - age / view.duration);
  return view.tick + age * view.ticksPerMs + remaining * view.correction;
}
function nowTick() {
  const s = O.sync;
  if (s?.anchorTick == null) { presentation = null; return null; }
  const now = performance.timeOrigin + performance.now();
  if (presentation?.sync !== s) {
    const ticksPerMs = s.rate * tr() / 1000;
    const tick = s.anchorTick + (now - s.anchorTime) * ticksPerMs + (s.offsetTicks || 0);
    let correction = 0;
    if (ticksPerMs > 0 && presentation?.ticksPerMs > 0 &&
        presentation.sync.generation === s.generation && presentation.sync.offsetTicks === s.offsetTicks) {
      const error = projectedTick(presentation, now) - tick;
      if (Math.abs(error) <= 2) correction = error;
    }
    const duration = ticksPerMs ? Math.max(160, 2 * Math.abs(correction) / ticksPerMs) : 1;
    presentation = { sync: s, start: now, tick, ticksPerMs, duration, correction };
  }
  return projectedTick(presentation, now);
}

function roundAt(tick) {
  if (!O.header) return null;
  let r = null;
  for (const rd of O.header.rounds) if (rd.startTick <= tick) r = rd; else break;
  return r;
}

// speed at a tick: duel trace (every tick) when available, otherwise the always-on timeline
// (every 2 ticks, interpolated). `point` carries the key / stance data for the key panel.
function speedAt(tick, duel) {
  const t = Math.round(tick);
  if (duel && duel.speedTrace.length) {
    const p = duel.speedTrace[t - duel.speedTrace[0].tick];
    if (p && p.tick === t) return { speed: p.speed, limit: p.limit, weapon: duel.weapon, point: p };
  }
  const tl = O.analysis && O.analysis.timeline;
  if (!tl || !tl.length || t < tl[0][0]) return null;
  let lo = 0, hi = tl.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tl[m][0] <= t) lo = m; else hi = m - 1; }
  const row = tl[lo], nx = tl[lo + 1];
  if (!row[2]) return { speed: 0, limit: null, dead: true, weapon: row[3] };
  let speed = row[1];
  if (nx && nx[2] && nx[0] > row[0]) speed += ((nx[1] - row[1]) * (t - row[0])) / (nx[0] - row[0]);
  return { speed, limit: limitFor(row[3], row[4]), weapon: row[3],
    point: { lat: row[5] || 0, crouch: !!row[6], air: !!row[7], walk: !!row[8], buttons: row[9] ?? null } };
}
const speedNow = (t) => speedAt(t, traceDuelAt(t));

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

// The duel card goes live CARD_LEAD_SEC before first contact; the duel's per-tick data
// (startTick, several seconds earlier) feeds the graph and keys from further back.
const CARD_LEAD_SEC = 2;
function duelState(tick) {
  const ds = (O.analysis && O.analysis.duels) || [];
  let active = null, recent = null, next = null;
  for (const d of ds) {
    const cardStart = Math.max(d.startTick, d.firstContactTick - CARD_LEAD_SEC * tr());
    if (tick >= cardStart && tick <= d.endTick) active = d;
    else if (tick > d.endTick && tick <= d.endTick + AFTERGLOW_SEC * tr()) recent = d;
    else if (cardStart > tick && !next) next = d;
  }
  return { active, recent, next };
}
function traceDuelAt(tick) {
  for (const d of (O.analysis && O.analysis.duels) || []) if (tick >= d.startTick && tick <= d.endTick) return d;
  return null;
}

// ------------------------------------------------------------------ render
function renderChip(tick) {
  const s = O.sync, chip = $('chip');
  let text, cls = '';
  if (!O.header) text = 'No demo loaded in DuelLens';
  else if (!O.analysis) text = 'Pick a player in DuelLens';
  else if (s?.awaitingSeek) text = 'Waiting for CS2 to confirm the seek';
  else if (s?.netcon && tick == null) text = 'Waiting for the selected demo in CS2';
  else if (!s || (!s.netcon && (s.gsiAge == null || s.gsiAge > 3000))) {
    if (tick != null) { text = `Following ${O.analysis.player.name} · manual sync`; cls = 'warn'; }
    else text = 'Waiting for CS2 · start the demo';
  } else {
    const r = roundAt(tick);
    text = `${O.analysis.player.name} · R${r ? r.index + 1 : '?'} · ${s.rate === 0 ? 'paused' : s.rate + '×'}${s.offsetTicks ? ` · ${s.offsetTicks > 0 ? '+' : ''}${(s.offsetTicks / tr()).toFixed(2)}s` : ''}`;
    cls = 'live';
  }
  chip.className = 'chip ' + cls;
  $('chipText').innerHTML = `<span class="brand">DuelLens</span> ${F.esc(text)}`;
}

function renderDuel(tick, st) {
  const body = $('duelBody');
  const d = st.active || st.recent;
  if (!d) {
    O.lastKey = null;
    if (st.next) {
      const sec = (st.next.firstContactTick - tick) / tr();
      const sameRound = roundAt(tick) && roundAt(tick).index === st.next.roundIndex;
      body.innerHTML = `<div class="d-head"><span class="d-title">Next duel</span><span class="dim">#${st.next.id} · R${st.next.round}</span></div>
        <div class="d-next">vs <b>${F.esc(st.next.enemyName)}</b> · ${F.weapon(st.next.weapon)} ${sameRound ? `in <b>${Math.max(0, sec).toFixed(1)}s</b>` : `in round ${st.next.round}`}</div>`;
    } else body.innerHTML = '<div class="d-idle">No more duels for this player.</div>';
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
    <div class="shots">${shown.map((s) => s.accurate ? `<i class="shot ${s.hit ? 'hit' : 'miss'}${s.headshot ? ' hs' : ''}${s.taggedSlowdown ? ' tag' : ''}" title="${s.tick} · ${Math.round(s.speed)} u/s"></i>` : `<i class="shot x ${s.hit ? 'hit' : 'miss'}" title="${s.tick} · ${Math.round(s.speed)} u/s">✕</i>`).join('') || '<span class="dim">no shots yet</span>'}</div>
    <div class="d-stats">
      <div class="st"><span>Hits</span><b>${hits}/${shown.length}</b></div>
      <div class="st"><span>Accuracy</span><b>${shown.length ? Math.round((hits / shown.length) * 100) + '%' : '–'}</b></div>
      <div class="st"><span>1st shot spd</span><b class="${fsShown ? (s0.accurate ? 'good' : 'bad') : ''}">${fsShown ? Math.round(s0.speed) : '–'}</b></div>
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
function renderSpeed(tick, st) {
  const d = st.active;
  const cur = speedNow(tick);
  const max = 260;
  if (!cur) { $('spdVal').textContent = '–'; $('spdState').textContent = '–'; $('spdState').className = 'spd-state'; return; }
  const sp = Math.round(cur.speed);
  $('spdVal').textContent = cur.dead ? '–' : sp;
  const limit = cur.limit;
  $('gZone').style.width = limit ? (limit / max) * 100 + '%' : '0';
  $('gLimit').style.left = limit ? (limit / max) * 100 + '%' : '-10px';
  const fill = $('gFill');
  fill.style.width = Math.min(100, (sp / max) * 100) + '%';
  let state = 'mov', label = '✕ MOVING';
  if (cur.dead) { state = ''; label = 'DEAD'; }
  else if (limit == null) { state = ''; label = 'NO GUN'; }
  else if (sp <= limit) {
    state = 'acc'; label = '✔ ACCURATE';
    const before = speedAt(tick - 0.25 * tr(), d);
    if (before && before.limit && before.speed > before.limit * 1.6) { state = 'cs'; label = '✔ STOPPED'; }
  }
  $('hudWeapon').textContent = cur.weapon ? F.weapon(String(cur.weapon).replace(/^weapon_/, '')) : '–';
  $('hudLimit').textContent = limit ? `limit ${Math.round(limit)}` : '';
  const over = $('spdOver');
  if (limit && !cur.dead) { const dv = Math.round(sp - limit); over.textContent = dv > 0 ? `${dv} over limit` : `${-dv} under limit`; over.className = 'spd-over ' + (dv > 0 ? 'mov' : 'acc'); }
  else { over.textContent = ''; over.className = 'spd-over'; }
  renderKeys(tick, d, cur);
  fill.className = 'g-fill ' + (state === 'cs' ? 'acc' : state);
  const se = $('spdState'); se.textContent = label; se.className = 'spd-state ' + state;

  // graph: last 4 s, always on (in and out of duels)
  if (!COL.ink) Object.assign(COL, { ink: css('--ink'), ink3: css('--ink-3'), zone: css('--zone'), edge: css('--zone-edge'), hit: css('--hit'), miss: css('--miss'), serious: css('--serious'), critical: css('--critical'), font: css('--font') });
  const dpr = window.devicePixelRatio || 1, W = spark.clientWidth, H = spark.clientHeight;
  if (spark.width !== Math.round(W * dpr) || spark.height !== Math.round(H * dpr)) { spark.width = Math.round(W * dpr); spark.height = Math.round(H * dpr); }
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sctx.clearRect(0, 0, W, H);
  const m = { l: 30, r: 6, t: 8, b: 16 };
  const span = 4 * tr(), t1 = Math.round(tick), t0 = t1 - span;
  const X = (t) => m.l + ((t - t0) / span) * (W - m.l - m.r), Y = (v) => H - m.b - (Math.min(v, max) / max) * (H - m.t - m.b);
  // speed grid
  sctx.font = '600 10px ' + COL.font; sctx.textAlign = 'right'; sctx.fillStyle = COL.ink3;
  for (const v of [0, 100, 200]) { sctx.fillText(v, m.l - 5, Y(v) + 3); sctx.fillStyle = 'rgba(255,255,255,.06)'; sctx.fillRect(m.l, Y(v), W - m.l - m.r, 1); sctx.fillStyle = COL.ink3; }
  // one sample per tick, from the same function the shot markers use, so they sit on the line
  const at = (t) => speedNow(t);
  const pts = [];
  for (let t = t0; t <= t1; t++) { const p = at(t); if (p) pts.push([t, p.dead ? 0 : p.speed, p.limit]); }
  if (pts.length) {
    sctx.fillStyle = COL.zone;
    sctx.beginPath(); sctx.moveTo(X(pts[0][0]), Y(0));
    for (const p of pts) sctx.lineTo(X(p[0]), Y(p[2] || 0));
    sctx.lineTo(X(pts[pts.length - 1][0]), Y(0)); sctx.fill();
    sctx.strokeStyle = COL.ink; sctx.lineWidth = 2; sctx.lineJoin = 'round';
    sctx.beginPath();
    pts.forEach((p, i) => (i ? sctx.lineTo(X(p[0]), Y(p[1])) : sctx.moveTo(X(p[0]), Y(p[1]))));
    sctx.stroke();
  }
  const lim = pts.length ? pts[pts.length - 1][2] : null;
  if (lim) { sctx.setLineDash([5, 4]); sctx.strokeStyle = COL.edge; sctx.lineWidth = 1.2; sctx.beginPath(); sctx.moveTo(m.l, Y(lim)); sctx.lineTo(W - m.r, Y(lim)); sctx.stroke(); sctx.setLineDash([]); }
  // tick axis
  sctx.fillStyle = COL.ink3; sctx.font = '600 10px ' + COL.font;
  for (let k = 0; k <= 4; k++) { const t = t0 + (span * k) / 4; sctx.textAlign = k === 0 ? 'left' : k === 4 ? 'right' : 'center'; sctx.fillText(Math.round(t), X(t), H - 3); }
  // hits taken: ▼ at the hit, and when the bullet slowed the player (tagging) the speed
  // lost is shaded red between the speed before the hit and the line, until it recovers
  for (const hm of O.analysis.hurtMarks || []) {
    if (hm.tick < t0 + 1 || hm.tick > t1) continue;
    const before = at(hm.tick - 1); if (!before || before.dead) continue;
    const v0 = before.speed, x = X(hm.tick);
    let tMin = hm.tick, vMin = Infinity;
    const lookEnd = Math.min(t1, hm.tick + Math.round(0.4 * tr()));
    for (let t = hm.tick; t <= lookEnd; t++) { const p = at(t); if (p && !p.dead && p.speed < vMin) { vMin = p.speed; tMin = t; } }
    const drop = vMin === Infinity ? 0 : Math.round(v0 - vMin);
    const slowed = v0 >= 40 && drop >= 25;
    sctx.strokeStyle = COL.critical; sctx.globalAlpha = 0.55; sctx.lineWidth = 1; sctx.setLineDash([3, 3]);
    sctx.beginPath(); sctx.moveTo(Math.round(x) + 0.5, m.t + 6); sctx.lineTo(Math.round(x) + 0.5, Y(0)); sctx.stroke(); sctx.setLineDash([]); sctx.globalAlpha = 1;
    if (slowed) {
      let tEnd = tMin;
      const recEnd = Math.min(t1, hm.tick + Math.round(0.8 * tr()));
      while (tEnd < recEnd) { const p = at(tEnd + 1); if (!p || p.dead || p.speed >= v0 - 5) break; tEnd++; }
      sctx.beginPath(); sctx.moveTo(x, Y(v0));
      for (let t = hm.tick; t <= tEnd; t++) { const p = at(t); if (p) sctx.lineTo(X(t), Y(p.dead ? 0 : p.speed)); }
      sctx.lineTo(X(tEnd), Y(v0)); sctx.closePath();
      sctx.fillStyle = 'rgba(229,72,77,.30)'; sctx.fill();
      sctx.strokeStyle = COL.critical; sctx.lineWidth = 1.5; sctx.beginPath(); sctx.moveTo(x, Y(v0)); sctx.lineTo(X(tEnd), Y(v0)); sctx.stroke();
    }
    sctx.fillStyle = COL.critical; sctx.beginPath(); sctx.moveTo(x - 4, m.t); sctx.lineTo(x + 4, m.t); sctx.lineTo(x, m.t + 6); sctx.closePath(); sctx.fill();
    sctx.font = '800 10px ' + COL.font; const right = x > W - 90; sctx.textAlign = right ? 'right' : 'left';
    sctx.fillText(slowed ? `hit −${hm.dmg} · slowed ${drop} u/s` : `hit −${hm.dmg}`, x + (right ? -7 : 7), m.t + 7);
  }
  // every shot of the match in the window: ● accurate / ✕ moving, blue hit / grey miss.
  // Placed at the line's value at that tick; a thin guide drops to the tick axis.
  const duelShot = new Map();
  for (const du of O.analysis.duels) if (du.endTick >= t0 && du.startTick <= t1) for (const x of du.shots) duelShot.set(x.tick, x);
  let last = null;
  for (const f of O.analysis.fireMarks || []) {
    if (f.tick < t0 || f.tick > t1) continue;
    const p = at(f.tick); if (!p) continue;
    const ds = duelShot.get(f.tick);
    const accurate = ds ? ds.accurate : p.limit != null && p.speed <= p.limit;
    const x = X(f.tick), y = Y(p.speed), col = f.hit ? COL.hit : COL.miss;
    visibleShots.push({ x, y, shot: { ...p, ...f }, duelShot: ds });
    // marker size: ~20% smaller than before (dot r 4, X arm 3.6)
    sctx.fillStyle = 'rgba(255,255,255,.18)'; sctx.fillRect(Math.round(x) - 0.5, y + 6, 1, Math.max(0, Y(0) - y - 6));
    sctx.beginPath(); sctx.arc(x, y, 6, 0, Math.PI * 2); sctx.fillStyle = 'rgba(11,14,20,.92)'; sctx.fill();
    if (accurate) { sctx.beginPath(); sctx.arc(x, y, 4, 0, Math.PI * 2); sctx.fillStyle = col; sctx.fill(); }
    else { sctx.strokeStyle = col; sctx.lineWidth = 2.2; sctx.lineCap = 'round'; sctx.beginPath(); sctx.moveTo(x - 3.6, y - 3.6); sctx.lineTo(x + 3.6, y + 3.6); sctx.moveTo(x + 3.6, y - 3.6); sctx.lineTo(x - 3.6, y + 3.6); sctx.stroke(); }
    if (f.headshot) { sctx.beginPath(); sctx.arc(x, y, 6.5, 0, Math.PI * 2); sctx.strokeStyle = COL.hit; sctx.lineWidth = 1.3; sctx.stroke(); }
    last = { x, y, accurate, ds, p };
  }
  if (last) {
    const t = last.accurate ? (last.ds && last.ds.accurateForMs != null ? `+${last.ds.accurateForMs} ms` : '') : `+${Math.round(last.p.speed - (last.p.limit || 0))} u/s over`;
    if (t) { sctx.font = '800 11px ' + COL.font; sctx.fillStyle = last.accurate ? COL.edge : COL.serious; const right = last.x > W - 110; sctx.textAlign = right ? 'right' : 'left'; sctx.fillText(t, last.x + (right ? -9 : 9), Math.max(12, last.y - 8)); }
  }
}

// keys: real button bits when the demo has them, otherwise inferred from movement
const BTN = { M1: 1, JUMP: 2, DUCK: 4, W: 8, S: 16, A: 512, D: 1024, M2: 2048, WALK: 65536 };
function keysAt(p) {
  if (!p) return null;
  if (O.analysis.hasButtons && p.buttons != null) return { inferred: false, on: Object.fromEntries(Object.entries(BTN).map(([k, bit]) => [k, (p.buttons & bit) !== 0])) };
  return { inferred: true, on: { A: p.lat > 40, D: p.lat < -40, DUCK: !!p.crouch, JUMP: !!p.air, WALK: !!p.walk } };
}
function renderKeys(tick, d, cur) {
  const box = $('keys'), note = $('keysNote');
  const k = cur && cur.point ? keysAt(cur.point) : null;
  box.classList.toggle('off', !k);
  for (const kb of box.querySelectorAll('kbd')) {
    const on = !!(k && k.on[kb.dataset.k]);
    kb.classList.toggle('on', on);
    kb.classList.toggle('inferred', on && k.inferred);
  }
  note.textContent = !k ? '' : k.inferred ? 'no key data in this demo · A/D, duck, jump inferred from movement' : '';
  // "HOLDING A" annotation: how long the current strafe key has been held
  let hold = '';
  if (k) {
    const key = k.on.A && !k.on.D ? 'A' : k.on.D && !k.on.A ? 'D' : null;
    if (key) {
      let n = 0;
      for (let t = Math.round(tick) - 1; n < 4 * tr(); t--) {
        const p = speedNow(t);
        const kk = p && p.point ? keysAt(p.point) : null;
        if (!kk || !kk.on[key]) break;
        n++;
      }
      if (n >= 0.12 * tr()) hold = `HOLDING ${key}<small>${Math.round((n / tr()) * 1000)} ms</small>`;
    }
  }
  $('hudHold').innerHTML = hold;
}

// playback controls: the overlay is click-through, so take the mouse only while it is over the bar
const pb = $('pb');
pb.addEventListener('mouseenter', () => api.setInteractive(true));
pb.addEventListener('mouseleave', () => api.setInteractive(false));
pb.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.seek) api.seek(+b.dataset.seek);
  else if (b.dataset.step) api.step(+b.dataset.step);
  else if ('toggle' in b.dataset) api.demoCmd({ type: 'toggle' });
});

function renderSummary() {
  const el = $('sumBody');
  if (!O.analysis) { el.innerHTML = '<div class="dim">Select a player in DuelLens.</div>'; return; }
  const s = O.analysis.summary;
  el.innerHTML = `<div class="s-name">${F.esc(O.analysis.player.name)}</div><div class="s-sub">${s.duels} duels this match</div>
    <div class="s-row"><span>Duels W–L–T</span><b>${s.won}–${s.lost}–${s.traded}</b></div>
    <div class="s-row"><span>Win rate</span><b>${F.pct(s.winRate)}</b></div>
    <div class="s-row"><span>Accuracy</span><b>${F.pct(s.accuracy)}</b></div>
    <div class="s-row"><span>Headshot %</span><b>${F.pct(s.hsRate)}</b></div>
    <div class="s-row"><span>First-shot acc.</span><b>${F.pct(s.firstShotAccuracy)}</b></div>
    <div class="s-sep"></div>
    <div class="s-row"><span>Shots at accurate spd</span><b>${F.pct(s.accurateShotPct)}</b></div>
    <div class="s-row"><span>Counter-strafed</span><b>${F.pct(s.counterStrafeRate)}</b></div>
    <div class="s-row"><span>Bullets fired running</span><b>${F.pct(s.cope && s.cope.all.inaccuratePct)}</b></div>
    <div class="s-row"><span>1st bullet running</span><b>${F.pct(s.cope && s.cope.all.firstShotInaccuratePct)}</b></div>
    <div class="s-row"><span>Still before shot</span><b>${F.ms(s.cope && s.cope.all.medianStillMs)}</b></div>
    <div class="s-row"><span>Median TTK</span><b>${F.ms(s.medianTimeToKillMs)}</b></div>`;
}

let lastFrameTick, lastFrameAnalysis, lastFrameSync, lastLoading, lastNoTarget;
function renderFrame() {
  const tick = nowTick();
  if (O.sync !== lastFrameSync || O.analysis !== lastFrameAnalysis || O.loading !== lastLoading) renderChip(tick);
  lastFrameSync = O.sync;
  if (tick === lastFrameTick && O.analysis === lastFrameAnalysis && O.loading === lastLoading && lastNoTarget === O.sync?.noCameraTarget) return;
  lastNoTarget = O.sync?.noCameraTarget;
  lastLoading = O.loading;
  lastFrameTick = tick; lastFrameAnalysis = O.analysis;
  visibleShots.length = 0;
  if (tick != null && O.analysis && !O.loading && !O.sync?.noCameraTarget) {
    const st = duelState(tick);
    renderDuel(tick, st);
    renderSpeed(tick, st);
  } else {
    O.lastKey = null;
    $('duelBody').textContent = O.sync?.awaitingSeek ? 'Waiting for the seek…' : 'Waiting for playback…';
  }
  for (const id of ['w-speed', 'w-keys']) $(id).style.visibility = tick == null || O.loading || O.sync?.noCameraTarget || !O.analysis ? 'hidden' : '';
  updateShotHover();
}
window.addEventListener('resize', () => { lastFrameTick = undefined; applySettings(); });
requestAnimationFrame(function frame() {
  renderFrame();
  requestAnimationFrame(frame);
});
