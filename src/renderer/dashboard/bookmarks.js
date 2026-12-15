'use strict';
async function refreshBookmarks() {
  const list = $('bookmarkList');
  const marks = await api.listBookmarks();
  list.replaceChildren();
  if (!marks.length) list.textContent = 'Aucun signet. Mets la démo en pause dans CS2 pour enregistrer un moment.';
  for (const mark of marks) {
    const row = document.createElement('li');
    const open = document.createElement('button'), remove = document.createElement('button');
    open.className = 'btn open-mark'; remove.className = 'btn';
    const seconds = Math.floor(mark.tick / mark.tickrate);
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    open.textContent = [mark.name, mark.player, mark.map, time, mark.rate ? mark.rate + '×' : 'Conserver la vitesse'].filter(Boolean).join(' · ');
    open.title = mark.file + ' · tick ' + mark.tick;
    open.onclick = async () => {
      $('bookmarkNotice').textContent = 'En attente de CS2…';
      open.disabled = true;
      try {
        const r = await api.openBookmark(mark.id);
        if (!r.ok) { $('bookmarkNotice').textContent = r.error; return; }
        showTab('player');
        syncDuel(true, r.tick);
        $('bookmarks').close();
      } finally { open.disabled = false; }
    };
    remove.textContent = 'Supprimer'; remove.setAttribute('aria-label', 'Supprimer ' + open.textContent);
    remove.onclick = async () => {
      const r = await api.removeBookmark(mark.id);
      if (r.ok) await refreshBookmarks(); else $('bookmarkNotice').textContent = r.error;
    };
    row.append(open, remove); list.append(row);
  }
}
$('btnBookmarks').onclick = async () => {
  $('bookmarkNotice').textContent = '';
  $('bookmarks').showModal(); await refreshBookmarks();
};
$('bookmarkForm').onsubmit = async ev => {
  ev.preventDefault();
  const rate = $('bookmarkRate').value;
  const r = await api.addBookmark($('bookmarkName').value, rate ? Number(rate) : null);
  $('bookmarkNotice').textContent = r.ok ? 'Signet enregistré.' : r.error;
  if (r.ok) { $('bookmarkName').value = ''; await refreshBookmarks(); }
};
