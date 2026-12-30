'use strict';
/* global $, S, api, showTab, showStatus, openDemo, setFollow, followingPlayback */
let libraryRows = [], recentRequest = 0, opening = false;
const stars = new Set();
try {
  const saved = JSON.parse(localStorage.getItem('cope.favorites') || '[]');
  if (Array.isArray(saved)) for (const file of saved) stars.add(file);
} catch { /* Local storage can be disabled. */ }

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function setOpening(on) {
  opening = on;
  document.body.classList.toggle('opening', on);
  $('btnOpen').disabled = $('btnOpen2').disabled = $('fromLink').disabled = on;
  $('recentList').inert = on;
  $('tab-home').setAttribute('aria-busy', String(on));
}
function reportOpen(result) {
  if (result?.canceled) showStatus('');
  if (result?.error) showStatus(result.error, { error: true, detail: result.detail });
}
async function renderRecent(verify = true) {
  const request = ++recentRequest;
  try {
    const [rows, found] = await Promise.all([api.recentDemos(), api.discover?.().catch(() => []) || []]);
    if (request !== recentRequest) return;
    const items = Array.isArray(rows) ? rows : [];
    const paths = new Set(items.map(r => r.file.toLowerCase()));
    items.push(...found.filter(r => !paths.has(r.file.toLowerCase())));
    const files = new Set(items.map(r => r.file));
    if (verify) for (const row of Pool.sources()) files.add(row.file);
    const pathsToCheck = [...files], stamps = new Map();
    for (let i = 0; i < pathsToCheck.length; i += 5000) {
      for (const [file, identity] of await api.poolStamp(pathsToCheck.slice(i, i + 5000)))
        stamps.set(file, identity);
    }
    if (request!==recentRequest)return;
    if (verify) Pool.verifyFiles(stamps);
    if (request !== recentRequest) return;
    libraryRows=Pool.merge(items,stamps);
    drawRecent();
  } catch { showStatus("History unavailable. You can still open a .dem file.", { error: true }); }
}
window.addEventListener('focus', () => {
  if (V.tab === 'home' && !opening && !document.querySelector('dialog[open]')) renderRecent();
});
function qualityLabel(q) {
  if (!q.total) return Messages.local('No shots');
  if (q.status !== 'ready') return Messages.local('Local estimates');
  const percent = new Intl.NumberFormat(document.documentElement.lang, {
    style: 'percent', maximumFractionDigits: 2, roundingMode: 'floor',
  }).format(q.judged / q.total);
  return Messages.local('Coverage') + ' ' + percent;
}
function renderQuality(q) {
  const button = $('dataQuality');
  button.hidden = !q;
  if (!q) return;
  const t = Messages.local;
  button.textContent = qualityLabel(q);
  button.dataset.state = !q.total ? 'empty' : q.judged === q.total ? 'full' : 'partial';
  button.title = t('Shot data quality') + ' · ' + q.judged + ' / ' + q.total;
  $('qualityTitle').textContent = t('Shot data quality');
  $('qualityScope').textContent = t('All players, from the end of freeze time to the end of each round.');
  const counts = $('qualityCounts');
  counts.replaceChildren();
  for (const [label, value] of [
    ['Gunshots recorded', q.total], ['Speed and limit measured', q.measured],
    ['Measured with a verdict', q.judged], ['Missing measurement or verdict', q.total - q.judged],
  ]) counts.append(node('span', t(label)), node('b', value.toLocaleString(document.documentElement.lang)));
  $('qualityNote').textContent = t(!q.total ? 'No eligible gunshots in this demo.' :
    q.status !== 'ready' ? 'Shot analysis unavailable. Local speed estimates are excluded from coverage.' :
      'Coverage counts shots with speed, limit and a known verdict. It does not measure aim accuracy.');
}
new MutationObserver(()=>{
  if ($('poolInfo')) drawRecent();
  if (S.header) renderQuality(S.header.meta.coverage);
}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
function demoTitle(name) {
  return String(name).replace(/^(?:duellens|cope)-(.+)-[0-9a-f]{16}\.dem$/i, '$1.dem');
}
const poolText=Messages.local;
let searching = false, searchMessage = '';
function showSearchProgress(message) {
  searchMessage = message;
  if ($('findMissingStatus')) $('findMissingStatus').textContent = message;
}
api.on('review:search', ({checked, found}) => {
  if (searching) showSearchProgress(poolText("Files scanned") + ' · ' + checked + '   /   ' +
    poolText("Matches found") + ' · ' + found);
});
async function findMissing() {
  if (searching) return;
  const missing = Pool.sources().filter(row => row.state === 'missing' && row.key)
    .map(({file, key, identity}) => ({file, key, identity}));
  if (!missing.length) return;
  searching = true;
  searchMessage = poolText("Searching the folder and subfolders…");
  librarySummary();
  try {
    const result = await api.findMissing(missing);
    if (!result) { searchMessage = ''; return; }
    const applied = Pool.relink(result.matches);
    const paths = new Map(applied.map(m => [m.oldFile, m.file]));
    for (const [from, to] of paths) if (stars.delete(from)) stars.add(to);
    if (applied.length) {
      localStorage.setItem('cope.favorites', JSON.stringify([...stars]));
      Session.relink(applied);
      for (const item of V.batchFiles) if (paths.has(item.file)) item.file = paths.get(item.file);
      for (const item of V.batch?.demos || []) if (paths.has(item.file)) item.file = paths.get(item.file);
      if (V.batchFiles.length) renderBatchFiles();
    }
    searchMessage = poolText("Demos reconnected") + ' · ' + applied.length + ' / ' + missing.length;
    if (result.skipped) searchMessage += ' · ' + poolText("Skipped") + ' ' + result.skipped;
    if (result.historySaved === false) searchMessage += ' · ' + poolText("Could not save the updated history.");
  } catch {
    searchMessage = poolText("Could not complete the search. Check folder access and try again.");
  } finally {
    searching = false;
    await renderRecent();
    librarySummary();
  }
}
function librarySummary(){
  const target=$('poolInfo'),{enabled,ready,todo,working,stopped,notice}=Pool.counts();
  $('sourceFilter').querySelector('[value="ready"]').textContent = poolText("Indexed demos") + ' (' + ready + ')';
  const head=node('div',null,'pool-summary');
  const label=node('div');
  label.append(node('b',poolText("Cross-match tracking") +
    (Pool.sources().length ? '   ·   '+enabled+' / '+Pool.sources().length+poolText(" demos included") : '')),
    node('small',poolText("Index a player’s demos to see their trends in Analysis.")));
  if(todo)label.append(node('small',poolText("Analyzing both teams")+'   ·   '+ready+' / '+Pool.sources().length+'   ·   '+(working?.file.split(/[\\/]/).pop()||poolText("Waiting"))));
  if(notice)label.append(node('small',notice));
  const missing = Pool.sources().filter(row => row.state === 'missing' && row.key).length;
  if (missing && !searching) label.append(node('small',poolText("Missing demos")+' · '+missing+' — '+poolText("Choose their new folder. Subfolders are included.")));
  if (searching || searchMessage) {
    const status = node('small', searchMessage);
    status.id = 'findMissingStatus';
    status.setAttribute('role','status');
    label.append(status);
  }
  head.append(label);
  if (missing || searching) {
    const find = node('button', searching ? poolText("Cancel") : poolText("Find missing demos…"), searching ? 'btn' : 'btn primary');
    find.id = 'findMissing';
    find.onclick = searching ? () => api.cancelSearch() : findMissing;
    head.append(find);
  }
  if(todo){
    const pause=node('button',stopped?poolText("Resume"):poolText("Pause after demo"),'btn');
    pause.onclick=Pool.pause;head.append(pause);
  }
  const add=node('button',poolText("＋ Index demos"),'btn');
  add.onclick=Pool.pick;head.append(add);target.replaceChildren(head);
}
function drawRecent() {
  librarySummary();
  const query = $('demoSearch').value.toLocaleLowerCase().trim();
  const onlyStars = $('favorites').getAttribute('aria-pressed') === 'true';
  const list = $('recentList');
  list.replaceChildren();
  LibrarySelection.begin();
  $('empty').classList.toggle('returning', libraryRows.some(r => !r.discovered || r.pool));
  $('recent').classList.toggle('empty-library', !libraryRows.length);
  $('recent').hidden = false;
  $('guide').hidden = !!libraryRows.length;
  for (const item of libraryRows) {
    const source=$('sourceFilter').value;
    if(source==='ready'&&item.pool?.state!=='ready'||source==='outside'&&item.pool)continue;
    if(source==='pool'&&!item.pool||source==='history'&&(item.discovered||item.poolOnly)||source==='discovered'&&!item.discovered)continue;
    const file = demoTitle(item.file.split(/[\\/]/).pop());
    const starred = stars.has(item.file);
    if ((onlyStars && !starred) || ![file, item.map, item.name,...(item.pool?.players||[]).map(p=>p.name)].join(' ').toLocaleLowerCase().includes(query)) continue;
    const li = node('li');
    const star = node('button', starred ? '★' : '☆', 'star');
    star.setAttribute('aria-pressed', String(starred));
    star.title = (starred ? 'Retirer des favoris' : 'Ajouter aux favoris') + ' · ' + file;
    star.setAttribute('aria-label', star.title);
    star.onclick = () => {
      const index = [...list.children].indexOf(li);
      if (starred) stars.delete(item.file); else stars.add(item.file);
      try { localStorage.setItem('cope.favorites', JSON.stringify([...stars])); }
      catch { showStatus("Could not save favorites on this PC.", { error: true }); }
      drawRecent();
      (list.children[index]?.querySelector('.star') || $('favorites')).focus();
    };
    const open = node('button', null, 'open-recent');
    open.title = item.file;
    const map = item.pool?.map || item.map;
    const label = (map || 'CS2').split('/').pop().replace(/^(de|cs)_/, '');
    const title = node('span', null, 'demo-info');
    title.append(node('b', file), node('small', [item.discovered && !item.pool && "Discovered · ready to analyze", item.rounds && item.rounds + ' rounds', item.name && 'Last player · ' + item.name].filter(Boolean).join('     /     ')));
    const r=item.pool;
    const player=S.analysis?.player;
    const found=r?.players?.find(p=>p.steamid===player?.steamid);
    const infoLabel=r?.state==='ready'?
      [r.enabled?poolText("Indexed"):poolText("Indexed · excluded"), r.players.length+poolText(" players"),
      found ? player.name+' · '+found.duels.length+' duels' : player && poolText("Selected player absent")].filter(Boolean).join('     /     '):
      r?Pool.stateText(r):poolText("Not indexed");
    const badge=node('small',item.missing ? item.file : infoLabel,item.missing ? 'nm' : 'pool-tag');
    if(r?.players)badge.title=r.players.map(p=>p.name+' · '+p.duels.length).join('\n');
    title.append(badge);
    if (item.coverage && !item.missing) {
      const q = item.coverage;
      const summary = node('small', qualityLabel(q) + ' · ' + q.judged + ' / ' + q.total, 'coverage-summary');
      summary.title = Messages.local('Shot data quality');
      title.append(summary);
    }
    const action = item.missing ? 'Locate…' : item.active ? poolText("Back to match") : item.name ? 'Resume' : 'Open';
    const date = item.openedAt || item.savedAt;
    const info = item.missing ? "File not found" : date ? new Date(date).toLocaleDateString(S.settings?.language || 'en', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    open.append(node('span', label, 'map-name'), title, node('span', info, item.missing ? 'missing' : 'when'), node('span', action + '   ›', 'go'));
    window.Experience?.thumbnail(open.firstChild, map, label, title.children[1]);
    open.onclick = async () => {
      if (opening) return;
      if (item.missing) return openDemo();
      if (item.active && S.header) return window.Review.open('match');
      setOpening(true);
      try { reportOpen(await api.openRecent(item.file)); }
      catch { showStatus("Could not open. Select the file again.", { error: true }); }
      finally { setOpening(false); }
    };
    li.append(LibrarySelection.checkbox(item,file),star, open);
    if (!item.missing) {
      const reveal = node('button', null, 'reveal-demo');
      reveal.type = 'button';
      reveal.title = poolText('Show in folder') + ' · ' + file;
      reveal.setAttribute('aria-label', reveal.title);
      reveal.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M2 19V5a1 1 0 0 1 1-1h6l3 3h7a1 1 0 0 1 1 1v3M2 19l3-8h17l-3 9H3z"/></svg>';
      reveal.onclick = async () => {
        if (await api.showInFolder(item.file).catch(() => false)) return;
        await renderRecent();
        showStatus(poolText('Cannot locate this demo. Check its location.'), {error:true});
      };
      li.append(reveal);
    }
    const retry=r&&['missing','changed','failed'].includes(r.state);
    const actionButton=node('button',!r?poolText("Index"):retry?poolText("Retry"):r.enabled?poolText("Exclude from tracking"):poolText("Include in tracking"),'pool-action');
    actionButton.title=r&&!retry?poolText("Change tracking for both teams and keep the demo indexed."):poolText("Index all players");
    actionButton.disabled=!!item.missing;
    actionButton.onclick=()=>r&&!retry?Pool.toggle(r):Pool.add([item.file]);
    const controls=node('div',null,'pool-buttons');
    if (!item.missing) controls.append(actionButton);
    if(r){
      const remove=node('button',poolText("Remove from index"),'pool-remove');
      remove.onclick=()=>LibrarySelection.confirmRemoval([r]);
      controls.append(remove);
    }
    li.append(controls);
    list.append(li);
  }
  LibrarySelection.finish();
  $('demoCount').textContent = list.childElementCount;
  $('noResults').hidden = !libraryRows.length || !!list.childElementCount;
}
$('demoSearch').oninput = drawRecent;
$('sourceFilter').onchange = drawRecent;
$('favorites').onclick = () => {
  $('favorites').setAttribute('aria-pressed', String($('favorites').getAttribute('aria-pressed') !== 'true'));
  drawRecent();
};
$('resetSearch').onclick = () => {
  $('demoSearch').value = '';
  $('sourceFilter').value = '';
  $('favorites').setAttribute('aria-pressed', 'false');
  drawRecent();
  $('demoSearch').focus();
};
$('resumeLast').onchange = e => api.setSettings({ resumeLast: e.target.checked });
$('btnHelp').onclick = $('findDemo').onclick = () => $('help').showModal();
$('errorDetail').onclick = () => $('diagnostic').showModal();
document.addEventListener('keydown', e => {
  if (isEditingText(e) || document.querySelector('dialog[open]') || e.altKey || e.shiftKey) return;
  if (e.key === 'F1') $('btnHelp').click();
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') $('btnOpen').click();
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    showTab('home');
    if (!$('recent').hidden) $('demoSearch').focus();
  } else return;
  e.preventDefault();
});

function drawSquads(container,header,makeButton) {
  const players = new Map(header.players.map(p=>[p.steamid,p]));
  const squads = header.squads || [2,3].map(side=>({
    ids:header.players.filter(p=>p.team===side).map(p=>p.steamid)
  }));
  container.replaceChildren();
  const addPlayers=(section,items)=>{
    items.sort((a,b)=>String(a.name).localeCompare(String(b.name),document.documentElement.lang,{sensitivity:'base'}));
    for (const p of items) {
      const button=makeButton(p);
      button.value=p.steamid;
      section.append(button);
      players.delete(p.steamid);
    }
    container.append(section);
  };
  squads.forEach((s,i)=>{
    const members=s.ids.map(id=>players.get(id)).filter(Boolean);
    if (!members.length) return;
    const section=node('section',null,'squad squad-'+i);
    const heading=node('h3');
    heading.append(node('span',s.name || 'Team '+(i+1),s.name ? 'club-name' : null),node('small',String(members.length)));
    section.append(heading);
    addPlayers(section,members);
  });
  if (players.size) {
    const rest=node('details',null,'unassigned');
    rest.open=!container.children.length;
    const title=node('summary',"Other profiles");
    title.append(node('small',' ('+players.size+')'));
    rest.append(title);
    addPlayers(rest,[...players.values()]);
  }
}
function showRoster(header) {
  const teams = $('teams');
  drawSquads(teams,header,p=>{
    const button = node('button', null, 'pick');
    button.append(node('span', (p.name || '?').slice(0, 1).toUpperCase()), node('b', p.name || p.steamid), node('span', '›'));
    button.onclick = () => api.selectPlayer(p.steamid);
    return button;
  });
  if (!teams.childElementCount) teams.textContent = "No players detected in this demo. Try another file.";
  $('roster').hidden = false;
  $('waiting').hidden = true;
}
renderRecent();
