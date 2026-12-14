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
  $('btnOpen').disabled = $('btnOpen2').disabled = on;
  $('recentList').inert = on;
  $('tab-home').setAttribute('aria-busy', String(on));
}
function reportOpen(result) {
  if (result?.canceled) showStatus('');
  if (result?.error) showStatus(result.error, { error: true, detail: result.detail });
}
async function renderRecent() {
  const request = ++recentRequest;
  try {
    const [rows, found] = await Promise.all([api.recentDemos(), api.discover?.().catch(() => []) || []]);
    if (request !== recentRequest) return;
    libraryRows = Array.isArray(rows) ? rows : [];
    const paths = new Set(libraryRows.map(r => r.file.toLowerCase()));
    libraryRows.push(...found.filter(r => !paths.has(r.file.toLowerCase())));
    drawRecent();
  } catch { showStatus('Historique indisponible. Tu peux toujours ouvrir un fichier .dem.', { error: true }); }
}
function demoTitle(name) {
  return String(name).replace(/^cope-(.+)-[0-9a-f]{16}\.dem$/i, '$1.dem');
}
function drawRecent() {
  const query = $('demoSearch').value.toLocaleLowerCase().trim();
  const onlyStars = $('favorites').getAttribute('aria-pressed') === 'true';
  const list = $('recentList');
  list.replaceChildren();
  $('recent').hidden = !libraryRows.length;
  $('guide').hidden = !!libraryRows.length;
  for (const item of libraryRows) {
    if ($('sourceFilter').value && $('sourceFilter').value !== (item.discovered ? 'discovered' : 'history')) continue;
    const file = demoTitle(item.file.split(/[\\/]/).pop());
    const starred = stars.has(item.file);
    if ((onlyStars && !starred) || ![file, item.map, item.name].join(' ').toLocaleLowerCase().includes(query)) continue;
    const li = node('li');
    const star = node('button', starred ? '★' : '☆', 'star');
    star.setAttribute('aria-pressed', String(starred));
    star.title = (starred ? 'Retirer des favoris' : 'Ajouter aux favoris') + ' · ' + file;
    star.setAttribute('aria-label', star.title);
    star.onclick = () => {
      const index = [...list.children].indexOf(li);
      if (starred) stars.delete(item.file); else stars.add(item.file);
      try { localStorage.setItem('cope.favorites', JSON.stringify([...stars])); }
      catch { showStatus('Impossible d’enregistrer les favoris sur ce PC.', { error: true }); }
      drawRecent();
      (list.children[index]?.querySelector('.star') || $('favorites')).focus();
    };
    const open = node('button', null, 'open-recent');
    open.title = item.file;
    const label = (item.map || 'CS2').replace(/^(de|cs)_/, '');
    const title = node('span', null, 'demo-info');
    title.append(node('b', file), node('small', [item.discovered && 'Détectée · à analyser', item.rounds && item.rounds + ' manches', item.name && 'Dernier joueur · ' + item.name].filter(Boolean).join('     /     ')));
    const action = item.missing ? 'Retrouver…' : item.active ? 'Retour aux duels' : item.name ? 'Reprendre' : 'Ouvrir';
    const date = item.openedAt || item.savedAt;
    const info = item.missing ? 'Fichier introuvable' : date ? new Date(date).toLocaleDateString(S.settings?.language || 'fr', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    open.append(node('span', label, 'map-name'), title, node('span', info, item.missing ? 'missing' : 'when'), node('span', action + '   ›', 'go'));
    window.Experience?.thumbnail(open.firstChild, label);
    open.onclick = async () => {
      if (opening) return;
      if (item.missing) return openDemo();
      if (item.active && S.header) return showTab('player');
      setOpening(true);
      try { reportOpen(await api.openRecent(item.file)); }
      catch { showStatus('Ouverture impossible. Sélectionne à nouveau le fichier.', { error: true }); }
      finally { setOpening(false); }
    };
    li.append(star, open);
    list.append(li);
  }
  $('demoCount').textContent = list.childElementCount;
  $('noResults').hidden = !!list.childElementCount;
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
  if (document.querySelector('dialog[open]') || e.altKey || e.shiftKey) return;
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
    items.sort((a,b)=>String(a.name).localeCompare(String(b.name),'fr',{sensitivity:'base'}));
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
    heading.append(node('span',s.name || 'Équipe '+(i+1),s.name ? 'club-name' : null),node('small',String(members.length)));
    section.append(heading);
    addPlayers(section,members);
  });
  if (players.size) {
    const rest=node('details',null,'unassigned');
    rest.open=!container.children.length;
    const title=node('summary','Autres profils');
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
  if (!teams.childElementCount) teams.textContent = 'Aucun joueur détecté dans cette démo. Essaie un autre fichier.';
  $('roster').hidden = false;
  $('waiting').hidden = true;
}
renderRecent();
