'use strict';
/* global window, document, F, Charts, api */
// `api` is window.api from preload (contextBridge). Don't redeclare it: the bridge property is non-configurable, so `const api` here is a SyntaxError in Electron.
const $ = (id) => document.getElementById(id);
const tip = Charts.makeTooltip();

const S = {
  header: null, analysis: null, selectedDuel: null, sort: { k: 'id', dir: 1 }, settings: null, sync: null,
  filters: { outcome: '', weapon: '', move: '', opening: false },
};

// ------------------------------------------------------------- top bar
function showStatus(text, { busy = false, error = false, detail = null } = {}) {
  const el = $('status');
  el.className = 'statusbar' + (busy ? ' busy' : '') + (error ? ' error' : '');
  el.textContent = text;
  if (detail) $('diagnostic').querySelector('pre').textContent = detail;
  $('errorDetail').hidden = !detail;
}

async function openDemo(file) {
  if (opening) return;
  setOpening(true);
  try {
    showStatus(file ? 'Ouverture de la démo…' : 'Sélectionne un fichier .dem…', { busy: true });
    reportOpen(await (file ? api.openDemoFile(file) : api.openDemo()));
  } catch { showStatus('Ouverture impossible. Vérifie que le fichier est accessible.', { error: true }); }
  finally { setOpening(false); }
}
function openDemoFile(file) {
  if (!/\.(dem|zip|7z|rar|bz2)$/i.test(file.name)) {
    showStatus('Ouvre une démo .dem ou une archive ZIP, RAR, 7Z ou BZ2.', { error: true });
    return;
  }
  openDemo(file);
}
$('btnOpen').onclick = $('btnOpen2').onclick = () => openDemo();
const replayButton = $('btnReplay');
let replayPending = false, replayPhase = 'idle';
function updateReplay(status) {
  if (!status) return;
  const previous = replayPhase;
  replayPhase = status.phase;
  const connected = replayPhase === 'connected';
  replayButton.hidden = false;
  replayButton.disabled = replayPending || ['checking', 'connecting', 'retry'].includes(replayPhase);
  replayButton.classList.toggle('connected', connected);
  replayButton.querySelector('span').textContent = replayPending ? 'Lancement de CS2…' :
    connected ? 'Replay connecté · Ouvrir la démo' :
    replayPhase === 'idle' ? 'Lancer CS2 en mode replay' : 'Connexion à CS2…';
  if (status.error) showStatus(status.error, { error: true });
  else if (replayPhase === 'idle' && ['connected', 'connecting', 'retry'].includes(previous))
    showStatus('Session replay terminée.');
  else if (previous === 'retry' && connected) showStatus('Connexion à CS2 rétablie.');
}
api.on('replay:status', updateReplay);
replayButton.onclick = async () => {
  if (replayPending) return;
  replayPending = true;
  updateReplay({ phase: replayPhase });
  try {
    const result = await api.startReplay();
    if (!result.ok) showStatus(result.error, { error: true });
    else if (result.saved === false) showStatus('Session ouverte, mais la reconnexion après fermeture est indisponible.', { error: true });
    else showStatus('Mode replay · Ferme CS2 avant de le relancer depuis Steam pour jouer en ligne.');
  } catch { showStatus('Impossible de lancer le mode replay.', { error: true }); }
  finally { replayPending = false; updateReplay({ phase: replayPhase }); }
};
$('btnOverlay').onclick = async () => setOverlayBtn(await api.toggleOverlay());
$('btnSettings').onclick = () => openSettings();
function updatePlayerPicker() {
  const active = S.loading || S.analysis?.player;
  const button = $('playerSelect');
  button.value = active?.steamid || '';
  $('playerName').textContent = active ? active.name || active.steamid : 'Choisir un joueur…';
  button.firstElementChild.textContent = active?.name?.slice(0,1).toUpperCase() || '?';
  for (const b of $('playerChoices').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.value === button.value));
  const lock = $('lockPlayer'), pinned = !!S.sync?.playerLocked;
  lock.disabled = !S.analysis || !!S.loading;
  lock.setAttribute('aria-pressed',String(pinned));
  lock.querySelector('span').textContent = pinned ? 'Verrouillé' : 'Verrouiller';
  lock.title = pinned ? 'Déverrouiller le joueur' : 'Garder ses duels même si la caméra change';
}
$('lockPlayer').onclick = () => api.lockPlayer(S.analysis.player.steamid, !S.sync?.playerLocked);
$('playerMenu').addEventListener('keydown', e => {
  const b=e.target.closest('button');
  if (!b || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  const column=b.parentElement;
  const row=Array.from(column.querySelectorAll('button')).indexOf(b);
  if (e.key==='ArrowDown') b.nextElementSibling?.focus();
  else if (e.key==='ArrowUp') b.previousElementSibling?.focus();
  else {
    const side=e.key==='ArrowRight' ? column.nextElementSibling : column.previousElementSibling;
    if (side?.matches('.squad')) {
      const buttons=side.querySelectorAll('button');
      buttons[Math.min(row,buttons.length-1)]?.focus();
    }
  }
});
function fillPlayerMenu(header) {
  $('playerMenu').hidePopover();
  drawSquads($('playerChoices'),header,p => {
    const b = document.createElement('button');
    b.value = p.steamid;
    b.append(node('span',p.name?.slice(0,1).toUpperCase() || '?','player-avatar'),node('b',p.name || p.steamid));
    b.onclick = () => {
      $('playerMenu').hidePopover();
      $('playerSelect').focus();
      showTab('player');
      api.selectPlayer(p.steamid);
    };
    return b;
  });
  updatePlayerPicker();
}
function applyFollow(settings) {
  S.settings = settings;
  window.Experience?.apply(settings);
  $('resumeLast').checked = !!settings.resumeLast;
  $('followCs2').checked = $('optFollow').checked = !!settings.followSpectated;
  syncDuel();
}
function setFollow(on) {
  $('followCs2').checked = on;
  return api.setSettings({ followSpectated: on });
}
$('followCs2').onchange = e => setFollow(e.target.checked);

function setOverlayBtn(on) { $('btnOverlay').textContent = on ? 'Masquer l’overlay' : 'Afficher l’overlay'; $('btnOverlay').classList.toggle('on', !!on); }

// drag & drop
for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) openDemoFile(f); });

// ------------------------------------------------------------- events from main
api.on('status', (s) => {
  if (s.opening != null) setOpening(s.opening);
  const text = (s.text || '').replace(/^Parsing /, 'Lecture de ').replace(/^Analyzing all players: /, 'Analyse des joueurs · ')
    .replace(/^Analyzing duels for /, 'Analyse des duels de ').replace(/^Loading movement for /, 'Préparation de la courbe de ')
    .replace(/^(\d+) duels for /, '$1 duels pour ').replace(/^Analyzed (\d+) players$/, '$1 joueurs analysés')
    .replace(' rounds · ', ' manches · ').replace(' players · saved analysis', ' joueurs · analyse enregistrée').replace(' players', ' joueurs');
  showStatus(s.error || text, { busy: s.busy, error: !!s.error, detail: s.detail });
});
function showPreparation(p) {
  const label = $('timelineProgress');
  label.hidden = !p;
  if (!p) return;
  label.textContent = p.error ? 'Préparation des courbes interrompue' :
    `Courbes prêtes · ${p.ready}/${p.total}` + (p.failed ? ` · ${p.failed} en échec` : '');
}
api.on('timeline:progress', showPreparation);
api.on('demo:loaded', (h) => onHeader(h));
function setLoadingPlayer(p) {
  S.loading = p;
  updatePlayerPicker();
  $('waiting').hidden = !p;
  $('waiting').textContent = p ? 'Préparation des duels de ' + p.name + '…' : '';
  $('roster').hidden = !!p || !!S.analysis;
  $('app').hidden = !!p;
}
api.on('player:loading', setLoadingPlayer);
onPlayerSelection((analysis, sync) => {
  S.sync = sync;
  onAnalysis(analysis);
});
api.on('sync', (s) => onSync(s));
api.on('settings', applyFollow);
api.on('overlay:visible', setOverlayBtn);


api.getState(true).then((st) => {
  updateReplay(st.replay);
  applyFollow(st.settings);
  S.gsiCfg = st.gsiCfg;
  setOverlayBtn(st.overlayVisible);
  if (st.header) onHeader(st.header);
  showPreparation(st.preparation);
  if (st.analysis) onAnalysis(st.analysis);
  if (st.loading) setLoadingPlayer(st.loading);
  onSync(st.sync);
});

function onHeader(h) {
  $('mode').hidden = false;
  setOpening(false);
  showPreparation(null);
  window.DuelRadar.reset();
  S.sync = null; S.loading = null; S.header = h; S.analysis = null; S.selectedDuel = null;
  $('fileInfo').innerHTML = `<b>${F.esc(demoTitle(h.meta.file))}</b> · ${F.esc(h.meta.map)} · ${h.rounds.length} manches`;
  fillPlayerMenu(h);
  $('playerPickWrap').hidden = false;
  $('btnOverlay').disabled = false;
  document.body.classList.remove('no-demo');
  document.querySelectorAll('#tabs [data-tab]').forEach(b => b.disabled = false);
  $('app').hidden = false;
  showRoster(h);
  showTab('player');
  $('kpis').innerHTML = '<div class="kpi-empty">Select a player to analyze their duels.</div>';
  $('duelTable').querySelector('tbody').innerHTML = '';
  $('detail').innerHTML = '';
}

function onAnalysis(a) {
  $('roster').hidden = $('waiting').hidden = true;
  S.loading = null; $('app').hidden = false; S.analysis = a;
  updatePlayerPicker();
  const weapons = [...new Set(a.duels.map((d) => d.weapon).filter(Boolean))];
  $('fWeapon').innerHTML = '<option value="">Toutes les armes</option>' + weapons.map((w) => `<option value="${F.esc(w)}">${F.esc(F.weapon(w))}</option>`).join('');
  // a restored session brings back its weapon filter and chosen duel (session.js)
  const back = window.Session ? window.Session.forPlayer(a.player.steamid) : null;
  S.filters.weapon = back && weapons.includes(back.weapon) ? back.weapon : '';
  $('fWeapon').value = S.filters.weapon;
  renderKpis(); renderDuelTable(); renderBuckets(); renderRounds(); renderWeapons();
  const keep = back && a.duels.some((d) => d.id === back.duel) ? back.duel : null;
  if (!syncDuel(true)) selectDuel(keep ?? (a.duels[0] ? a.duels[0].id : null));
}

// ------------------------------------------------------------- KPIs
function renderKpis() {
  const s = S.analysis.summary;
  const rules = typeof V !== 'undefined' ? V.rules : 'cope';
  const c = (s.cope && s.cope[rules]) || {};
  const tiles = [
    { label: 'Duels gagnés', value: F.pct(s.winRate), sub: `${s.won}W · ${s.lost}L · ${s.traded}T · ${s.unresolved} sans élim.`, hero: true },
    { label: 'Précision en duel', value: F.pct(s.accuracy), sub: `${s.hits}/${s.shots} tirs au but` },
    { label: 'Tirs à la tête', value: F.pct(s.hsRate), sub: `${s.headshots} impacts à la tête` },
    { label: 'Tirs en mouvement', value: F.pct(c.inaccuratePct), sub: `${F.pct(c.inaccurateHitPct)} de ces tirs au but`, tip: 'Tirs au-dessus de 34 % de la vitesse maximale' },
    { label: '1er tir en mouvement', value: F.pct(c.firstShotInaccuratePct), sub: `à l’arrêt sur ${F.pct(c.firstShotStoppedPct)}` },
    { label: 'Touche opposée', value: F.pct(s.counterStrafeRate), sub: `1er tir moyen ${F.num(c.firstShotSpeedAvg)} u/s` },
    { label: 'Sous le seuil', value: F.ms(c.medianStillMs), sub: `médiane · moy. 2 s ${F.num(c.avgSpeed2s)} u/s` },
    { label: 'Alternances A-D', value: F.pct(c.adadPct), sub: S.analysis.hasButtons ? `APM ${F.num(c.apmAvg)} en duel` : 'duels avec 2 inversions' },
    { label: 'Délai médian', value: F.ms(s.medianTimeToKillMs), sub: `1er tir → élim. · arrêt ${F.ms(s.medianStopTimeMs)}` },
    { label: 'Premier à tirer', value: F.pct(s.shotFirstRate), sub: `${F.pct(s.winRateWhenShotFirst)} gagnés` },
    { label: 'Duels d’ouverture', value: `${s.openingWon}/${s.openingDuels}`, sub: 'gagnés / disputés' },
    { label: 'Écart de visée', value: s.medianCrosshairErrorDeg != null ? s.medianCrosshairErrorDeg + '°' : '–', sub: 'médiane au premier tir' },
  ];
  $('kpis').innerHTML = `<div class="who"><div class="who-name">${F.esc(S.analysis.player.name)}</div><div class="who-sub">${s.duels} duels · ${s.totalShotsFired} tirs dans la partie</div></div>` +
    tiles.map((t) => `<div class="kpi${t.hero ? ' hero' : ''}"${t.tip ? ` title="${t.tip}"` : ''}><div class="kpi-label">${t.label}</div><div class="kpi-value">${t.value}</div><div class="kpi-sub">${t.sub}</div></div>`).join('');
}

// ------------------------------------------------------------- duel table
for (const id of ['fOutcome', 'fWeapon', 'fMove']) $(id).onchange = (e) => { S.filters[{ fOutcome: 'outcome', fWeapon: 'weapon', fMove: 'move' }[id]] = e.target.value; renderDuelTable(); };
$('fOpening').onchange = (e) => { S.filters.opening = e.target.checked; renderDuelTable(); };
document.querySelectorAll('#duelTable th').forEach((th) => th.onclick = () => {
  const k = th.dataset.k;
  S.sort = { k, dir: S.sort.k === k ? -S.sort.dir : 1 };
  renderDuelTable();
});

function filteredDuels() {
  const f = S.filters;
  return S.analysis.duels.filter((d) => {
    if (f.outcome === 'other' ? ['won', 'lost', 'traded'].includes(d.outcome) : f.outcome && d.outcome !== f.outcome) return false;
    if (f.weapon && d.weapon !== f.weapon) return false;
    if (f.move && d.counterStrafe !== f.move) return false;
    if (f.opening && !d.opening) return false;
    return true;
  });
}

function duelOutcome(outcome) {
  const labels = { won: 'Gagné', lost: 'Perdu', traded: 'Échangé', unresolved: 'Sans élim.',
    enemy_killed_by_other: 'Allié décisif', died_to_other: 'Autre adversaire' };
  return { ...F.outcome(outcome), label: labels[outcome] || 'Autre' };
}
function renderDuelTable() {
  const { k, dir } = S.sort;
  const rows = filteredDuels().sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
  });
  document.querySelectorAll('#duelTable th').forEach((th) => th.classList.toggle('sorted', th.dataset.k === k));
  $('duelTable').querySelector('tbody').innerHTML = rows.map((d) => {
    const o = duelOutcome(d.outcome);
    const pips = d.shots.slice(0, 12).map((s) => s.accurate == null ? '<span title="Unknown speed">?</span>' : s.accurate ? `<i class="pip ${s.hit ? 'hit' : 'miss'}${s.headshot ? ' hs' : ''}"></i>` : `<i class="pip x ${s.hit ? 'hit' : 'miss'}">✕</i>`).join('') + (d.shots.length > 12 ? '<span class="more">+' + (d.shots.length - 12) + '</span>' : '');
    return `<tr data-id="${d.id}" class="${S.selectedDuel === d.id ? 'sel' : ''}">
      <td class="dim">${d.id}</td><td>${d.round}${d.opening ? ' <span class="op" title="Opening duel of the round">OP</span>' : ''}</td>
      <td class="name">${F.esc(d.enemyName)}</td><td>${F.esc(F.weapon(d.weapon))}</td>
      <td><span class="badge ${o.cls}">${o.icon} ${o.label}</span></td>
      <td class="num"><span class="pips">${pips || '<span class="dim">–</span>'}</span></td>
      <td class="num">${F.pct(d.accuracy)}</td>
      <td class="num ${d.firstShotAccurate === false ? 'bad' : ''}">${F.num(d.firstShotSpeed)}</td>
      <td>${d.counterStrafe ? `<span class="mv ${d.counterStrafe}" title="${F.csLabel[d.counterStrafe]}">${F.csShort[d.counterStrafe]}</span>` : '<span class="dim">–</span>'}</td>
      <td class="num">${F.ms(d.timeToKillMs)}</td></tr>`;
  }).join('') || '<tr><td colspan="10" class="dim center">Aucun duel ne correspond à ces filtres.</td></tr>';
  $('duelTable').querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.onclick = () => inspectDuel(+tr.dataset.id));
  if ($('duelGap')) syncDuel();
}

// ------------------------------------------------------------- duel detail
let detailChart = null;
function inspectDuel(id) {
  if (followingPlayback()) setFollow(false);
  selectDuel(id);
}
function selectDuel(id) {
  window.DuelRadar.clear();
  detailChart = null;
  S.selectedDuel = id;
  window.Session?.rememberDuel(id);
  document.querySelectorAll('#duelTable tbody tr').forEach((tr) => tr.classList.toggle('sel', +tr.dataset.id === id));
  const d = S.analysis && S.analysis.duels.find((x) => x.id === id);
  const el = $('detail');
  if (!d) { el.innerHTML = '<div class="dim center pad">Aucun duel à afficher pour ce joueur.</div>'; return; }
  const o = duelOutcome(d.outcome);
  const tr = S.analysis.tickrate;
  const metric = (label, value, cls = '') => `<div class="m"><span>${label}</span><b class="${cls}">${value}</b></div>`;
  el.innerHTML = `
    <div class="card-head">
      <h2>Duel ${d.id} <span class="dim">· Manche ${d.round}${d.roundTime != null ? ' · ' + F.clock(d.roundTime) + ' après le début' : ''}</span></h2>
      <div class="head-actions">
        <button class="btn small" id="prevDuel" title="Duel précédent">‹</button><button class="btn small" id="nextDuel" title="Duel suivant">›</button>
        <button class="btn small primary" id="watch" title="Aller à ce duel dans la démo en cours">▶ Voir dans CS2</button>
      </div>
    </div>
    <div class="versus">
      <div class="side me"><div class="nm">${F.esc(S.analysis.player.name)}</div><div class="wp">${F.esc(F.weapon(d.weapon))} · ${d.healthStart ?? '–'} HP</div></div>
      <div class="vs"><span class="badge ${o.cls} big">${o.icon} ${o.label}</span>${d.killFlags.length ? `<div class="flags">${d.killFlags.map(F.esc).join(' · ')}</div>` : ''}${d.tradedByName ? `<div class="flags">traded by ${F.esc(d.tradedByName)}</div>` : ''}</div>
      <div class="side en"><div class="nm">${F.esc(d.enemyName)}</div><div class="wp">${F.esc(F.weapon(d.enemyWeapon))} · ${d.enemyHealthStart ?? '–'} HP</div></div>
    </div>
    <div class="detail-grid">
      <div>
        <div class="sub-head"><h3>Vitesse et tirs</h3>
          <div class="legend"><span><i class="line"></i>Vitesse</span><span><i class="zone"></i>Sous le seuil (≤34 %)</span></div></div>
        <div id="dChart" class="chart-box"></div>
<div id="dSeq" class="chart-box seq" title="Chaque tir est aligné avec son instant sur la courbe."></div>
        <div class="seq-legend"><div class="legend"><b class="seq-title">Chronologie</b><span><i class="ring"></i>sous le seuil</span><span><i class="x"></i>en mouvement</span><span><i class="hit"></i>touché</span><span><i class="miss"></i>raté</span><span><i class="hs"></i>tête</span><span><i class="tag"></i>sous le seuil après un impact</span></div></div>
      </div>
      <div class="radar-panel" id="duelRadar">
        <div class="sub-head"><h3>Positions</h3>
          <label class="chk" title="Show other living players. Arrows mark players on another floor."><input type="checkbox" disabled> Other players</label>
        </div>
        <div id="dTrails" class="chart-box radar-box" title="Scroll to zoom, drag to pan, double-click for the full map"></div>
        <div class="radar-status dim">Loading map…</div>
        <div class="radar-controls" hidden>
          <button data-action="duel" title="Center on duel">Duel</button>
          <button data-action="map" title="Show full map">Map</button>
          <select aria-label="Floor" title="Follow or select a floor" hidden><option value="auto">Auto</option><option value="upper">Upper</option><option value="lower">Lower</option></select>
          <button data-action="out" title="Zoom out">−</button>
          <button data-action="in" title="Zoom in">+</button>
          <button data-action="expand" title="Expand or shrink map" aria-pressed="false">⛶</button>
        </div>
      </div>
    </div>
    <div class="metrics">
      ${metric('Tirs / impacts', `${d.shotsFired} / ${d.hits}${d.headshots ? ` (${d.headshots} HS)` : ''}`)}
      ${metric('Précision', F.pct(d.accuracy))}
      ${metric('Dégâts infligés / reçus', `${d.damageDealt} / ${d.damageTaken}`)}
      ${metric('Premier à tirer', d.shotFirst ? 'Oui' : 'Non', d.shotFirst ? 'ok' : '')}
      ${metric('Premier tir', d.firstShotHit == null ? '–' : d.firstShotHit ? 'Touché' : 'Raté', d.firstShotHit ? 'ok' : 'bad')}
      ${metric('Vitesse du 1er tir', d.firstShotSpeed != null ? `${d.firstShotSpeed} u/s` : '–', d.firstShotAccurate === false ? 'bad' : 'ok')}
      ${metric('Déplacement', d.counterStrafe ? F.csLabel[d.counterStrafe] + (d.stopTimeMs != null ? ` (${d.stopTimeMs} ms sous le seuil)` : '') : '–', d.counterStrafe === 'moving' ? 'bad' : '')}
      ${metric('Écart de visée', d.crosshairErrorDeg != null ? d.crosshairErrorDeg + '°' : '–')}
      ${metric('Délai avant dégâts', F.ms(d.timeToDamageMs))}
      ${metric('Délai d’élimination', F.ms(d.timeToKillMs))}
      ${metric('Tirs adverses / impacts', `${d.enemyShots} / ${d.enemyHits}`)}
      ${metric('Distance', d.distance != null ? d.distance + ' u' : '–')}
    </div>
    <div class="sub-head"><h3>Détail des tirs</h3></div>
    <div class="table-wrap short"><table class="mini shots">
      <thead><tr><th>#</th><th>Tick</th><th class="num">Vel</th><th>État</th><th>Zone</th><th class="num">Dég.</th><th class="num" title="How long the player had been at accurate speed when the bullet left the gun">Sous le seuil</th><th>Notes</th><th></th></tr></thead>
      <tbody>${d.shots.map((s, i) => `<tr>
        <td class="dim">${i + 1}</td><td>${s.tick} <span class="dim">+${s.t.toFixed(2)}s</span></td>
        <td class="num">${F.num(s.speed)} <span class="dim">${s.overLimit == null ? '' : s.overLimit > 0 ? '+' + s.overLimit : s.overLimit}</span></td>
        <td><span class="state ${s.accurate == null ? '' : s.accurate ? 'acc' : 'mov'}">${s.accurate == null ? 'VITESSE INCONNUE' : s.accurate ? '● SOUS LE SEUIL' : '✕ AU-DESSUS'}</span></td>
        <td><span class="res ${s.hit ? 'hit' : 'miss'}">${s.hit ? F.esc((s.hitgroups || []).join(', ') || 'hit') : 'miss'}</span>${s.otherHit ? ' <span class="dim" title="also hit another player">+other</span>' : ''}</td>
        <td class="num">${s.damage || ''}</td>
        <td class="num">${s.accurate && s.accurateForMs != null ? '+' + s.accurateForMs + ' ms' : '<span class="dim">–</span>'}</td>
        <td class="notes">${[s.taggedSlowdown && '<span class="note-tag" title="Below the movement limit after an enemy hit">tagged</span>', s.targetEvidence === 'aim' && '<span title="Target inferred from aim direction; visibility is unknown">inferred target</span>', s.lucky && '<span class="note-lucky" title="Running shot that still did damage">lucky</span>', s.crouched && 'crouch', s.scoped && 'scoped', s.airborne && 'jumping', s.flashed && 'flashed', s.sprayIndex > 1 && 'spray #' + s.sprayIndex].filter(Boolean).join(' · ')}</td>
        <td><button class="link" data-tick="${s.tick}" title="Revoir ce tir dans CS2">▶</button></td></tr>`).join('') || '<tr><td colspan="9" class="dim">Aucun tir de ce joueur pendant le duel</td></tr>'}</tbody>
    </table></div>`;

  const events = [];
  if (d.killTick) events.push({ tick: d.killTick, label: 'kill' });
  if (d.deathTick) events.push({ tick: d.deathTick, label: 'death' });
  const draw = () => {
    const radar = window.DuelRadar.mount($('duelRadar'), d, S.analysis.player, S.header.radarKey);
    detailChart = Charts.speedChart($('dChart'), { trace: d.speedTrace, shots: d.shots, tickrate: tr, zeroTick: d.firstContactTick, height: 230, events, tooltip: tip,
      playhead: currentTick() != null && currentTick() >= d.startTick && currentTick() <= d.endTick ? currentTick() : null,
      onPreview: (tick) => radar.preview(tick),
      onClick: (tick) => api.gotoTick(tick, false) });
    Charts.firingSequence($('dSeq'), d.shots, { tooltip: tip, x: detailChart && detailChart.x, width: detailChart && detailChart.width });
  };
  requestAnimationFrame(() => { if (S.analysis?.duels.includes(d) && S.selectedDuel === d.id) draw(); });
  $('watch').onclick = async () => {
    if (!S.sync?.netcon || S.sync.anchorTick == null) {
      showStatus('Ouvre cette démo avec le bouton de replay en haut de la fenêtre, puis sélectionne ce duel.', { error: true });
      replayButton.focus();
      return;
    }
    const result = await api.watchDuel(S.analysis.player.steamid, d.id, d.firstContactTick);
    if (!result?.ok) showStatus('Saut indisponible. Attends que la démo soit synchronisée.', { error: true });
  };
  const list = filteredDuels();
  const idx = list.findIndex((x) => x.id === d.id);
  $('prevDuel').onclick = () => list[idx - 1] && inspectDuel(list[idx - 1].id);
  $('nextDuel').onclick = () => list[idx + 1] && inspectDuel(list[idx + 1].id);
  el.querySelectorAll('button.link[data-tick]').forEach((b) => b.onclick = () => api.gotoTick(+b.dataset.tick, true));
}
window.addEventListener('resize', () => S.selectedDuel != null && !$('tab-player').hidden && selectDuel(S.selectedDuel));
document.addEventListener('keydown', (e) => {
  if (!S.analysis || $('tab-player').hidden || e.target.closest('input,select,dialog,button,#playerMenu')) return;
  const list = filteredDuels(), idx = list.findIndex((x) => x.id === S.selectedDuel);
  if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); list[idx + 1] && inspectDuel(list[idx + 1].id); }
  if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); list[idx - 1] && inspectDuel(list[idx - 1].id); }
  if (e.key === 'Enter' && list[idx]) $('watch')?.click();
});

// ------------------------------------------------------------- bottom row
function renderBuckets() {
  const b = S.analysis.summary.speedBuckets;
  Charts.bars($('speedBuckets'), b.map((q) => ({
    label: `${Math.round(q.lo * 100)}–${Math.min(100, Math.round(q.hi * 100))}%`, sub: `${q.shots} shots`, value: q.shots ? q.accuracy : null,
    color: q.hi <= 0.34 ? 'var(--zone-edge)' : 'var(--series-2)',
    title: `<div class="tt-title">${Math.round(q.lo * 100)}–${Math.min(100, Math.round(q.hi * 100))}% of max speed</div><div class="tt-row"><span>Shots</span><b>${q.shots}</b></div><div class="tt-row"><span>Hits</span><b>${q.hits}</b></div><div class="tt-row"><span>Accuracy</span><b>${F.pct(q.accuracy)}</b></div>`,
  })), { height: 190, tooltip: tip, label: 'Accuracy by movement speed bucket' });
}

function renderRounds() {
  const byRound = new Map();
  for (const d of S.analysis.duels) { if (!byRound.has(d.round)) byRound.set(d.round, []); byRound.get(d.round).push(d); }
  const n = S.header.rounds.length;
  let h = '';
  for (let r = 1; r <= n; r++) {
    const ds = byRound.get(r) || [];
    h += `<div class="rcol${r === 13 ? ' half' : ''}"><div class="cells">${ds.map((d) => `<button class="cell ${F.outcome(d.outcome).cls}" data-id="${d.id}" title="Duel ${d.id}: vs ${F.esc(d.enemyName)} - ${F.outcome(d.outcome).label}">${F.outcome(d.outcome).icon}</button>`).join('')}</div><div class="rnum">${r}</div></div>`;
  }
  $('roundStrip').innerHTML = h;
  $('roundStrip').querySelectorAll('.cell').forEach((c) => c.onclick = () => inspectDuel(+c.dataset.id));
}

function renderWeapons() {
  const rows = S.analysis.summary.byWeapon;
  $('weaponTable').innerHTML = `<thead><tr><th>Weapon</th><th class="num">Shots</th><th class="num">Acc</th><th class="num">HS</th><th class="num">Accurate spd</th><th class="num">Avg spd</th></tr></thead><tbody>` +
    rows.map((w) => `<tr><td>${F.esc(F.weapon(w.weapon))}</td><td class="num">${w.shots}</td><td class="num">${F.pct(w.accuracy)}</td><td class="num">${w.headshots}</td><td class="num">${F.pct(w.accurateShotPct)}</td><td class="num">${F.num(w.avgSpeed)}</td></tr>`).join('') + '</tbody>';
}

// ------------------------------------------------------------- sync / status pills
function currentTick() {
  const s = S.sync;
  if (!s || s.anchorTick == null) return null;
  const tickrate = S.analysis?.tickrate || S.header?.meta.tickrate || 64;
  let t = s.anchorTick + ((Date.now() - s.anchorTime) / 1000) * s.rate * tickrate;
  if (s.maxTick != null) t = Math.min(t, s.maxTick);
  return Math.round(t + (s.offsetTicks || 0));
}
function followingPlayback() {
  const s = S.sync;
  return $('followCs2').checked && s?.anchorTick != null && !s.awaitingSeek &&
    (s.netcon || (s.gsiAge != null && s.gsiAge < 3000));
}

function gapNode(tag, text, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
// Capture only shortcuts owned by the gap. Keep normal table navigation intact.
document.addEventListener('keydown', e => {
  if ($('tab-player').hidden || e.target.closest('input,select,dialog,button,#playerMenu')) return;
  if ($('duelGap')) {
    const previous = e.key === 'ArrowUp' || e.key === 'k';
    if (previous || e.key === 'ArrowDown' || e.key === 'j' || e.key === 'Enter') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) $(previous ? 'prevDuel' : 'nextDuel')?.click();
    }
    return;
  }
}, true);

let jumpingToDuel = false;
async function watchInGame(d, atContact = false) {
  if (jumpingToDuel || S.loading || S.sync?.awaitingSeek || !S.analysis?.duels.includes(d)) return;
  if (!S.sync?.netcon || S.sync.anchorTick == null) {
    showStatus('Open the same recording in CS2, then select this duel.', { error: true });
    $('btnSettings').focus();
    return;
  }
  jumpingToDuel = true;
  updateGapButtons();
  try {
    const result = await api.watchDuel(S.analysis.player.steamid, d.id, d.firstContactTick, { atContact });
    if (!result?.ok && S.analysis?.duels.includes(d))
      showStatus(result?.error || 'Seek unavailable. Wait for the demo to sync.', { error: true });
  } catch {
    showStatus('Seek unavailable. Wait for the demo to sync.', { error: true });
  } finally {
    jumpingToDuel = false;
    updateGapButtons();
  }
}

function updateGapButtons() {
  const panel = $('duelGap');
  if (!panel) return;
  const busy = jumpingToDuel || !!S.sync?.awaitingSeek;
  panel.setAttribute('aria-busy', String(busy));
  for (const button of panel.querySelectorAll('button[data-duel]'))
    button.disabled = busy || !!S.loading;
  panel.querySelector('.gap-status').textContent = busy ? 'Seeking…' : '';
}

function renderDuelGap(position, tick) {
  const filtered = Object.values(S.filters).some(Boolean);
  const { previous, next } = filtered
    ? window.DemoSync.duelCardAt(filteredDuels(), tick, S.analysis.tickrate) : position;
  const key = [S.analysis.player.steamid, previous?.id, next?.id, filtered].join('/');
  // GSI can publish many times per second. Keep focus and pointer targets stable.
  if ($('duelGap')?.dataset.key === key) return updateGapButtons();
  const panel = gapNode('div');
  panel.id = 'duelGap';
  panel.dataset.key = key;
  const heading = gapNode('div', null, 'card-head');
  const title = gapNode('h2');
  title.append(gapNode('span','Between duels'), ' · ', gapNode('span', S.analysis.player.name, 'nm'));
  heading.append(title);
  if (filtered) heading.append(gapNode('span','Filters active','hint'));
  panel.append(heading);
  const nav = gapNode('div', null, 'gap-nav');
  function addTarget(d, forward) {
    const button = gapNode('button', null, 'gap-target');
    button.id = forward ? 'nextDuel' : 'prevDuel';
    button.type = 'button';
    nav.append(button);
    if (!d) {
      button.disabled = true;
      button.textContent = forward ? 'No next duel' : 'No previous duel';
      return;
    }
    button.dataset.duel = d.id;
    button.title = 'Jump to first contact in CS2';
    const direction = gapNode('span', null, 'gap-direction');
    const arrow = gapNode('span',forward ? '→' : '←');
    arrow.setAttribute('aria-hidden','true');
    const label = gapNode('span',(forward ? 'Next duel #' : 'Previous duel #') + d.id);
    direction.append(...(forward ? [label,arrow] : [arrow,label]));
    const meta = gapNode('span', null, 'gap-meta');
    meta.append(gapNode('span','Round'), ' ' + d.round + ' · ' + F.clock(d.firstContactTick / S.analysis.tickrate));
    const outcome = F.outcome(d.outcome);
    button.append(direction, gapNode('strong',d.enemyName,'nm'), meta,
      gapNode('span',outcome.icon + ' ' + outcome.label,'badge ' + outcome.cls));
    button.onclick = () => watchInGame(d, true);
  }
  if (previous || next) {
    addTarget(previous, false);
    addTarget(next, true);
    panel.append(nav);
  } else panel.append(gapNode('p',filtered ? 'No duels match these filters.' :
    'No duels for this player.','dim'));
  panel.append(gapNode('div',null,'gap-status'));
  $('detail').replaceChildren(panel);
  updateGapButtons();
}

function syncDuel(force = false, confirmedTick = null) {
  if (!S.analysis || S.loading || (confirmedTick == null && !followingPlayback())) return false;
  if (S.sync.noCameraTarget) {
    if (S.selectedDuel != null) selectDuel(null);
    const message = 'Waiting for a player in the CS2 camera';
    if ($('detail').textContent !== message) $('detail').textContent = message;
    return true;
  }
  const tick = confirmedTick ?? currentTick();
  const position = window.DemoSync.duelCardAt(S.analysis.duels, tick, S.analysis.tickrate);
  const id = (position.active || position.recent)?.id ?? null;
  if (force || S.selectedDuel !== id) {
    selectDuel(id);
    const row = $('duelTable').querySelector('tr.sel');
    if (row && row.offsetParent) {
      const wrap = row.closest('.table-wrap');
      const r = row.getBoundingClientRect(), w = wrap.getBoundingClientRect();
      if (r.top < w.top || r.bottom > w.bottom) wrap.scrollTop += r.top - w.top - wrap.clientHeight / 2;
    }
  }
  if (id == null) renderDuelGap(position, tick);
  return true;
}
function onSync(s) {
  const changed = s?.playerLocked !== S.sync?.playerLocked;
  S.sync = s;
  if (!s) return;
  // Use a display-only copy for the badges below.
  s = { ...s, rate: F.playbackRate(s) };
  syncDuel();
  if (changed) updatePlayerPicker();
  const live = s.gsiAge != null && s.gsiAge < 3000;
  const synced = s.anchorTick != null && (s.netcon || live);
  const label = s.aiming ? 'Sélection de la caméra…' : s.awaitingSeek ? 'Saut en cours…' : synced ? (s.rate === 0 ? 'En pause' : 'Lecture · ' + Number(s.rate.toFixed(3)) + '×') :
    s.netcon ? 'En attente de la démo' : live ? 'CS2 détecté' : 'Analyse locale';
  const localized = window.Locale?.translate(label) ?? label;
  if ($('pillGsi').textContent !== localized) $('pillGsi').textContent = localized;
  $('pillGsi').className = 'pill ' + (synced ? 'on' : '');
  $('pillNetcon').className = 'pill ' + (s.netcon ? 'on' : '');
}
setInterval(() => {
  if (!detailChart || !S.analysis || S.selectedDuel == null) return;
  detailChart.setPlayhead?.(currentTick());
}, 100);

// ------------------------------------------------------------- settings
function openSettings() {
  const s = S.settings || {};
  $('optFollow').checked = !!s.followSpectated;
  $('optAutoHide').checked = s.autoHideOverlay !== false;
  $('optAutoGsi').checked = s.autoInstallGsi !== false;
  const g = S.gsiCfg;
  $('gsiAuto').textContent = !g ? 'Installation automatique désactivée.' : g.ok ? `Fichier installé · ${g.file}` : g.error;
  $('optPreRoll').value = s.preRollSec ?? 2;
  $('optScale').value = s.overlayScale ?? 1;
  $('optOpacity').value = s.overlayOpacity ?? 0.95;
  $('optSoftwareRendering').checked = s.softwareRendering === true;
  $('settings').showModal();
}
$('optFollow').onchange = e => setFollow(e.target.checked);
$('optAutoHide').onchange = (e) => api.setSettings({ autoHideOverlay: e.target.checked });
$('optAutoGsi').onchange = (e) => api.setSettings({ autoInstallGsi: e.target.checked });
$('btnClearSaved').onclick = async () => {
  if (!window.confirm(Experience.local('Effacer les analyses, les favoris et l’historique de COPE ? Les fichiers .dem et les signets seront conservés.',
    'Clear analyses, favorites and history? Your .dem files and bookmarks will be kept.'))) return;
  await api.clearSaved();
  stars.clear();
  localStorage.removeItem('cope.favorites');
  $('savedResult').textContent = 'Historique effacé.';
  renderRecent();
};
$('optPreRoll').onchange = (e) => api.setSettings({ preRollSec: +e.target.value });
$('btnResetLayout').onclick = () => api.resetOverlayLayout();
$('optScale').oninput = (e) => api.setSettings({ overlayScale: +e.target.value });
$('optOpacity').oninput = (e) => api.setSettings({ overlayOpacity: +e.target.value });
$('optSoftwareRendering').onchange = e => api.setSettings({ softwareRendering: e.target.checked });
$('btnInstallGsi').onclick = async () => {
  const r = await api.installGsi();
  S.gsiCfg = r;
  $('gsiResult').textContent = r.ok ? `Fichier installé · ${r.file}. Relance CS2.` : r.error;
};
$('btnExport').onclick = () => api.exportJson();
