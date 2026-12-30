'use strict';
/* global window, document, F, Charts, api, node */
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
    showStatus(file ? "Opening demo…" : "Choose a .dem file…", { busy: true });
    reportOpen(await (file ? api.openDemoFile(file) : api.openDemo()));
  } catch { showStatus("Could not open the file. Check access.", { error: true }); }
  finally { setOpening(false); }
}
function openDemoFile(file) {
  if (!/\.(dem|zip|7z|rar|bz2)$/i.test(file.name)) {
    showStatus("Open a .dem file or a ZIP, RAR, 7Z or BZ2 archive.", { error: true });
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
  replayButton.querySelector('span').textContent = replayPending ? "Starting CS2…" :
    connected ? "Replay connected · Open demo" :
    replayPhase === 'idle' ? "Launch CS2 in replay mode" : "Connecting to CS2…";
  if (status.error) showStatus(status.error, { error: true });
  else if (replayPhase === 'idle' && ['connected', 'connecting', 'retry'].includes(previous))
    { showStatus("Replay session ended."); if (previous==='connected' || previous==='retry') window.FocusPanel?.open(true); }
  else if (previous === 'retry' && connected) showStatus("Reconnected to CS2.");
}
api.on('replay:status', updateReplay);
replayButton.onclick = async () => {
  if (replayPending) return;
  replayPending = true;
  updateReplay({ phase: replayPhase });
  try {
    const result = await api.startReplay();
    if (!result.ok) showStatus(result.error, { error: true });
    else if (result.saved === false) showStatus("Session started. Automatic reconnection after restart is unavailable.", { error: true });
    else showStatus("Replay mode · Exit CS2 and restart from Steam before online play.");
  } catch { showStatus("Could not start replay mode.", { error: true }); }
  finally { replayPending = false; updateReplay({ phase: replayPhase }); }
};
$('btnOverlay').onclick = async () => setOverlayBtn(await api.toggleOverlay());
$('btnSettings').onclick = () => openSettings();
function updatePlayerPicker() {
  const active = S.loading || S.analysis?.player;
  const button = $('playerSelect');
  button.value = active?.steamid || '';
  $('playerName').textContent = active ? active.name || active.steamid : "Choose a player…";
  button.firstElementChild.textContent = active?.name?.slice(0,1).toUpperCase() || '?';
  for (const b of $('playerChoices').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.value === button.value));
  const lock = $('lockPlayer'), pinned = !!S.sync?.playerLocked;
  lock.disabled = !S.analysis || !!S.loading;
  lock.setAttribute('aria-pressed',String(pinned));
  lock.querySelector('span').textContent = pinned ? "Locked" : "Lock player";
  lock.title = pinned ? "Unlock player" : "Keep this player's duels when the camera switches";
}
$('lockPlayer').onclick = () => api.lockPlayer(S.analysis.player.steamid, !S.sync?.playerLocked);
function isEditingText(e) {
  const el = e.target;
  return e.defaultPrevented || e.isComposing || el.isContentEditable ||
    !!el.closest?.('textarea,[role="textbox"],input:not([type="checkbox"],[type="radio"],[type="range"],[type="button"],[type="color"])');
}
$('playerMenu').addEventListener('keydown', e => {
  if (isEditingText(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
      if (V.tab !== 'review') showTab('player');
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
  if (!on && $('duelGap')) $('detail').replaceChildren(node('p',"Select a duel from the list.",'dim center pad'));
  return api.setSettings({ followSpectated: on });
}
$('followCs2').onchange = e => setFollow(e.target.checked);

function setOverlayBtn(on) { $('btnOverlay').textContent = on ? "Hide overlay" : "Show overlay"; $('btnOverlay').classList.toggle('on', !!on); }

// drag & drop
for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) openDemoFile(f); });

// ------------------------------------------------------------- events from main
api.on('status', (s) => {
  if (s.opening != null) {
    setOpening(s.opening);
    if (s.opening) MatchLoading.start();
    else MatchLoading.clear();
  }
  const text = s.text || '';
  showStatus(s.error || text, { busy: s.busy, error: !!s.error, detail: s.detail });
  if (!s.error && !s.busy && /^(?:\d+ duels for |Analyzed \d+ players|.+ · \d+ rounds · )/.test(s.text))
    $('status').classList.add('match-summary');
});
function showPreparation(p) {
  const label = $('timelineProgress');
  label.hidden = !p;
  label.classList.toggle('warning', !!(p?.failed || p?.error));
  if (!p) return;
  label.textContent = p.error ? "Timeline preparation interrupted" :
    `Timelines ready · ${p.ready}/${p.total}` + (p.failed ? ` · ${p.failed} failed` : '');
}
api.on('timeline:progress', showPreparation);
api.on('demo:loaded', (h) => onHeader(h));
function setLoadingPlayer(p) {
  S.loading = p;
  if (!opening) {
    if (p) MatchLoading.start(S.header?.savedPlayers?.includes(p.steamid) ? 1200 : 180);
    else MatchLoading.clear();
  }
  $('tab-review').inert = !!p;
  $('tab-review').setAttribute('aria-busy', String(!!p));
  updatePlayerPicker();
  $('waiting').hidden = !p;
  $('waiting').textContent = p ? 'Preparing duels for ' + p.name + '…' : '';
  $('roster').hidden = !!p || !!S.analysis;
  $('app').hidden = !!p;
}
api.on('player:loading', setLoadingPlayer);
const preparedPlayer = onPlayerSelection((analysis, sync) => {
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
  window.CopeNav?.reset();
  window.Review?.reset();
  window.DuelRadar.reset();
  $('mode').hidden = false;
  setOpening(false);
  MatchLoading.clear();
  showPreparation(null);
  S.sync = null; S.loading = null; S.header = h; S.analysis = null; S.selectedDuel = null;
  $('fileName').innerHTML = `<b>${F.esc(demoTitle(h.meta.file))}</b> · ${F.esc(h.meta.map)} · ${h.rounds.length} rounds`;
  $('fileName').title = demoTitle(h.meta.file);
  $('qualityDetails').hidePopover();
  renderQuality(h.meta.coverage);
  window.Pool?.opened(h);
  fillPlayerMenu(h);
  $('playerPickWrap').hidden = true;
  $('btnOverlay').disabled = true;
  document.body.classList.remove('has-player');
  $('allSearch').value = '';
  document.body.classList.remove('no-demo');
  document.querySelectorAll('#tabs [data-tab]').forEach(b => b.disabled = b.dataset.tab === 'review');
  $('app').hidden = false;
  showRoster(h);
  showTab('player');
  $('kpis').innerHTML = '<div class="kpi-empty">Select a player to analyze their duels.</div>';
  $('duelTable').querySelector('tbody').innerHTML = '';
  $('detail').innerHTML = '';
}

function onAnalysis(a) {
  $('roster').hidden = $('waiting').hidden = true;
  const firstPlayer=!S.analysis;
  S.analysis = a;
  window.FocusPanel?.changed();
  setLoadingPlayer(null);
  document.body.classList.add('has-player');
  $('playerPickWrap').hidden = false;
  $('btnOverlay').disabled = false;
  document.querySelector('[data-tab="review"]').disabled = false;
  $('toTrends').hidden = false;
  const weapons = [...new Set(a.duels.map((d) => d.weapon).filter(Boolean))];
  $('fWeapon').innerHTML = '<option value="">Toutes les armes</option>' + weapons.map((w) => `<option value="${F.esc(w)}">${F.esc(F.weapon(w))}</option>`).join('');
  // Filters belong to the restored player and match.
  const back = window.Session ? window.Session.forPlayer(a.player.steamid) : null;
  for (const [id, key] of Object.entries(duelFilters)) {
    const value = back?.filters?.[key];
    if (id === 'fOpening') $(id).checked = S.filters[key] = !!value;
    else $(id).value = S.filters[key] = Array.from($(id).options).some(o => o.value === value) ? value : '';
  }
  S.selectedDuel = null;
  renderKpis(); renderDuelTable(); renderRounds();
  if ($('accuracyWindow').offsetWidth) renderBuckets();
  const rows = visibleDuels();
  const keep = rows.find(d => d.id === back?.duel);
  if (!syncDuel(true)) selectDuel(keep?.id ?? rows[0]?.id ?? null);
  window.Review?.changed();
  window.CopeNav?.paint();
  if (V.tab==='player' && firstPlayer && !window.CopeNav?.restoring) window.Review?.open('match');
}

// ------------------------------------------------------------- KPIs
function renderKpis() {
  const s = S.analysis.summary;
  const rules = typeof V !== 'undefined' ? V.rules : 'cope';
  const c = (s.cope && s.cope[rules]) || {};
  const tiles = [
    { label: "Duel win rate", value: F.pct(s.winRate), sub: `${s.won}W · ${s.lost}L · ${s.traded}T · ${s.unresolved} no kill`, hero: true },
    { label: "Duel accuracy", value: F.pct(s.accuracy), sub: `${s.hits}/${s.shots} shots hit` },
    { label: "Headshot %", value: F.pct(s.hsRate), sub: `${s.headshots} head hits` },
    { label: "Bullets fired while running", value: F.pct(c.inaccuratePct), sub: `${F.pct(c.inaccurateHitPct)} of these hit`, tip: "Shots fired above 34% of the weapon's max speed (running shots)" },
    { label: "Running first shots", value: F.pct(c.firstShotInaccuratePct), sub: `stopped on ${F.pct(c.firstShotStoppedPct)}` },
    { label: "Opposite key", value: F.pct(s.counterStrafeRate), sub: `avg first shot ${F.num(c.firstShotSpeedAvg)} u/s` },
    { label: "Within speed limit", value: F.ms(c.medianStillMs), sub: `median · 2 s avg ${F.num(c.avgSpeed2s)} u/s` },
    { label: "AD-AD strafing", value: F.pct(c.adadPct), sub: S.analysis.hasButtons ? `APM ${F.num(c.apmAvg)} in duels` : "duels with 2 direction changes" },
    { label: "Median time to kill", value: F.ms(s.medianTimeToKillMs), sub: `1st shot → kill · stop ${F.ms(s.medianStopTimeMs)}` },
    { label: "Shot first", value: F.pct(s.shotFirstRate), sub: `${F.pct(s.winRateWhenShotFirst)} won` },
    { label: "Opening duels", value: `${s.openingWon}/${s.openingDuels}`, sub: "won / played" },
    { label: "Crosshair error", value: s.medianCrosshairErrorDeg != null ? s.medianCrosshairErrorDeg + '°' : '–', sub: "median at first shot" },
  ];
  $('kpis').innerHTML = `<div class="who"><div class="who-name">${F.esc(S.analysis.player.name)}</div><div class="who-sub">${s.duels} duels · ${s.totalShotsFired} shots in the match</div></div>` +
    tiles.map((t) => `<div class="kpi${t.hero ? ' hero' : ''}"${t.tip ? ` title="${t.tip}"` : ''}><div class="kpi-label">${t.label}</div><div class="kpi-value">${t.value}</div><div class="kpi-sub">${t.sub}</div></div>`).join('');
}

// ------------------------------------------------------------- duel table
const duelFilters = { fOutcome: 'outcome', fWeapon: 'weapon', fMove: 'move', fOpening: 'opening' };
function applyDuelFilters() {
  for (const [id, key] of Object.entries(duelFilters))
    S.filters[key] = id === 'fOpening' ? $(id).checked : $(id).value;
  if (window.Review?.filterChanged()) return;
  renderDuelTable();
  renderRounds();
  const rows = visibleDuels();
  if (!followingPlayback()) selectDuel(rows.find(d => d.id === S.selectedDuel)?.id ?? rows[0]?.id ?? null);
}
for (const id of Object.keys(duelFilters)) $(id).onchange = applyDuelFilters;
function resetDuelFilters() {
  for (const id of Object.keys(duelFilters)) {
    if (id === 'fOpening') $(id).checked = false;
    else $(id).value = '';
  }
  applyDuelFilters();
}
$('resetDuels').onclick = () => {
  if (!window.Review?.tableActive()) window.Review?.clearScope();
  resetDuelFilters();
  $('fOutcome').focus();
};
document.querySelectorAll('#duelTable th').forEach((th) => th.onclick = () => {
  const k = th.dataset.k;
  if (!k) return;
  S.sort = { k, dir: S.sort.k === k ? -S.sort.dir : 1 };
  renderDuelTable();
  if (window.Review?.tableActive()) return Review.revealSelection();
  if (S.selectedDuel != null) selectDuel(S.selectedDuel);
});

function filteredDuels() {
  const f = S.filters;
  const scope = window.Review?.duelScope();
  return S.analysis.duels.filter((d) => {
    if (scope && !scope(d)) return false;
    if (f.outcome === 'other' ? ['won', 'lost', 'traded'].includes(d.outcome) : f.outcome && d.outcome !== f.outcome) return false;
    if (f.weapon && d.weapon !== f.weapon) return false;
    if (f.move && d.counterStrafe !== f.move) return false;
    if (f.opening && !d.opening) return false;
    return true;
  });
}

function duelOutcome(outcome) {
  const labels = { won: "Won", lost: "Lost", traded: "Traded", unresolved: "No kill",
    enemy_killed_by_other: "Ally kill", died_to_other: "Other death" };
  return { ...F.outcome(outcome), label: labels[outcome] || "Other" };
}
function visibleDuels() {
  const { k, dir } = S.sort;
  return filteredDuels().sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
  });
}
function renderDuelTable() {
  const rows = visibleDuels(), integrated = window.Review?.tableActive();
  const selected = integrated ? Review.selection() : S.selectedDuel;
  $('duelCount').textContent = rows.length + ' / ' + S.analysis.duels.length;
  $('resetDuels').hidden = !Object.values(S.filters).some(Boolean) && (integrated || !window.Review?.duelScope());
  document.querySelectorAll('#duelTable th').forEach(th => {
    th.classList.toggle('sorted', th.dataset.k === S.sort.k);
    th.setAttribute('aria-sort', th.dataset.k !== S.sort.k ? 'none' : S.sort.dir > 0 ? 'ascending' : 'descending');
  });
  $('duelTable').querySelector('tbody').innerHTML = rows.map((d) => {
    const o = duelOutcome(d.outcome);
    const pips = d.shots.slice(0, 12).map((s) => F.shotOK(s) == null ? '<span title="Unknown speed">?</span>' : F.shotOK(s) ? `<i class="pip ${s.hit ? 'hit' : 'miss'}${s.headshot ? ' hs' : ''}"></i>` : `<i class="pip x ${s.hit ? 'hit' : 'miss'}">✕</i>`).join('') + (d.shots.length > 12 ? '<span class="more">+' + (d.shots.length - 12) + '</span>' : '');
    return `<tr data-id="${d.id}" class="${S.selectedDuel === d.id ? 'sel' : ''}">
      <td class="dim">${integrated ? '<button class="rvNumber ' + o.cls + '" data-duel="' + d.id + '" aria-pressed="' + (selected === d.id) + '">#' + d.id + '</button>' : d.id}</td><td>${integrated ? '<span class="rvWhen"></span>' : ''}${d.round}${d.opening ? ' <span class="op" title="Opening duel of the round">OP</span>' : ''}</td>
      <td class="name">${F.esc(d.enemyName)}</td><td title="${F.esc(F.weapon(d.weapon))}">${F.esc(F.weapon(d.weapon))}</td>
      <td><span class="badge ${o.cls}">${o.icon} ${o.label}</span></td>
      <td class="num"><span class="pips">${pips || '<span class="dim">–</span>'}</span></td>
      <td class="num">${F.pct(d.accuracy)}</td>
      <td class="num ${d.firstShotAccurate === false ? 'bad' : ''}">${F.num(d.firstShotSpeed)}</td>
      <td>${d.counterStrafe ? `<span class="mv ${d.counterStrafe}" title="${F.csLabel[d.counterStrafe]}">${F.csShort[d.counterStrafe]}</span>` : '<span class="dim">–</span>'}</td>
      <td class="num">${F.ms(d.timeToKillMs)}</td><td class="num">${d.damageDealt ?? '–'}</td>
      ${integrated ? '<td class="rvAction">' + Review.sessionButton(d) + '</td>' : ''}</tr>`;
  }).join('') || '<tr><td colspan="12" class="dim center">' +
    (S.analysis.duels.length ? "No duels match these filters." : "No duels for this player.") + '</td></tr>';
  $('duelTable').querySelectorAll('tbody tr[data-id]').forEach((tr) => {
    if (integrated) tr.dataset.preview = tr.dataset.id;
    else tr.onclick = () => inspectDuel(+tr.dataset.id);
  });
  markSelectedRow(selected);
  if (integrated) Review.trackDuels(rows);
  if ($('duelGap')) syncDuel();
}

// ------------------------------------------------------------- duel detail
let detailChart = null;
function markSelectedRow(id) {
  for (const cell of $('roundStrip').querySelectorAll('.cell'))
    cell.setAttribute('aria-pressed', String(+cell.dataset.id === id));
  const rows = $('duelTable').querySelectorAll('tbody tr[data-id]');
  for (const tr of rows) {
    tr.classList.toggle('sel', +tr.dataset.id === id);
    tr.setAttribute('aria-selected', String(+tr.dataset.id === id));
    tr.tabIndex = -1;
  }
  const selected = $('duelTable').querySelector('tr.sel');
  if (rows.length) (selected || rows[0]).tabIndex = 0;
  return selected;
}
function inspectDuel(id) {
  if (followingPlayback()) setFollow(false);
  if (!filteredDuels().some(d => d.id === id)) {
    window.Review?.clearScope();
    resetDuelFilters();
  }
  selectDuel(id);
  const app = $('app').getBoundingClientRect(), detail = $('detail').getBoundingClientRect();
  if (detail.top > app.top + app.height * .65 || detail.top < app.top)
    $('detail').scrollIntoView({block:'start'});
}
function duelContent(d, integrated = false) {
  const o = duelOutcome(d.outcome);
  const metric = (label, value, cls = '') => `<div class="m"><span>${label}</span><b class="${cls}">${value}</b></div>`;
  const versus = `
    <div class="versus">
      <div class="side me"><div class="nm">${F.esc(S.analysis.player.name)}</div><div class="wp">${F.esc(F.weapon(d.weapon))} · ${d.healthStart ?? '–'} HP</div></div>
      <div class="vs"><span class="badge ${o.cls} big">${o.icon} ${o.label}</span>${d.killFlags.length ? `<div class="flags">${d.killFlags.map(F.esc).join(' · ')}</div>` : ''}${d.tradedByName ? `<div class="flags">traded by ${F.esc(d.tradedByName)}</div>` : ''}</div>
      <div class="side en"><div class="nm">${F.esc(d.enemyName)}</div><div class="wp">${F.esc(F.weapon(d.enemyWeapon))} · ${d.enemyHealthStart ?? '–'} HP</div></div>
    </div>
  `;
  const metrics = `    <div class="metrics">
      ${metric("Shots / hits", `${d.shotsFired} / ${d.hits}${d.headshots ? ` (${d.headshots} HS)` : ''}`)}
      ${metric("Accuracy", F.pct(d.accuracy))}
      ${metric("Damage dealt / taken", `${d.damageDealt} / ${d.damageTaken}`)}
      ${metric("Shot first", d.shotFirst ? "Yes" : "No", d.shotFirst ? 'ok' : '')}
      ${metric("First bullet", d.firstShotHit == null ? '–' : d.firstShotHit ? "Hit" : "Miss", d.firstShotHit ? 'ok' : 'bad')}
      ${metric("First shot speed", d.firstShotSpeed != null ? `${d.firstShotSpeed} u/s` : '–', d.firstShotAccurate === false ? 'bad' : 'ok')}
      ${metric("Move", d.counterStrafe ? F.csLabel[d.counterStrafe] + (d.stopTimeMs != null ? ` (${d.stopTimeMs} ms below limit)` : '') : '–', d.counterStrafe === 'moving' ? 'bad' : '')}
      ${metric("Crosshair error", d.crosshairErrorDeg != null ? d.crosshairErrorDeg + '°' : '–')}
      ${metric("Time to damage", F.ms(d.timeToDamageMs))}
      ${metric("Time to kill", F.ms(d.timeToKillMs))}
      ${metric("Opponent shots / hits", `${d.enemyShots} / ${d.enemyHits}`)}
      ${metric('Distance', d.distance != null ? d.distance + ' u' : '–')}
    </div>
  `;
  const shots = `    <div class="sub-head"><h3>Shot log</h3></div>
    <div class="table-wrap short"><table class="mini shots">
      <thead><tr><th>#</th><th>Tick</th><th class="num">Vel</th><th>State</th><th>Hitgroup</th><th class="num">Dmg</th><th class="num" title="How long the player had been at accurate speed when the bullet left the gun">Within speed limit</th><th>Notes</th><th></th></tr></thead>
      <tbody>${d.shots.map((s, i) => `<tr data-shot="${s.tick}">
        <td class="dim">${i + 1}</td><td>${integrated ? `<button class="rvLink" data-shot-seek="${s.tick}">${s.tick}</button>` : s.tick} <span class="dim">+${s.t.toFixed(2)}s</span></td>
        <td class="num" title="${F.num(s.speed, 2)} / ${F.num(s.limit, 2)} u/s">${F.num(s.speed, 1)} <span class="dim">/ ${F.num(s.limit, 1)}</span></td>
        <td><span class="state ${F.shotOK(s) == null ? '' : F.shotOK(s) ? 'acc' : 'mov'}">${F.esc(F.verdict(s))}</span></td>
        <td><span class="res ${s.hit ? 'hit' : 'miss'}">${s.hit ? F.esc((s.hitgroups || []).join(', ') || 'hit') : 'miss'}</span>${s.otherHit ? ' <span class="dim" title="also hit another player">+other</span>' : ''}</td>
        <td class="num">${s.damage || ''}</td>
        <td class="num">${F.stopped(s) != null ? '+' + F.ms(F.stopped(s)) : '<span class="dim">–</span>'}</td>
        <td class="notes">${[F.esc(F.shotNotes(s)), s.taggedSlowdown && '<span class="note-tag" title="Below the movement limit after an enemy hit">tagged</span>', s.targetEvidence === 'aim' && '<span title="Target inferred from aim direction; visibility is unknown">inferred target</span>', s.lucky && (!s.verdict || s.verdict === 'moving') && '<span class="note-lucky" title="Running shot that still did damage">lucky</span>', s.crouched && 'crouch', s.scoped && 'scoped', s.airborne && 'jumping', s.flashed && 'flashed', s.sprayIndex > 1 && 'spray #' + s.sprayIndex].filter(Boolean).join(' · ')}</td>
        <td><button class="link" data-cs-tick="${s.tick}" title="Jump to this shot">▶</button></td></tr>`).join('') || '<tr><td colspan="9" class="dim">No shots by this player in this duel</td></tr>'}</tbody>
    </table></div>`;

  const legend = `<div class="seq-legend"><div class="legend"><b class="seq-title">Shot sequence</b><span><i class="ring"></i>${d.shots.some(s => s.verdict) ? 'Ready to fire' : 'accurate'}</span><span><i class="x"></i>${d.shots.some(s => s.verdict) ? 'Movement, air or recovery' : 'moving'}</span><span><i class="hit"></i>hit</span><span><i class="miss"></i>miss</span><span><i class="hs"></i>headshot</span><span><i class="tag"></i>within the movement limit after a hit</span></div></div>`;
  return { versus, metrics, shots, legend };
}
function selectDuel(id) {
  window.DuelRadar.clear();
  detailChart = null;
  S.selectedDuel = id;
  window.Session?.rememberDuel(id);
  const selected = window.Review?.tableActive() ? null : markSelectedRow(id);
  if (selected?.offsetParent) {
    const wrap = selected.closest('.table-wrap');
    const r = selected.getBoundingClientRect(), w = wrap.getBoundingClientRect();
    if (r.top < w.top + $('duelTable').tHead.offsetHeight || r.bottom > w.bottom)
      wrap.scrollTop += (r.top - w.top) / (S.settings?.fontScale || 1) - wrap.clientHeight / 2;
  }
  const d = S.analysis && S.analysis.duels.find((x) => x.id === id);
  const el = $('detail');
  if (!d) {
    const message = S.analysis?.duels.length && !filteredDuels().length
      ? "Clear filters to see this player’s duels." : "No duels for this player.";
    el.replaceChildren(node('div', message, 'dim center pad'));
    return;
  }
  const tr = S.analysis.tickrate;
  const {versus, metrics, shots, legend} = duelContent(d);
  el.innerHTML = `
    <div class="card-head">
      <h2>Duel ${d.id} <span class="dim">· Round ${d.round}${d.roundTime != null ? ' · ' + F.clock(d.roundTime) + ' into the round' : ''}</span></h2>
      <div class="head-actions">
        <button class="btn small" id="backToDuels">↓ Duel list</button>
        <button class="btn small" id="prevDuel" title="Previous duel">‹</button><button class="btn small" id="nextDuel" title="Next duel">›</button>
        <button class="btn small primary" id="watch2d">▶ 2D replay</button>
        <button class="btn small" id="watch" title="Jump to this duel in the current demo">Watch in CS2</button>
      </div>
    </div>
    ${versus}
    <div class="detail-grid">
      <div>
        <div class="sub-head"><h3>Movement speed and shots</h3>
          <div class="legend"><span><i class="line"></i>Speed</span><span><i class="zone"></i>Below limit (≤34%)</span></div></div>
        <div id="dChart" class="chart-box"></div>
<div id="dSeq" class="chart-box seq" title="Each shot is aligned with its time on the graph."></div>
        ${legend}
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
    ${metrics}${shots}`;

  const events = [];
  if (d.killTick) events.push({ tick: d.killTick, label: 'kill' });
  if (d.deathTick) events.push({ tick: d.deathTick, label: 'death' });
  const draw = () => {
    if (!$('duelRadar') || !$('detail').offsetParent) return;
    // The full board already reads the same positions. Defer the individual
    // radar until it is visible or the board is unavailable.
    const pendingBoard = !!$('rvStage');
    $('duelRadar').hidden = pendingBoard;
    const radar = !pendingBoard && window.DuelRadar.mount($('duelRadar'), d, S.analysis.player, S.header.resumeKey);
    detailChart = Charts.speedChart($('dChart'), { trace: d.speedTrace, shots: d.shots, tickrate: tr, zeroTick: d.firstContactTick, height: 230, events, tooltip: tip,
      playhead: currentTick() != null && currentTick() >= d.startTick && currentTick() <= d.endTick ? currentTick() : null,
      onPreview: (tick) => radar && radar.preview(tick),
      onClick: (tick) => api.gotoTick(tick, false) });
    Charts.firingSequence($('dSeq'), d.shots, { tooltip: tip, x: detailChart && detailChart.x, width: detailChart && detailChart.width });
  };
  requestAnimationFrame(() => { if (S.analysis?.duels.includes(d) && S.selectedDuel === d.id) draw(); });
  $('watch').onclick = () => watchInGame(d);
  $('backToDuels').onclick = () => {
    $('duelTable').closest('.card').scrollIntoView({block:'start'});
    ($('duelTable').querySelector('[tabindex="0"]') || $('fOutcome')).focus({preventScroll:true});
  };
  $('watch2d').onclick = () => window.Review.open('replay');
  const list = visibleDuels();
  const idx = list.findIndex((x) => x.id === d.id);
  $('prevDuel').disabled = idx <= 0;
  $('nextDuel').disabled = idx < 0 || idx === list.length - 1;
  $('prevDuel').onclick = () => list[idx - 1] && inspectDuel(list[idx - 1].id);
  $('nextDuel').onclick = () => list[idx + 1] && inspectDuel(list[idx + 1].id);
  el.querySelectorAll('button.link[data-cs-tick]').forEach((b) => b.onclick = () => api.gotoTick(+b.dataset.csTick, true));
}
window.addEventListener('resize', () => S.selectedDuel != null && !$('tab-player').hidden && selectDuel(S.selectedDuel));
document.addEventListener('keydown', (e) => {
  if (isEditingText(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
      !S.analysis || $('tab-player').hidden || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (!document.querySelector(':popover-open,#coachTip:not([hidden])') && !e.target.matches('select,input')) window.Review.open('match');
    return;
  }
  if (e.target.closest('input,select,dialog,button,#playerMenu')) return;
  if ($('duelGap')) {
    const previous = e.key === 'ArrowUp' || e.key === 'k';
    if (previous || e.key === 'ArrowDown' || e.key === 'j' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) $(previous ? 'prevDuel' : 'nextDuel')?.click();
    }
    return;
  }
  const list = visibleDuels(), idx = list.findIndex((x) => x.id === S.selectedDuel);
  if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); list[idx + 1] && inspectDuel(list[idx + 1].id); }
  if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); list[idx - 1] && inspectDuel(list[idx - 1].id); }
  if (e.key === 'Enter' && list[idx]) $('watch')?.click();
  if (e.target.closest('#duelTable') && ['ArrowDown','ArrowUp','j','k'].includes(e.key))
    $('duelTable').querySelector('.sel')?.focus();
});

// ------------------------------------------------------------- bottom row
function renderBuckets() {
  if (!S.analysis || !$('accuracyWindow').offsetWidth) return;
  renderWeapons();
  AccuracyWindow.render(S.analysis);
}

function renderRounds() {
  const byRound = new Map();
  for (const d of S.analysis.duels) { if (!byRound.has(d.round)) byRound.set(d.round, []); byRound.get(d.round).push(d); }
  const n = S.header.rounds.length;
  const integrated = window.Review?.tableActive();
  const ids = new Set(visibleDuels().map(d => d.id));
  let h = '';
  for (let r = 1; r <= n; r++) {
    const ds = byRound.get(r) || [];
    const split = integrated && Review.sideChanged(r);
    const cells = ds.map(d => {
      const o = duelOutcome(d.outcome);
      const title = '#' + d.id + ' · ' + d.enemyName + ' · ' + F.weapon(d.weapon) + ' · ' + o.label;
      return `<button class="cell ${o.cls}${ids.has(d.id) ? '' : ' faded'}" data-id="${d.id}" aria-pressed="${d.id === (integrated ? Review.selection() : S.selectedDuel)}" title="${F.esc(title)}">${o.icon}</button>`;
    }).join('');
    const number = integrated ? `<button class="rnum" data-scope="${r}" aria-pressed="${Review.roundScope() === r}">${r}</button>` : `<div class="rnum">${r}</div>`;
    h += `<div class="rcol${split ? ' half' : ''}"><div class="cells">${cells}</div>${number}</div>`;
  }
  $('roundStrip').innerHTML = h;
  $('roundStrip').querySelectorAll('.cell').forEach((c) => c.onclick = () =>
    integrated ? Review.pickDuel(+c.dataset.id) : inspectDuel(+c.dataset.id));
}

function renderWeapons() {
  const rows = S.analysis.summary.byWeapon;
  const speed = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });
  $('weaponTable').innerHTML = `<thead><tr><th>Weapon</th><th class="num">Shots</th><th class="num">Acc</th><th class="num">HS</th><th class="num">Accurate spd</th><th class="num">Avg speed at shot (u/s)</th></tr></thead><tbody>` +
    rows.map((w) => `<tr><td>${F.esc(F.weapon(w.weapon))}</td><td class="num">${w.shots}</td><td class="num">${F.pct(w.accuracy)}</td><td class="num">${w.headshots}</td><td class="num">${F.pct(w.accurateShotPct)}</td><td class="num">${w.avgSpeed == null ? '–' : speed.format(w.avgSpeed)}</td></tr>`).join('') + '</tbody>';
}

// ------------------------------------------------------------- sync / status pills
function currentTick() {
  const s = S.sync;
  if (!s || s.anchorTick == null) return null;
  const tickrate = S.analysis?.tickrate || S.header?.meta.tickrate || 64;
  let t = s.anchorTick + ((Date.now() - s.anchorTime) / 1000) * s.rate * tickrate;
  if (s.maxTick != null) t = Math.min(t, s.maxTick);
  return Math.round(window.Coach?.viewTick(S.analysis,t+(s.offsetTicks||0),s) ?? (t+(s.offsetTicks||0)));
}
function followingPlayback() {
  const s = S.sync;
  return $('followCs2').checked && s?.anchorTick != null && !s.awaitingSeek &&
    (s.netcon || (s.gsiAge != null && s.gsiAge < 3000));
}

let jumpingToDuel = false;
async function watchInGame(d, atContact = false) {
  if (jumpingToDuel || S.loading || S.sync?.awaitingSeek || !S.analysis?.duels.includes(d)) return;
  if (!S.sync?.netcon || S.sync.anchorTick == null) {
    showStatus("Open this demo with the replay button at the top, then select this duel.", { error: true });
    replayButton.focus();
    return;
  }
  jumpingToDuel = true;
  updateGapButtons();
  try {
    const result = await api.watchDuel(S.analysis.player.steamid, d.id, d.firstContactTick, { atContact });
    if (!result?.ok && S.analysis?.duels.includes(d))
      showStatus(result?.error || "Seek unavailable. Wait for the demo to sync.", { error: true });
  } catch {
    showStatus("Seek unavailable. Wait for the demo to sync.", { error: true });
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
  panel.querySelector('.gap-status').textContent = busy ? "Seeking…" : '';
}

function renderDuelGap(position, tick) {
  const filtered = Object.values(S.filters).some(Boolean) || !!window.Review?.duelScope();
  const { previous, next } = filtered
    ? window.DemoSync.duelCardAt(filteredDuels(), tick, S.analysis.tickrate) : position;
  const key = [S.analysis.player.steamid, previous?.id, next?.id, filtered].join('/');
  // GSI can publish many times per second. Keep focus and pointer targets stable.
  if ($('duelGap')?.dataset.key === key) return;
  const panel = node('div');
  panel.id = 'duelGap';
  panel.dataset.key = key;
  const heading = node('div', null, 'card-head');
  const title = node('h2');
  title.append(node('span',"Between duels"), ' · ', node('span', S.analysis.player.name, 'nm'));
  heading.append(title);
  if (filtered) heading.append(node('span',"Filters active",'hint'));
  panel.append(heading);
  const nav = node('div', null, 'gap-nav');
  function addTarget(d, forward) {
    const button = node('button', null, 'gap-target');
    button.id = forward ? 'nextDuel' : 'prevDuel';
    button.type = 'button';
    nav.append(button);
    if (!d) {
      button.disabled = true;
      button.textContent = forward ? "No next duel" : "No previous duel";
      return;
    }
    button.dataset.duel = d.id;
    button.title = "Jump to first contact in CS2";
    const direction = node('span', null, 'gap-direction');
    const arrow = node('span',forward ? '→' : '←');
    arrow.setAttribute('aria-hidden','true');
    const label = node('span',(forward ? 'Next duel #' : 'Previous duel #') + d.id);
    direction.append(...(forward ? [label,arrow] : [arrow,label]));
    const meta = node('span', null, 'gap-meta');
    meta.append(node('span',"Round"), ' ' + d.round + ' · ' + F.clock(d.firstContactTick / S.analysis.tickrate));
    const outcome = duelOutcome(d.outcome);
    button.append(direction, node('strong',d.enemyName,'nm'), meta,
      node('span',outcome.icon + ' ' + outcome.label,'badge ' + outcome.cls));
    button.onclick = () => watchInGame(d, true);
  }
  if (previous || next) {
    addTarget(previous, false);
    addTarget(next, true);
    panel.append(nav);
  } else panel.append(node('p',filtered ? "No duels match these filters." :
    "No duels for this player.",'dim'));
  panel.append(node('div',null,'gap-status'));
  $('detail').replaceChildren(panel);
  updateGapButtons();
}

function syncDuel(force = false, confirmedTick = null) {
  if (!S.analysis || S.loading || (confirmedTick == null && !followingPlayback())) return false;
  if (S.sync.noCameraTarget) {
    if (S.selectedDuel != null) selectDuel(null);
    const message = Messages.local("Select a player in the CS2 demo.");
    if ($('detail').textContent !== message) $('detail').textContent = message;
    window.Review?.followDuel(null, null);
    return true;
  }
  const tick = confirmedTick ?? currentTick();
  const position = window.DemoSync.duelCardAt(S.analysis.duels, tick, S.analysis.tickrate);
  const id = (position.active || position.recent)?.id ?? null;
  if (force || S.selectedDuel !== id) {
    selectDuel(id);
  }
  if (id == null) renderDuelGap(position, tick);
  window.Review?.followDuel(id,tick);
  return true;
}
function onSync(s) {
  const changed = s?.playerLocked !== S.sync?.playerLocked;
  const seekChanged = s?.awaitingSeek !== S.sync?.awaitingSeek;
  S.sync = s;
  if (!s) return;
  if (changed) updatePlayerPicker();
  if (seekChanged) updateGapButtons();
  syncDuel();
  const live = s.gsiAge != null && s.gsiAge < 3000;
  const synced = s.anchorTick != null && (s.netcon || live);
  const label = s.aiming ? "Selecting camera…" : s.awaitingSeek ? "Seeking…" : synced ? (s.rate === 0 ? "Paused" : 'Playback · ' + F.playbackRate(s) + '×') :
    s.netcon ? "Waiting for the demo" : live ? "CS2 detected" : "Local analysis";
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
  $('gsiAuto').textContent = !g ? "Automatic installation is off." : g.ok ? `Installed · ${g.file}` : g.error;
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
  if (!await Experience.ask("Clear saved analyses?",
    "This also clears favorites and history. Your .dem files and bookmarks will be kept.", "Clear")) return;
  await api.clearSaved();
  await window.Review?.clearIndex();
  stars.clear();
  localStorage.removeItem('cope.favorites');
  $('savedResult').textContent = "History cleared.";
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
  $('gsiResult').textContent = r.ok ? `Installed · ${r.file}. Restart CS2.` : r.error;
};
$('btnExport').onclick = () => api.exportJson();
