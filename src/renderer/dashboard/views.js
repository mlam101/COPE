'use strict';
/* global window, document, F, Charts, Spread, Stats, api, S, $, tip */
// The COPE views: tabs, all-players table, many-demo groups, spread lab.
// Loaded after app.js (shares its top-level api, S, $, tip).
const V = {
  tab: 'home', rules: 'cope', // COPE rules on by default
  allRows: null, allSort: { k: 'duels', dir: -1 },
  batchFiles: [], batch: null, batchSort: { k: 'duels', dir: -1 },
  lab: { pct: 52, weapon: 'ak47', crouch: false },
};
const svgEl = Charts.el;

// ------------------------------------------------------------- tabs + rules toggle
function showTab(name) {
  if (name === 'player' && S.analysis) name = 'review';
  if (name === 'review' && !S.analysis) name = 'player';
  if (!S.header && ['player', 'all'].includes(name)) name = 'home';
  if (name!==V.tab) window.CopeNav?.remember();
  document.body.dataset.view = name;
  document.body.classList.toggle('at-home', name === 'home');
  if (name === 'home') renderRecent();
  V.tab = name;
  document.querySelectorAll('#tabs button[data-tab]').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === name);
    b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  });
  document.querySelectorAll('section.tab').forEach((s) => (s.hidden = s.id !== 'tab-' + name));
  window.Review?.tab(name);
  window.CopeNav?.paint();
  if (name === 'all' && !V.allRows && S.header && !V.allRunning) runAll();
  if (name === 'lab') renderLab();
  if (name === 'batch' && V.batch) renderBatch();
  if (name === 'batch') $('toTrends').hidden = !S.analysis;

}
$('toTrends').onclick = () => window.Review.open('trends');
document.querySelectorAll('#tabs button[data-tab]').forEach((b) => (b.onclick = () => b.dataset.tab==='review' ? window.Review.open('match') : showTab(b.dataset.tab)));
$('copeRules').onchange = (e) => {
  V.rules = e.target.checked ? 'cope' : 'all';
  renderAll();
  if (V.batch) renderBatch();
  if (S.analysis) renderKpis();
};
// every player of a new demo is analyzed straight away, in the background
api.on('demo:loaded', () => { V.allRows = null; V.allToken = (V.allToken || 0) + 1; renderAll(); runAll(); });
api.getState(true).then((st) => { if (st.header && !V.allRows) runAll(); });

// ------------------------------------------------------------- shared COPE table
function fmtCell(kind, v) {
  if (v == null) return '<span class="dim">–</span>';
  if (kind === 'p') return F.pct(v, 1);
  if (kind === 'f') return v.toFixed(v >= 100 ? 0 : 1);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
/** rows: [{ name, steamid?, group?, demos?, all:{..}, cope:{..} }] */
function copeTable(table, rows, sort, opts = {}) {
  const extra = opts.extra || [];
  const cols = [['name', 'Player', 's', ''], ...extra, ...Stats.COLUMNS];
  const q = (opts.search || '').toLowerCase();
  const val = (r, k) => (k === 'name' || extra.some((e) => e[0] === k) ? r[k] : r[V.rules][k]);
  const list = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.group || '').toLowerCase().includes(q))
    .sort((a, b) => {
      const x = val(a, sort.k), y = val(b, sort.k);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
    });
  table.innerHTML = `<thead><tr>${cols.map(([k, label, kind, title]) => `<th data-k="${k}" class="${kind === 's' ? '' : 'num'}${sort.k === k ? ' sorted' : ''}" title="${F.esc(title)}">${F.esc(label)}${sort.k === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
    <tbody>${list.map((r, i) => `<tr data-i="${rows.indexOf(r)}">${cols.map(([k, , kind]) => kind === 's'
    ? `<td class="${k === 'name' || k === 'group' ? 'name' : ''}">${F.esc(r[k] ?? '')}</td>`
    : `<td class="num">${fmtCell(kind, val(r, k))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="dim center">No players</td></tr>`}</tbody>`;
  table.querySelectorAll('th').forEach((th) => (th.onclick = () => {
    const k = th.dataset.k;
    Object.assign(sort, { k, dir: sort.k === k ? -sort.dir : k === 'name' || k === 'group' ? 1 : -1 });
    copeTable(table, rows, sort, opts);
  }));
  if (opts.onRow) table.querySelectorAll('tbody tr[data-i]').forEach((tr) => (tr.onclick = () => opts.onRow(rows[+tr.dataset.i])));
}
const csvRows = (rows, extra) => rows.map((r) => ({ name: r.name, ...Object.fromEntries(extra.map((k) => [k, r[k]])), ...r[V.rules] }));
const ruleSuffix = () => (V.rules === 'cope' ? '-cope-rules' : '');

// ------------------------------------------------------------- all players (one demo)
async function runAll() {
  if (V.allRunning) return;
  const token = V.allToken;
  V.allRunning = true;
  $('btnAllRun').disabled = true;
  $('allHint').textContent = "Analyzing players…";
  const r = await api.analyzeAll();
  V.allRunning = false;
  $('btnAllRun').disabled = false;
  if (token !== V.allToken) { runAll(); return; } // a newer demo was loaded meanwhile
  if (!r.ok) { $('allHint').textContent = r.error === 'No demo loaded' ? "Open a demo to start." : r.error; return; }
  V.allRows = r.rows;
  renderAll();
}
function renderAll() {
  $('btnAllCsv').disabled = !V.allRows?.length;
  renderSpeedDist('all');
  if (!V.allRows) { $('allTable').innerHTML = ''; $('allHint').textContent = V.allRunning ? "Analyzing players…" : S.header ? "Analyzing players…" : "Open a demo to start."; return; }
  $('allHint').innerHTML = `${V.allRows.length} players · ${V.rules === 'cope' ? '<b>COPE rules</b> · rifles and Deagle, shots in the 2 s before a kill' : 'all duels and all weapons'} · click a row for that player’s duels`;
  copeTable($('allTable'), V.allRows, V.allSort, {
    search: $('allSearch').value,
    onRow: (row) => { api.selectPlayer(row.steamid); window.Review.open('replay'); },
  });
}
$('btnAllRun').onclick = () => { if (!V.allRunning) { V.allRows = null; runAll(); } };
$('allSearch').oninput = renderAll;
$('btnAllCsv').onclick = () => V.allRows && api.exportCsv(`COPE-players${ruleSuffix()}.csv`, Stats.toCsv(csvRows(V.allRows, []), ['name']));

// ------------------------------------------------------------- many demos / groups
const base = (p) => String(p).split(/[\\/]/).pop();
function renderBatchFiles() {
  // A restored result may predate the last edit to the file selection.
  const previous = V.batch;
  if (V.batch && (V.batch.demos.length !== V.batchFiles.length ||
    V.batchFiles.some(({file, group}, i) => file !== V.batch.demos[i].file || group !== V.batch.demos[i].group))) {
    V.batch = null;
    V.sd.batch.players = [];
    $('batchResults').hidden = true;
    $('batchSearch').value = '';
  }
  $('btnBatchCsv').disabled = !V.batch?.players.length;
  const groups = new Map();
  for (const f of V.batchFiles) { if (!groups.has(f.group)) groups.set(f.group, []); groups.get(f.group).push(f); }
  $('batchNotice').textContent = groups.size === 1 ?
    'One group selected. Choose another group name or add a different folder to compare groups.' : '';
  if (previous && !V.batch && groups.size > 1) $('batchNotice').textContent = 'Run the analysis again to update the results.';
  let h = [...groups].map(([g, fs]) => `<div class="bf-group"><div class="bf-head"><b class="nm">${F.esc(g)}</b><span class="dim">${fs.length} demo${fs.length > 1 ? 's' : ''}</span><button class="btn small" data-edit-group="${F.esc(g)}">Edit</button><button class="link" data-rm="${F.esc(g)}" title="Remove this group">✕</button></div>
    <div class="bf-list">${fs.slice(0, 6).map((f) => `<span class="nm">${F.esc(base(f.file))}</span>`).join('')}${fs.length > 6 ? `<span class="dim">+${fs.length - 6} more</span>` : ''}</div></div>`).join('');
  $('batchFiles').innerHTML = h || '<div class="dim">No demos added yet.</div>';
  $('batchFiles').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { V.batchFiles = V.batchFiles.filter((f) => f.group !== b.dataset.rm); renderBatchFiles(); }));
  $('btnBatchRun').disabled = !V.batchFiles.length;
  if (window.Session && window.Session.ready) api.saveBatchFiles(V.batchFiles); // remembered for next start
}
function batchBusy(busy) {
  $('btnBatchIndexed').disabled = $('btnBatchAdd').disabled = $('btnBatchFolder').disabled = busy;
  $('btnBatchRun').disabled = busy || !V.batchFiles.length;
  $('batchFiles').inert = busy;
}
const batchKey = file => file.replaceAll('\\', '/').toLowerCase();
function appendBatch(files) {
  if (!files?.length) return;
  const seen = new Set(V.batchFiles.map(f => batchKey(f.file)));
  for (const entry of files) {
    const key = batchKey(entry.file);
    if (seen.has(key)) continue;
    seen.add(key);
    V.batchFiles.push(entry);
  }
  renderBatchFiles();
}

function setupIndexedChooser() {
  const drawer = $('indexedChooser'), list = $('indexedRows'), search = $('indexedFind');
  const group = $('indexedGroup'), all = $('indexedAll'), form = $('indexedConfirm');
  const selected = new Set(), imported = new Map();
  let editing = null, available = [], visible = [];

  function updateCount() {
    const count = visible.filter(row => selected.has(row.file)).length;
    all.disabled = !visible.length;
    all.checked = count > 0 && count === visible.length;
    all.indeterminate = count > 0 && count < visible.length;
    $('indexedCount').textContent = selected.size;
    const conflict = editing !== null && V.batchFiles.some(f => f.group !== editing && f.group === group.value.trim());
    $('indexedConflict').hidden = !conflict;
    $('indexedMinimum').hidden = editing === null || selected.size > 0;
    form.querySelector('button').disabled = !selected.size || conflict || (editing !== null && !group.value.trim());
  }

  function refresh() {
    const members = new Map(V.batchFiles.map(entry => [batchKey(entry.file), entry]));
    const index = new Map(window.Pool.sources().filter(row => row.state === 'ready')
      .map(row => [batchKey(row.file), row]));
    // Include manually added recordings even when they are outside the index.
    const options = new Map([...imported, ...index]);
    if (editing !== null) {
      for (const [key, entry] of members) options.set(key, {...index.get(key), file: entry.file});
    }
    const ready = [...options.values()];
    const owner = row => members.get(batchKey(row.file))?.group;
    const rank = row => owner(row) === editing ? 0 : owner(row) == null ? 1 : 2;
    if (editing !== null) ready.sort((a, b) => rank(a) - rank(b));
    available = ready.filter(row => editing !== null || owner(row) == null);
    const paths = new Set(available.map(row => row.file));
    for (const file of selected) if (!paths.has(file)) selected.delete(file);
    const query = search.value.trim().toLowerCase();
    const matches = ready.filter(row =>
      [base(row.file), row.map, ...(row.players || []).map(p => p.name)].some(s => s?.toLowerCase().includes(query)));
    // A bulk selection must never move recordings out of another group.
    visible = matches.filter(row => paths.has(row.file) && rank(row) !== 2);
    const pending = window.Pool.counts().todo > 0;
    $('indexedPending').hidden = !pending;
    $('indexedEmpty').hidden = ready.length > 0 || pending;
    $('indexedNone').hidden = ready.length === 0 || matches.length > 0;
    list.innerHTML = matches.map(({file, map}) => {
      const included = !paths.has(file);
      const source = members.get(batchKey(file))?.group;
      const move = editing !== null && source != null && source !== editing;
      return `<label class="pickerDemo">
        <input type="checkbox" value="${F.esc(file)}" ${included ? 'disabled' : selected.has(file) ? 'checked' : ''}>
        <span class="nm" title="${F.esc(file)}">${F.esc(base(file))}<small>${F.esc(map || '')} · ${F.esc(baseFolder(file))}</small></span>
        ${included ? '<small>Already added</small>' : ''}
        ${move ? `<small class="transfer">Move from <b class="nm">${F.esc(source)}</b></small>` : ''}
      </label>`;
    }).join('');
    updateCount();
  }

  const baseFolder = file => file.split(/[\\/]/).at(-2) || base(file);
  function openChooser(name = null) {
    editing = name;
    const edit = name !== null;
    search.value = '';
    group.value = name ?? '';
    group.required = edit;
    for (const el of drawer.querySelectorAll('[data-edit-only]')) el.hidden = !edit;
    for (const el of drawer.querySelectorAll('[data-add-only]')) el.hidden = edit;
    $('indexedBrowseError').hidden = true;
    imported.clear();
    selected.clear();
    if (edit) for (const entry of V.batchFiles) if (entry.group === name) selected.add(entry.file);
    refresh();
    drawer.showModal();
    list.scrollTop = 0;
  }
  $('btnBatchIndexed').onclick = () => openChooser();
  $('batchFiles').addEventListener('click', event => {
    const button = event.target.closest('[data-edit-group]');
    if (button) openChooser(button.dataset.editGroup);
  });
  $('indexedBrowse').onclick = async () => {
    const browse = $('indexedBrowse');
    browse.disabled = true;
    $('indexedBrowseError').hidden = true;
    try {
      const files = await api.pickBatch(false);
      if (!files?.length || !drawer.open) return;
      const paths = new Map(available.map(row => [batchKey(row.file), row.file]));
      for (const {file} of files) {
        const key = batchKey(file);
        if (!paths.has(key)) imported.set(key, {file});
        selected.add(paths.get(key) || file);
      }
      search.value = '';
      refresh();
      list.scrollTop = 0;
    } catch {
      $('indexedBrowseError').hidden = false;
    } finally {
      browse.disabled = false;
    }
  };
  group.oninput = updateCount;
  window.addEventListener('poolchange', () => { if (drawer.open) refresh(); });
  search.oninput = refresh;
  all.onchange = () => {
    for (const row of visible) {
      if (all.checked) selected.add(row.file);
      else selected.delete(row.file);
    }
    refresh();
  };
  list.onchange = ({target}) => {
    if (target.checked) selected.add(target.value);
    else selected.delete(target.value);
    updateCount();
  };
  form.onsubmit = event => {
    event.preventDefault();
    updateCount();
    if (form.querySelector('button').disabled) return;
    const name = group.value.trim();
    const files = available.filter(row => selected.has(row.file));
    if (editing === null) {
      appendBatch(files.map(({file}) => ({file, group: name || baseFolder(file)})));
    } else {
      const current = new Set(V.batchFiles.map(entry => entry.file));
      V.batchFiles = V.batchFiles.filter(entry => entry.group !== editing || selected.has(entry.file))
        .map(entry => selected.has(entry.file) ? {...entry, group: name} : entry);
      for (const {file} of files) if (!current.has(file)) V.batchFiles.push({file, group: name});
      renderBatchFiles();
    }
    drawer.close();
  };
}
setupIndexedChooser();

async function addBatch(folders) {
  batchBusy(true);
  try {
    appendBatch(await api.pickBatch(folders));
  } catch {
    $('batchNotice').textContent = 'Could not open the selection. Check file access and try again.';
  } finally {
    batchBusy(false);
  }
}
$('btnBatchAdd').onclick = () => addBatch(false);
$('btnBatchFolder').onclick = () => addBatch(true);
let batchTimer, batchProgress;
function showBatchProgress(value) {
  if (!batchTimer) return;
  batchProgress = value;
  const { index, count, name, stage, done, total } = value;
  const labels = {
    cache: 'Checking saved analyses',
    read: 'Reading match',
    movement: 'Reading player movement',
    players: 'Analyzing duels',
    complete: 'Preparing comparison',
  };
  $('batchCount').textContent = Messages.local('Demo') + ' ' + (index + 1) + ' / ' + count;
  $('batchName').textContent = name;
  $('batchStep').textContent = Messages.local(labels[stage]) +
    (total ? ' · ' + done + '/' + total + Messages.local(' players') : '…');
  // Two passes per uncached recording. The tick reader reports completed
  // player groups. Never advance on a timer while the parser is busy.
  const part = total ? (done / total + Number(stage === 'players')) / 2 : Number(stage === 'complete');
  Experience.setMeter($('batchMeter'), index + part, count);
}
api.on('batch:progress', showBatchProgress);
api.on('settings', () => { if (batchProgress) showBatchProgress(batchProgress); });
$('btnBatchRun').onclick = async () => {
  if (batchTimer || !V.batchFiles.length) return;
  batchBusy(true);
  $('batchNotice').textContent = '';
  $('batchProgress').hidden = false;
  const started = performance.now();
  $('batchElapsed').textContent = '0 s';
  batchTimer = setInterval(() => {
    $('batchElapsed').textContent = Math.floor((performance.now() - started) / 1000) + ' s';
  }, 1000);
  showBatchProgress({index: 0, count: V.batchFiles.length, name: base(V.batchFiles[0].file), stage: 'cache'});
  try {
    const r = await api.runBatch(V.batchFiles);
    if (!r.ok) throw Error(r.error);
    V.batch = r.result;
    $('batchNotice').textContent = '';
    $('btnBatchCsv').disabled = !V.batch.players.length;
    renderBatch();
  } catch (e) {
    $('batchNotice').textContent = 'Could not compare demos. Check the selected files.';
  } finally {
    clearInterval(batchTimer);
    batchTimer = batchProgress = null;
    $('batchProgress').hidden = true;
    batchBusy(false);
  }
};
$('btnBatchCsv').onclick = () => V.batch && api.exportCsv(`COPE-groups${ruleSuffix()}.csv`, Stats.toCsv(csvRows(V.batch.players, ['group', 'demos']), ['name', 'group', 'demos']));
$('batchSearch').oninput = () => V.batch && renderBatchTable();

const GROUP_METRICS = [
  { k: 'inaccuratePct', title: 'Bullets fired while running', sub: 'share of measured bullets above 34% of max speed', kind: 'p' },
  { k: 'firstShotInaccuratePct', title: 'First bullet fired while running', sub: 'share of duels', kind: 'p' },
  { k: 'inaccurateHitPct', title: 'Lucky shots', sub: 'running bullets that still did damage', kind: 'p' },
  { k: 'adadPct', title: 'AD-AD strafing', sub: 'duels with 2+ left/right reversals', kind: 'p' },
  { k: 'medianStillMs', title: 'Time standing still before the shot', sub: 'median ms at accurate speed before the first bullet', kind: 'ms' },
  { k: 'hitPct', title: 'Bullets that hit', sub: 'share of all bullets', kind: 'p' },
];
function hbars(container, items, kind) {
  const max = Math.max(...items.map((i) => i.value || 0), kind === 'p' ? 0.05 : 1);
  container.innerHTML = items.map((it) => `<div class="hb" title="${F.esc(it.name)}: ${it.value == null ? 'no data' : kind === 'p' ? F.pct(it.value, 1) : Math.round(it.value) + ' ms'} · ${it.n} demos">
    <span class="hb-name">${F.esc(it.name)}</span>
    <span class="hb-track"><span class="hb-bar" style="width:${it.value == null ? 0 : Math.max(1.5, (it.value / max) * 100)}%"></span></span>
    <span class="hb-val">${it.value == null ? '–' : kind === 'p' ? F.pct(it.value, 1) : Math.round(it.value) + ' ms'}</span></div>`).join('');
}
function speedHistChart(container, hist) {
  container.innerHTML = '';
  const W = container.clientWidth || 260, H = 120, m = { l: 4, r: 4, t: 14, b: 18 };
  const svg = svgEl('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': 'Where on the speed graph bullets were fired' }, container);
  const total = hist.reduce((a, b) => a + b, 0) || 1;
  const share = hist.map((n) => n / total);
  const max = Math.max(...share, 0.01);
  const bw = (W - m.l - m.r) / hist.length;
  // accurate zone (0-34%)
  svgEl('rect', { x: m.l, y: m.t, width: bw * 3.4, height: H - m.t - m.b, fill: 'var(--zone)' }, svg);
  share.forEach((v, i) => {
    const h = (v / max) * (H - m.t - m.b), x = m.l + i * bw + 1, y = H - m.b - h;
    svgEl('rect', { x, y, width: bw - 2, height: h, rx: Math.min(3, h / 2), fill: i < 3 ? 'var(--zone-edge)' : i === 3 ? 'var(--ink-2)' : 'var(--series-2)' }, svg);
    if (v >= 0.02) svgEl('text', { x: x + (bw - 2) / 2, y: y - 3, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = Math.round(v * 100);
  });
  for (const p of [0, 34, 100]) svgEl('text', { x: m.l + (p / 100) * (W - m.l - m.r), y: H - 4, 'text-anchor': p === 0 ? 'start' : p === 100 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = p + '%';
}
function bulletsGrid(r) {
  if (r.inaccuratePct == null) return { cells: '', running: '–', lucky: '–' };
  // 100 bullets: how many were fired while running and how many of those did damage
  const running = Math.round((r.inaccuratePct || 0) * 100);
  const lucky = Math.round(running * (r.inaccurateHitPct || 0));
  let cells = '';
  for (let i = 0; i < 100; i++) cells += `<i class="${i < lucky ? 'b-lucky' : i < running ? 'b-run' : 'b-acc'}"></i>`;
  return { cells, running, lucky };
}
// ------------------------------------------------------------- speed-distribution card
// One card per tab ("batch": groups + players of many demos, "all": players of the loaded demo).
// Lines: groups (batch only), players picked from the dropdown or the table, and reference sets
// (donk, CS2 Pro, FACEIT levels...) from shared/pro-speed-reference.js, drawn dashed.
const LINE_COLORS = ['#f2c94c', '#5b8def', '#1fb89a', '#e76624', '#c06bd8', '#e85d75', '#9bd14b', '#4dd0e1', '#ffab91', '#b39ddb'];
const REF_COLORS = { donk: '#ff4d6d', 'cs2-pro': '#ffffff', karrigan: '#a0a0ff', 'faceit-challenger': '#ffb74d', 'faceit-10': '#81c784', 'faceit-6-9': '#64b5f6', 'faceit-3-5': '#90a4ae', 'csgo-pro': '#ce93d8', 'csgo-2750': '#bcaaa4' };
const REF = (window.ProSpeedRef && window.ProSpeedRef.sets) || [];
const playerKey = (p) => `${p.group || ''}|${p.steamid}`;
V.sd = {
  batch: { players: [], showGroups: true, refs: ['donk', 'cs2-pro'] },
  all: { players: [], showGroups: false, refs: ['donk', 'cs2-pro'] },
};
const SD_CARD = { batch: 'speedDistCard', all: 'speedDistCardAll' };
function renderSpeedDist(where) {
  const card = $(SD_CARD[where]);
  const st = V.sd[where], rk = V.rules;
  const rows = where === 'batch' ? (V.batch ? V.batch.players : []) : (V.allRows || []);
  const groups = where === 'batch' && V.batch ? [...V.batch.groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : [];
  if (!rows.length) { card.hidden = true; return; }
  card.hidden = false;
  const byKey = new Map(rows.map((p) => [playerKey(p), p]));
  st.players = st.players.filter((k) => byKey.has(k)); // drop players no longer in the results
  const multiGroup = groups.length > 1;
  const own = [
    ...(st.showGroups ? groups.map((g) => ({ name: g.name, stats: g[rk], kind: 'group' })) : []),
    ...st.players.map((k) => { const p = byKey.get(k); return { name: multiGroup ? `${p.name} (${p.group})` : p.name, stats: p[rk], kind: 'player', key: k }; }),
  ].map((l, i) => ({ ...l, color: LINE_COLORS[i % LINE_COLORS.length] }));
  const refs = REF.filter((r) => st.refs.includes(r.id)).map((r) => ({ name: r.name, kind: 'ref', id: r.id, color: REF_COLORS[r.id] || '#ccc', dash: true, first: r.first, every: r.every }));
  const lines = [...own, ...refs];
  const picked = new Set(st.players);
  const options = [...rows].filter((p) => !picked.has(playerKey(p)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    .map((p) => `<option value="${F.esc(playerKey(p))}">${F.esc(p.name)}${multiGroup ? ' · ' + F.esc(p.group) : ''} · ${(p[rk] && p[rk].shotsFired) || 0} shots</option>`).join('');
  const chip = (l) => `<span class="sd-chip${l.kind === 'group' ? ' sd-group' : ''}"><i class="${l.dash ? 'sd-dash' : ''}" style="background:${l.color}"></i><span class="${l.kind === 'ref' ? '' : 'nm'}">${F.esc(l.name)}</span>${l.kind === 'player' ? ` <button class="link sd-rm" data-rm="${F.esc(l.key)}" title="Remove">✕</button>` : l.kind === 'ref' ? ` <button class="link sd-rm" data-rmref="${l.id}" title="Remove">✕</button>` : ''}</span>`;
  const refBoxes = REF.map((r) => `<label class="chk"><input type="checkbox" data-ref="${r.id}"${st.refs.includes(r.id) ? ' checked' : ''}> ${F.esc(r.name)}</label>`).join('');
  card.innerHTML = `<div class="card-head"><h2>Speed when the bullet left the gun</h2>
      <div class="filters"><select class="sd-add"><option value="">Add player…</option>${options}</select>
      ${groups.length ? `<label class="chk"><input type="checkbox" class="sd-groups"${st.showGroups ? ' checked' : ''}> Groups</label>` : ''}
      ${st.players.length ? '<button class="btn small sd-clear">Clear players</button>' : ''}</div></div>
    <p class="hint">Share of bullets per 5% of the weapon's top speed · shaded = running · pick players${groups.length ? ' or groups' : ''} and compare them with pros (dashed).</p>
    <details class="sd-refs"><summary>Compare with pros &amp; skill groups</summary><div class="sd-ref-list">${refBoxes}</div>
      <div class="hint">Reference data: <a href="#" class="sd-src">pirateswap.com/data-jeff</a> (917 CS2 maps; rifles + Deagle, 2 s before each kill).${rk === 'cope' ? '' : ' <b>Turn on COPE rules</b> for a like-for-like comparison.'}</div></details>
    <div class="legend">${lines.map(chip).join('') || '<span class="dim">Add a player above, or click one in the table.</span>'}</div>
    <div class="speed-dist"><div><div class="sd-title">First bullet</div><div class="chart-box sd-first"></div></div>
    <div><div class="sd-title">Every bullet</div><div class="chart-box sd-every"></div></div></div>`;
  const redraw = () => renderSpeedDist(where);
  card.querySelector('.sd-add').onchange = (e) => { if (e.target.value) { st.players.push(e.target.value); redraw(); } };
  const g = card.querySelector('.sd-groups'); if (g) g.onchange = (e) => { st.showGroups = e.target.checked; redraw(); };
  const c = card.querySelector('.sd-clear'); if (c) c.onclick = () => { st.players = []; redraw(); };
  card.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { st.players = st.players.filter((k) => k !== b.dataset.rm); redraw(); }));
  card.querySelectorAll('[data-rmref]').forEach((b) => (b.onclick = () => { st.refs = st.refs.filter((id) => id !== b.dataset.rmref); redraw(); }));
  card.querySelectorAll('[data-ref]').forEach((b) => (b.onchange = () => { st.refs = b.checked ? [...st.refs, b.dataset.ref] : st.refs.filter((id) => id !== b.dataset.ref); redraw(); }));
  card.querySelector('.sd-src').onclick = (e) => { e.preventDefault(); if (api.openExternal) api.openExternal(window.ProSpeedRef.source); else window.open(window.ProSpeedRef.source); };
  if (st.refsOpen) card.querySelector('.sd-refs').open = true;
  card.querySelector('.sd-refs').ontoggle = (e) => { st.refsOpen = e.target.open; };
  const series = (key, refKey) => lines.map((l) => ({ name: l.name, color: l.color, dash: l.dash, values: l.kind === 'ref' ? l[refKey] : l.stats && l.stats[key] }));
  requestAnimationFrame(() => {
    Charts.speedDistribution(card.querySelector('.sd-first'), { series: series('firstSpeedDist', 'first'), tooltip: tip, label: 'Speed when the first bullet of a duel left the gun' });
    Charts.speedDistribution(card.querySelector('.sd-every'), { series: series('shotSpeedDist', 'every'), tooltip: tip, label: 'Speed when each bullet left the gun' });
  });
}
// add a player's lines from a players table (click a row in Many demos)
function addSpeedDistPlayer(row) {
  const k = playerKey(row), st = V.sd.batch;
  if (!st.players.includes(k)) st.players.push(k);
  renderSpeedDist('batch');
  $('speedDistCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function renderBatch() {
  const B = V.batch;
  $('batchResults').hidden = false;
  const groups = [...B.groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const rk = V.rules;
  const errs = B.demos.filter((d) => !d.ok);
  $('groupCharts').innerHTML = GROUP_METRICS.map((m, i) => `<div class="card gm"><div class="gm-title">${m.title}</div><div class="gm-sub">${m.sub}</div><div class="gm-bars" id="gm${i}"></div></div>`).join('') +
    `<div class="card gm wide"><div class="gm-title">Where on the speed graph bullets were fired</div><div class="gm-sub">% of bullets by speed (share of the weapon's max). <span class="zone-key">green = accurate zone</span>, orange = running</div><div class="hists">${groups.map((g, i) => `<div><div class="hist-name">${F.esc(g.name)}</div><div id="gh${i}"></div></div>`).join('')}</div></div>` +
    (errs.length ? `<div class="card gm wide errs"><div class="gm-title">${errs.length} demo${errs.length > 1 ? 's' : ''} could not be read</div>${errs.map((d) => `<div class="dim">${F.esc(base(d.file))}: ${F.esc(d.error)}</div>`).join('')}</div>` : '');
  GROUP_METRICS.forEach((m, i) => hbars($('gm' + i), groups.map((g) => ({ name: g.name, value: g[rk][m.k], n: g.demos })), m.kind === 'p' ? 'p' : 'ms'));
  requestAnimationFrame(() => groups.forEach((g, i) => speedHistChart($('gh' + i), g[rk].speedHist || [])));
  renderSpeedDist('batch');
  $('bulletsCard').innerHTML = `<div class="card-head"><h2>Per 100 bullets with known speed</h2><div class="legend"><span><i class="b-acc"></i>fired at accurate speed</span><span><i class="b-run"></i>fired while running, no damage</span><span><i class="b-lucky"></i>fired while running, did damage</span></div></div>
    <div class="bullets">${groups.map((g) => { const b = bulletsGrid(g[rk]); return `<div class="bgroup"><div class="hist-name">${F.esc(g.name)}</div><div class="bgrid">${b.cells}</div><div class="bcap"><b>${b.running}</b> fired while running · <b>${b.lucky}</b> did damage</div></div>`; }).join('')}</div>`;
  renderBatchTable();
}
function renderBatchTable() {
  copeTable($('batchTable'), V.batch.players, V.batchSort, { search: $('batchSearch').value, onRow: addSpeedDistPlayer, extra: [['group', 'Group', 's', 'Parent folder of the demo'], ['demos', 'Demos', 'n', 'Demos this player appears in']] });
}
renderBatchFiles();

// ------------------------------------------------------------- spread lab
const LAB_PRESETS = { 0: 'Standing', 34: 'Crouch-walk', 52: 'Shift-walk', 100: 'Full sprint' };
$('labWeapon').innerHTML = Object.entries(Spread.WEAPONS).map(([k, w]) => `<option value="${k}">${F.esc(w.name)}</option>`).join('');
$('labWeapon').value = V.lab.weapon;
$('labWeapon').onchange = (e) => { V.lab.weapon = e.target.value; renderLab(); };
$('labCrouch').onchange = (e) => { V.lab.crouch = e.target.checked; renderLab(); };
$('labSpeed').oninput = (e) => { V.lab.pct = +e.target.value; renderLab(); };
document.querySelectorAll('.lab-presets button').forEach((b) => (b.onclick = () => { V.lab.pct = +b.dataset.pct; $('labSpeed').value = V.lab.pct; renderLab(); }));

function target(svg, scale) {
  // silhouette in units, crosshair at (0,0) on the head, y up
  const g = svgEl('g', { class: 'target' }, svg);
  for (const [x0, y0, x1, y1] of Spread.RECTS) svgEl('rect', { x: x0 * scale, y: -y1 * scale, width: (x1 - x0) * scale, height: (y1 - y0) * scale, rx: 1.5 * scale }, g);
  svgEl('circle', { cx: 0, cy: 0, r: Spread.HEAD_R * scale }, g);
}
function rangeCard(container, range, mrad) {
  const radius = Spread.radiusAt(mrad, range.units);
  const sim = Spread.simulate(radius, 4000, 7);
  const half = Math.max(radius * 1.08, 80); // units visible either side of the crosshair
  const W = 240, s = W / 2 / half;
  container.innerHTML = `<div class="rc-head"><b>${range.name} range</b><span class="dim">${range.units} units</span></div>`;
  const svg = svgEl('svg', { width: W, height: W, viewBox: `${-W / 2} ${-W / 2} ${W} ${W}`, class: 'chart rc-svg', role: 'img', 'aria-label': `${range.name} range spread` }, container);
  target(svg, s);
  svgEl('circle', { cx: 0, cy: 0, r: radius * s, fill: 'none', stroke: 'var(--critical)', 'stroke-width': 1.5 }, svg);
  for (const [x, y, h] of sim.pts) svgEl('circle', { cx: x * s, cy: -y * s, r: 2.2, class: h ? (h === 'head' ? 'b-head' : 'b-body') : 'b-miss' }, svg);
  svgEl('path', { d: 'M-6,0H6M0,-6V6', stroke: 'var(--accent)', 'stroke-width': 1.5 }, svg);
  const lbl = svgEl('text', { x: -W / 2 + 8, y: -W / 2 + 16, class: 'axis-label' }, svg);
  lbl.textContent = `circle radius ${radius.toFixed(radius < 10 ? 1 : 0)} u`;
  const stats = document.createElement('div');
  stats.className = 'rc-stats';
  stats.innerHTML = `<div><span>First bullet hits</span><b>${F.pct(sim.hit, sim.hit < 0.1 ? 1 : 0)}</b></div><div><span>Headshot</span><b>${F.pct(sim.head, sim.head < 0.1 ? 1 : 0)}</b><span class="dim">${Spread.oneIn(sim.head)}</span></div>`;
  container.appendChild(stats);
}
function labCurve(container, w) {
  container.innerHTML = '';
  const W = container.clientWidth || 520, H = 210, m = { l: 44, r: 12, t: 24, b: 28 };
  const svg = svgEl('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': 'Movement inaccuracy by speed' }, container);
  const maxI = Spread.inaccuracy(w, 100, false) * 1.05;
  const x = (p) => m.l + (p / 100) * (W - m.l - m.r), y = (v) => H - m.b - (v / maxI) * (H - m.t - m.b);
  svgEl('rect', { x: x(0), y: m.t, width: x(34) - x(0), height: H - m.t - m.b, fill: 'var(--zone)' }, svg);
  for (let i = 0; i <= 4; i++) {
    const v = (maxI / 4) * i;
    svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--grid)' }, svg);
    svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = v.toFixed(0);
  }
  for (const p of [0, 34, 52, 100]) svgEl('text', { x: x(p), y: H - 8, 'text-anchor': p === 0 ? 'start' : p === 100 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = p + '%';
  svgEl('text', { x: m.l + 4, y: m.t + 12, class: 'axis-label zone-label' }, svg).textContent = 'no penalty';
  let d = '';
  for (let p = 0; p <= 100; p += 0.5) d += (p ? 'L' : 'M') + x(p).toFixed(1) + ',' + y(Spread.inaccuracy(w, p, V.lab.crouch)).toFixed(1);
  svgEl('path', { d, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2 }, svg);
  const cur = Spread.inaccuracy(w, V.lab.pct, V.lab.crouch);
  svgEl('line', { x1: x(V.lab.pct), x2: x(V.lab.pct), y1: m.t, y2: H - m.b, stroke: 'var(--accent)', 'stroke-dasharray': '3 3' }, svg);
  svgEl('circle', { cx: x(V.lab.pct), cy: y(cur), r: 5, fill: 'var(--accent)', stroke: 'var(--surface)', 'stroke-width': 2 }, svg);
  svgEl('text', { x: m.l - 6, y: 10, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = 'mrad';
}
function renderLab() {
  const w = Spread.WEAPONS[V.lab.weapon];
  const pct = V.lab.pct;
  $('labPct').textContent = pct + '%';
  $('labPct').className = 'lab-big ' + (pct <= 34 ? 'acc' : 'mov');
  $('labSpeedText').textContent = `${Math.round((w.maxSpeed * pct) / 100)} u/s of ${w.maxSpeed}${LAB_PRESETS[pct] ? ' · ' + LAB_PRESETS[pct] : ''}`;
  document.querySelectorAll('.lab-presets button').forEach((b) => b.classList.toggle('on', +b.dataset.pct === pct));
  const mrad = Spread.inaccuracy(w, pct, V.lab.crouch);
  const wrap = $('labRanges');
  wrap.innerHTML = '';
  for (const r of Spread.RANGES) { const c = document.createElement('div'); c.className = 'range-card'; wrap.appendChild(c); rangeCard(c, r, mrad); }
  if ($('labCurve').offsetWidth) requestAnimationFrame(() => labCurve($('labCurve'), w));
  $('labParams').innerHTML = `<div class="params"><b>${F.esc(w.name)}</b>
    <label>max speed <input type="number" data-p="maxSpeed" value="${w.maxSpeed}" step="5" min="50"></label>
    <label>base (mrad) <input type="number" data-p="base" value="${w.base}" step="0.5" min="0"></label>
    <label>full-run penalty (mrad) <input type="number" data-p="move" value="${w.move}" step="5" min="0"></label></div>`;
  $('labParams').querySelectorAll('input[data-p]').forEach((inp) => (inp.onchange = () => { w[inp.dataset.p] = Math.max(0, +inp.value || 0); renderLab(); }));
}
window.addEventListener('resize', () => { if ($('labCurve').offsetWidth) renderLab(); if (V.tab === 'batch' && V.batch) renderBatch(); });
renderLab();
