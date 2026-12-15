'use strict';
/* global window, document, localStorage, requestAnimationFrame, MutationObserver, api, S, V, $, showTab, renderAll, renderBatch, renderBatchFiles, renderDuelTable, renderLab, renderKpis */
// Puts the dashboard back where it was when the app was closed: tab, COPE rules,
// sorts, searches, filters, speed-chart picks, spread lab, the chosen duel and
// every scroll position. Saved to localStorage as things change.
// The open demo + player and the Many demos results are restored by main
// (session.json / batch-session.json.gz), from saved analyses, so nothing is re-analyzed.
// Loaded last, after app.js and views.js.
window.Session = (() => {
  const KEY = 'cope.ui.v1';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { saved = {}; }
  let positions = Array.isArray(saved.positions) ? saved.positions : [];
  function rememberDuel(id) {
    const key = S.header?.resumeKey;
    if (!key || !S.analysis || id == null) return;
    const entry = { key, steamid: S.analysis.player.steamid, id, weapon: S.filters.weapon };
    positions = [entry, ...positions.filter(x => x.key !== key)].slice(0, 60);
    saveSoon();
  }
  const scroll = { ...(saved.scroll || {}) };
  const pending = { ...scroll };

  // scrollable areas: the player page, each tab page, each table
  const scrollKey = (el) => el.id || (el.querySelector('table[id]') ? 'wrap:' + el.querySelector('table[id]').id : null);
  const scrollEls = () => [...document.querySelectorAll('#app, section.tab.page, .table-wrap')].filter(scrollKey);
  const visible = (el) => el.offsetParent !== null || el.getClientRects().length > 0;

  function snapshot() {
    for (const el of scrollEls()) if (visible(el) && !(scrollKey(el) in pending)) scroll[scrollKey(el)] = el.scrollTop; // hidden tabs keep their last value
    const sd = {};
    for (const w of Object.keys(V.sd || {})) { const st = V.sd[w]; sd[w] = { players: st.players, showGroups: st.showGroups, refs: st.refs, refsOpen: !!st.refsOpen }; }
    return {
      tab: V.tab, rules: V.rules, allSort: V.allSort, batchSort: V.batchSort,
      allSearch: $('allSearch').value, batchSearch: $('batchSearch').value,
      sd, lab: V.lab, filters: S.filters, sort: S.sort,
      positions,
      scroll,
    };
  }
  let timer = null, live = false;
  function save() { clearTimeout(timer); timer = null; try { localStorage.setItem(KEY, JSON.stringify(snapshot())); } catch { /* full or blocked */ } }
  function saveSoon() { if (!live) return; clearTimeout(timer); timer = setTimeout(save, 250); }

  // scroll positions come back once the content under them is tall enough
  let observer = null;
  function applyScroll() {
    for (const el of scrollEls()) {
      const k = scrollKey(el);
      if (!(k in pending) || !visible(el)) continue;
      if (el.scrollHeight - el.clientHeight >= pending[k] - 1 || pending[k] === 0) { el.scrollTop = pending[k]; delete pending[k]; }
    }
    if (!Object.keys(pending).length && observer) { observer.disconnect(); observer = null; }
  }
  function startScrollRestore() {
    if (!Object.keys(pending).length) return;
    observer = new MutationObserver(() => requestAnimationFrame(applyScroll));
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    requestAnimationFrame(applyScroll);
    // give up after a while, so a list that got shorter does not jump later on
    setTimeout(() => { for (const k of Object.keys(pending)) delete pending[k]; if (observer) { observer.disconnect(); observer = null; } }, 20000);
  }
  // the user scrolling first wins over a position still waiting
  document.addEventListener('wheel', (e) => { const el = e.target.closest && e.target.closest('#app, section.tab.page, .table-wrap'); if (el) delete pending[scrollKey(el)]; }, { capture: true, passive: true });

  function restore() {
    if (saved.rules === 'cope' || saved.rules === 'all') { V.rules = saved.rules; $('copeRules').checked = V.rules === 'cope'; }
    if (saved.allSort) V.allSort = saved.allSort;
    if (saved.batchSort) V.batchSort = saved.batchSort;
    if (saved.allSearch) $('allSearch').value = saved.allSearch;
    if (saved.batchSearch) $('batchSearch').value = saved.batchSearch;
    for (const w of Object.keys(saved.sd || {})) if (V.sd && V.sd[w]) Object.assign(V.sd[w], saved.sd[w]);
    if (saved.lab) {
      Object.assign(V.lab, saved.lab);
      if ($('labWeapon').querySelector(`option[value="${V.lab.weapon}"]`)) $('labWeapon').value = V.lab.weapon;
      $('labCrouch').checked = !!V.lab.crouch; $('labSpeed').value = V.lab.pct;
    }
    if (saved.filters) {
      Object.assign(S.filters, saved.filters, { weapon: '' }); // the weapon list comes with the analysis
      $('fOutcome').value = S.filters.outcome || ''; $('fMove').value = S.filters.move || ''; $('fOpening').checked = !!S.filters.opening;
    }
    if (saved.sort) S.sort = saved.sort;
    if (S.analysis) { renderKpis(); renderDuelTable(); }
    renderAll();
    // Many demos: the list and its last results, saved by main
    api.getSession().then((s) => {
      if (s && Array.isArray(s.batchFiles) && s.batchFiles.length && !V.batchFiles.length) V.batchFiles = s.batchFiles;
      window.Session.ready = true;
      renderBatchFiles();
      if (s && s.batch && !V.batch) { V.batch = s.batch; $('btnBatchCsv').disabled = false; renderBatch(); }
      startScrollRestore();
    }, () => { window.Session.ready = true; startScrollRestore(); });
  }

  // which duel (and weapon filter) to reopen for this player, once
  function forPlayer(steamid) {
    const back = positions.find(item => item.key === S.header?.resumeKey && item.steamid === steamid);
    return back ? { duel: back.id, weapon: back.weapon || '' } : null;
  }

  for (const ev of ['click', 'change', 'input']) document.addEventListener(ev, saveSoon, true);
  document.addEventListener('scroll', saveSoon, true);
  window.addEventListener('beforeunload', save);
  live = true;
  return { ready: false, restore, save, forPlayer, rememberDuel };
})();
window.Session.restore();
