'use strict';

// Keep the list separate from the live card, which changes with each shot.
// One set of filters per player, discarded when the recording changes.
function createUpcoming(getState, redraw) {
  const byId = id => document.getElementById(id);
  const panel = byId('upcoming'), list = byId('upList'), choices = byId('upChoices');
  const toggle = byId('upToggle'), filter = byId('upFilter'), clear = byId('upClear');
  const notice = byId('upNotice');
  const tip = byId('upTip');
  const movement = new WeakMap();
  const markers = {
    inside: ['●', 'In window'], outside: ['◆', 'Over limit'],
    air: ['▲', 'Airborne'], unknown: ['?', 'Unknown'],
  };
  const mark = kind => `<i class="up-mark ${kind}">${markers[kind][0]}</i>`;
  const ratio = m => m.known ? m.inside + '/' + m.known : '—';
  const perPlayer = new Map();
  let analysis, filters, duels, matches, first, connected, busy, error;
  const enemyKey = d => String(d.enemy || d.enemyName);
  const resultName = d => ({
    enemy_killed_by_other: 'Ally kill', died_to_other: 'Other death',
  })[d.outcome] || F.outcome(d.outcome).label;

  function pickButton(key, label, selected) {
    return `<button data-value="${F.esc(key)}" aria-pressed="${selected.has(key)}" title="${F.esc(label)}">${F.esc(label)}</button>`;
  }

  function applyFilters() {
    const { enemies, results, conditions } = filters;
    const checks = DuelMovement.filters.filter(f => conditions.has(f.key));
    matches = duels.filter(d => (!enemies.size || enemies.has(enemyKey(d))) &&
      (!results.size || results.has(d.outcome)) && checks.every(f => f.test(movement.get(d))));
    const count = enemies.size + results.size + conditions.size;
    clear.hidden = !count;
    filter.querySelector('span').textContent = count ? 'Filters · ' + count : 'Filters';
    filter.classList.toggle('applied', !!count);
    first = -1;
    error = null;
  }

  function setPlayer(next) {
    analysis = next;
    duels = [...next.duels].sort((a, b) => a.firstContactTick - b.firstContactTick);
    const id = next.player.steamid;
    for (const d of duels) {
      if (!movement.has(d)) movement.set(d, DuelMovement.summarize(d.shots));
    }
    if (!perPlayer.has(id)) perPlayer.set(id, { enemies: new Set(), results: new Set(), conditions: new Set() });
    filters = perPlayer.get(id);
    const names = new Map(duels.map(d => [enemyKey(d), d.enemyName]));
    byId('upEnemies').innerHTML = [...names].map(([key, name]) =>
      pickButton(key, name, filters.enemies)).join('');
    byId('upResults').innerHTML = Object.entries(F.OUTCOME)
      .filter(([key]) => duels.some(d => d.outcome === key))
      .map(([key, result]) => pickButton(key, result.label, filters.results)).join('');
    byId('upMovement').innerHTML = DuelMovement.filters.map(f =>
      pickButton(f.key, f.label, filters.conditions)).join('');
    applyFilters();
  }

  function hideTip() {
    tip.hidden = true;
  }

  function showTip(row) {
    const d = matches[row.dataset.index];
    if (!d || busy || getState().edit || !row.isConnected) return;
    const m = movement.get(d), shot = d.shots[0];
    const heading = `<div class="up-tip-head"><b>#${d.id} · ${F.esc(d.enemyName)}</b>
      <span>R${d.round} · ${F.clock(d.firstContactTick / analysis.tickrate)}</span></div>`;
    let detail = '';
    if (m.first === 'inside' && Number.isFinite(shot.accurateForMs)) detail = `≈${shot.accurateForMs} ms`;
    if (m.first === 'outside') detail = `+${F.num(shot.speed - shot.limit, 1)} u/s`;
    tip.innerHTML = heading + (!shot ? 'No shots fired' : `
      <div class="up-tip-line"><b>Movement accuracy</b><strong>${ratio(m)}${m.known ? ' · ' + F.pct(m.inside / m.known) : ''}</strong></div>
      <div class="up-sequence">${m.sequence.map(mark).join('')}</div>
      <div class="up-legend">${Object.keys(markers).filter(k => m.sequence.includes(k))
        .map(k => `<span>${mark(k)} ${markers[k][1]}</span>`).join('')}</div>
      <div class="up-tip-line"><span>First shot</span><b>${mark(m.first)} ${markers[m.first][1]}${detail ? ' · ' + detail : ''}</b></div>
      ${m.first === 'unknown' ? '' : `<div class="up-tip-line"><span>Speed / limit</span><b>${F.num(shot.speed, 1)} / ${F.num(shot.limit, 1)} u/s</b></div>`}
      <div class="up-tip-line"><span>Hits on opponent</span><b>${m.hits}/${d.shots.length}</b></div>
      ${m.tagged ? `<div class="up-tip-note">Tagged slowdown · ${m.tagged} ${m.tagged === 1 ? 'shot' : 'shots'}</div>` : ''}
      ${m.unknown ? `<div class="up-tip-note">${m.unknown} unknown · excluded from ratio</div>` : ''}`);
    // The card and list both scroll. Place the tooltip outside them, in scaled root coordinates.
    tip.hidden = false;
    const scale = getState().settings?.overlayScale || 1;
    const box = byId('w-duel').getBoundingClientRect(), r = row.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const right = box.right / scale + 10;
    const x = right + w <= innerWidth / scale ? right : box.left / scale - w - 10;
    tip.style.left = Math.max(0, x) + 'px';
    tip.style.top = Math.max(0, Math.min((r.top + r.height / 2) / scale - h / 2, innerHeight / scale - h - 6)) + 'px';
  }

  let pointerX, pointerY;
  list.addEventListener('mousemove', e => {
    pointerX = e.clientX;
    pointerY = e.clientY;
  });
  list.addEventListener('mouseover', e => {
    const row = e.target.closest('.up-row');
    if (row && !row.contains(e.relatedTarget)) showTip(row);
  });
  list.addEventListener('mouseout', e => {
    const row = e.target.closest('.up-row');
    if (row && !row.contains(e.relatedTarget)) hideTip();
  });
  byId('w-duel').addEventListener('scroll', () => {
    // Chromium can leave :hover on the old row until the pointer moves.
    if (pointerX == null) return;
    const row = document.elementFromPoint(pointerX, pointerY)?.closest('.up-row');
    if (row) showTip(row);
    else hideTip();
  }, true);
  list.addEventListener('mouseleave', () => { pointerX = null; hideTip(); });
  window.addEventListener('resize', hideTip);

  function refresh() {
    hideTip();
    const { sync, edit } = getState();
    notice.textContent = error || (busy ? 'Waiting for CS2…' :
      !connected ? 'Connect the CS2 console to jump to a duel.' : '');
    notice.hidden = !notice.textContent;
    for (const row of list.querySelectorAll('button')) {
      row.disabled = !connected || !!busy || edit || !!sync?.awaitingSeek;
    }
  }

  function render(next, tick) {
    if (!next || tick == null) {
      if (!panel.hidden) {
        hideTip();
        if (panel.matches(':hover') && !getState().edit) api.setInteractive(false);
        panel.hidden = true;
      }
      return null;
    }
    const { sync } = getState();
    if (analysis !== next) setPlayer(next);
    const opening = panel.hidden;
    if (opening) panel.hidden = false;
    // Do no DOM work between contacts, even during slow playback.
    if (first < 0 || matches[first]?.firstContactTick <= tick || matches[first - 1]?.firstContactTick > tick) {
      let lo = 0, hi = matches.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (matches[mid].firstContactTick <= tick) lo = mid + 1;
        else hi = mid;
      }
      // When browsing later rounds, keep the same rows under the pointer
      // as earlier contacts pass. Filters and jumps start at the next match.
      const scroll = first >= 0 && !opening && lo > first && list.scrollTop > 0
        ? list.scrollTop - (lo - first) * (list.firstElementChild?.offsetHeight || 0) : 0;
      first = lo;
      byId('upCount').textContent = matches.length - first;
      const rows = matches.slice(first).map((d, i) => {
        const result = F.outcome(d.outcome);
        const time = F.clock(d.firstContactTick / next.tickrate);
        const title = `#${d.id} · R${d.round} · ${time} · ${d.enemyName} · ${result.label}`;
        const m = movement.get(d);
        const label = m.first ? `First shot ${markers[m.first][1]}, ${ratio(m)} in window, ${m.unknown} unknown` : 'No shots';
        return `<button class="up-row" data-index="${first + i}" aria-label="${F.esc('Watch duel ' + title + ' · ' + label)}">
          <span class="up-time">${time}</span><span class="up-round">R${d.round}</span>
          <b>${F.esc(d.enemyName)}</b>
          <span class="up-ratio">${m.first ? mark(m.first) + ratio(m) : '—'}${m.unknown && m.first !== 'unknown' ? '<sup>?</sup>' : ''}</span>
          <span class="up-outcome ${result.cls}">${result.icon} ${resultName(d)}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg></button>`;
      });
      list.innerHTML = rows.join('') || (clear.hidden ? '' : '<div class="up-empty">No upcoming duels match. Try clearing filters.</div>');
      list.scrollTop = Math.max(0, scroll);
      connected = !!sync?.netcon;
      refresh();
    } else if (opening || connected !== !!sync?.netcon) {
      if (opening) list.scrollTop = 0;
      connected = !!sync?.netcon;
      refresh();
    }
    return matches[first];
  }

  function setExpanded(open) {
    hideTip();
    list.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) setFiltersOpen(false);
  }
  toggle.onclick = () => setExpanded(list.hidden);
  function setFiltersOpen(open) {
    hideTip();
    choices.hidden = !open;
    filter.setAttribute('aria-expanded', String(open));
    if (open && list.hidden) setExpanded(true);
  }
  filter.onclick = () => setFiltersOpen(choices.hidden);
  function filterChanged() {
    applyFilters();
    redraw();
  }
  choices.onclick = e => {
    const button = e.target.closest('button');
    if (!button || !filters) return;
    const set = { upEnemies: filters.enemies, upResults: filters.results, upMovement: filters.conditions }[button.parentNode.id];
    const key = button.dataset.value;
    if (set === filters.conditions) {
      const group = DuelMovement.filters.find(f => f.key === key).group;
      for (const f of DuelMovement.filters) {
        if (group && f.group === group && f.key !== key && set.delete(f.key)) {
          button.parentNode.querySelector(`[data-value="${f.key}"]`).setAttribute('aria-pressed', 'false');
        }
      }
    }
    if (!set.delete(key)) set.add(key);
    button.setAttribute('aria-pressed', String(set.has(key)));
    filterChanged();
  };
  clear.onclick = () => {
    filters.enemies.clear();
    filters.results.clear();
    filters.conditions.clear();
    for (const b of choices.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
    filterChanged();
  };
  list.onclick = async e => {
    const row = e.target.closest('.up-row');
    const state = getState();
    if (!row || row.disabled || busy || panel.hidden || state.edit || state.loading ||
        state.analysis !== analysis || !state.sync?.netcon || state.sync.awaitingSeek) return;
    const duel = matches[Number(row.dataset.index)];
    if (!duel || !row.isConnected) return;
    const owner = analysis;
    busy = true;
    error = null;
    refresh();
    try {
      const result = await api.watchDuel(analysis.player.steamid, duel.id, duel.firstContactTick);
      if (!result?.ok && owner === analysis) error = result?.error || 'CS2 did not confirm the jump.';
    } catch {
      if (owner === analysis) error = 'Could not reach CS2.';
    } finally {
      busy = false;
      refresh();
    }
  };

  panel.addEventListener('mouseenter', () => { if (!getState().edit) api.setInteractive(true); });
  panel.addEventListener('mouseleave', () => { if (!getState().edit) api.setInteractive(false); });
  return { render, refresh, reset() {
    perPlayer.clear();
    analysis = null;
    render(null, null);
    setFiltersOpen(false);
  } };
}
