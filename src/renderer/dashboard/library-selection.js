'use strict';
/* global $, DemoPool, Pool, renderRecent, demoTitle */
const LibrarySelection = (() => {
  const selected = new Set();
  const visible = new Map();
  const t = Messages.local;
  const all = $('selectAllDemos');
  let busy = false;

  function targets() {
    return DemoPool.batchTargets([...visible.values()].filter(({ box }) => box.checked).map(({ item }) => item));
  }
  function update() {
    const n = selected.size;
    $('librarySelection').hidden = !visible.size;
    all.checked = !!n && n === visible.size;
    all.indeterminate = !!n && !all.checked;
    $('selectAllLabel').textContent = all.checked
      ? t("Deselect all")
      : t("Select all");
    all.title = t("Only the demos currently shown");
    $('selectionCount').textContent = n ? n + ' / ' + visible.size : '';
    $('clearSelection').hidden = !n || all.checked;
    $('clearSelection').textContent = t("Deselect");
    const groups = targets();
    function action(id, label, count, optional = false) {
      const btn = $(id);
      btn.hidden = !n || (optional && !count);
      btn.disabled = !count || busy;
      btn.textContent = label + ' · ' + count;
    }
    action('bulkIndex', t("Index"), groups.index.length);
    action('bulkExclude', t("Exclude from tracking"), groups.exclude.length);
    action('bulkInclude', t("Include in tracking"), groups.include.length, true);
    action('bulkRemove', t("Remove from index"), groups.remove.length);
  }
  function setSelection(on) {
    selected.clear();
    for (const [file, { box }] of visible) {
      box.checked = on;
      if (on) selected.add(file);
    }
    update();
  }
  function checkbox(item, name) {
    const label = document.createElement('label');
    label.className = 'demo-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = selected.has(item.file);
    box.setAttribute('aria-label', t("Select ") + name);
    box.onchange = () => {
      if (box.checked) selected.add(item.file);
      else selected.delete(item.file);
      update();
    };
    visible.set(item.file, { item, box });
    label.append(box);
    return label;
  }
  function finish() {
    // A changed filter must never leave an invisible demo targeted for removal.
    for (const file of selected) if (!visible.has(file)) selected.delete(file);
    update();
  }
  function confirmRemoval(rows, bulk = false) {
    if (!rows.length || busy) return;
    const dialog = $('removeIndex');
    const n = rows.length;
    $('removeTitle').textContent =
      n === 1
        ? t("Remove this demo from the index?")
        : t("Remove these {count} demos from the index?").replace('{count}', n);
    $('removeHint').textContent =
      n === 1
        ? t(
            "To add it back, click “Index” in My demos.",
          )
        : t("You can index them again in My demos.");
    $('removeName').replaceChildren(
      ...rows.map((row) => {
        const line = document.createElement('span');
        line.textContent = demoTitle(row.file.split(/[\\/]/).pop());
        line.title = row.file;
        return line;
      }),
    );
    dialog.returnValue = '';
    dialog.onclose = async () => {
      if (dialog.returnValue !== 'remove') return;
      busy = true;
      $('recent').inert = true;
      try {
        if (bulk) setSelection(false);
        await Pool.removeMany(rows);
        await renderRecent();
      } finally {
        busy = false;
        $('recent').inert = false;
        update();
      }
    };
    dialog.showModal();
  }
  all.onchange = () => setSelection(all.checked);
  $('clearSelection').onclick = () => setSelection(false);
  $('bulkIndex').onclick = () => {
    const files = targets().index;
    setSelection(false);
    if (files.length) Pool.add(files);
  };
  function track(enabled) {
    const groups = targets();
    setSelection(false);
    Pool.setTracking(enabled ? groups.include : groups.exclude, enabled);
  }
  $('bulkExclude').onclick = () => track(false);
  $('bulkInclude').onclick = () => track(true);
  $('bulkRemove').onclick = () => confirmRemoval(targets().remove, true);
  return { begin: () => visible.clear(), checkbox, finish, confirmRemoval };
})();
