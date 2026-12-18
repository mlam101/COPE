'use strict';
async function refreshBookmarks() {
  const list = $('bookmarkList');
  const marks = await api.listBookmarks();
  list.replaceChildren();
  if (!marks.length) list.textContent = "No bookmarks. Pause the demo in CS2 to save a moment.";
  for (const mark of marks) {
    const row = document.createElement('li');
    const open = document.createElement('button'), remove = document.createElement('button');
    open.className = 'btn open-mark'; remove.className = 'btn';
    const seconds = Math.floor(mark.tick / mark.tickrate);
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const info = document.createElement('span');
    info.className = 'nm';
    info.textContent = [mark.name, mark.player, mark.map, time].filter(Boolean).join(' · ');
    const speed = document.createElement('span');
    speed.textContent = mark.rate ? mark.rate + '×' : 'Keep speed';
    open.append(info, ' · ', speed);
    open.title = mark.file + ' · tick ' + mark.tick;
    open.onclick = async () => {
      $('bookmarkNotice').textContent = "Waiting for CS2…";
      open.disabled = true;
      try {
        const r = await api.openBookmark(mark.id);
        if (!r.ok) { $('bookmarkNotice').textContent = r.error; return; }
        window.Review.open('replay');
        syncDuel(true, r.tick);
        $('bookmarks').close();
      } finally { open.disabled = false; }
    };
    remove.textContent = "Remove"; remove.setAttribute('aria-label', "Remove bookmark · " + info.textContent);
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
  $('bookmarkNotice').textContent = r.ok ? "Bookmark saved." : r.error;
  if (r.ok) { $('bookmarkName').value = ''; await refreshBookmarks(); }
};
