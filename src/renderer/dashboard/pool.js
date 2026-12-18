'use strict';
// A single ordered list of recordings. Store only membership and paths in the
// profile. The content-addressed, multi-player summaries live on disk.
const DemoPool = (() => {
  const pathKey = (file) => file.replaceAll('\\', '/').toLowerCase();
  const valid = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
  function migrate(storage) {
    const rows = [];
    function append(row) {
      if (!row || typeof row.file !== 'string' || !/\.dem$/i.test(row.file) || (row.key && !valid(row.key)))
        return;
      if (rows.some((x) => (x.key && x.key === row.key) || pathKey(x.file) === pathKey(row.file))) return;
      rows.push({
        file: row.file,
        key: row.key || null,
        identity: row.identity,
        map: row.map,
        enabled: row.enabled !== false,
        state: 'waiting',
      });
    }
    const parse = (k) => {
      try {
        const a = JSON.parse(storage.getItem(k));
        return Array.isArray(a) ? a : [];
      } catch {
        return [];
      }
    };
    if (storage.getItem('coach.pool.v1') != null) parse('coach.pool.v1').forEach(append);
    else
      Object.keys(storage)
        .filter((k) => k.startsWith('coach.history.'))
        .map(parse)
        .sort((a, b) => b.length - a.length)
        .forEach((list) => list.forEach(append));
    return rows;
  }
  function forPlayer(rows, id, current) {
    const selected = [];
    for (const row of rows) {
      if (!row.enabled) continue;
      if (current?.key && row.key === current.key && current.player === id && row.state === 'ready') {
        selected.push(current);
        continue;
      }
      if (row.state !== 'ready') continue;
      const p = row.players.find((p) => p.steamid === id);
      if (p) selected.push({ file: row.file, key: row.key, map: row.map, player: id, duels: p.duels, events: p.events });
    }
    return selected;
  }
  function member(rows, file, identity) {
    return rows.find((p) => (identity && p.identity === identity) || pathKey(p.file) === pathKey(file));
  }
  // Keep the accepted fingerprint until the user explicitly indexes a replacement.
  function recheck(row, identity) {
    if (!row?.key || !['ready', 'changed', 'missing'].includes(row.state)) return false;
    const observed = row.state === 'missing' ? null :
      row.state === 'changed' ? row.observedIdentity : row.identity;
    if (observed === identity) return false;
    row.state = identity ? 'waiting' : 'missing';
    delete row.players;
    return true;
  }
  function shouldAdd(recording, automatic, removed) {
    return !!recording?.identity && automatic && !recording.restoring && !removed.has(recording.identity);
  }
  // Each operation only touches eligible recordings, even for a mixed selection.
  function batchTargets(items) {
    const index = [],
      include = [],
      exclude = [],
      remove = [];
    for (const item of items) {
      const row = item.pool;
      if (!item.missing && (!row || ['missing', 'failed', 'changed'].includes(row.state)))
        index.push(row?.file || item.file);
      if (!row) continue;
      remove.push(row);
      (row.enabled ? exclude : include).push(row);
    }
    return { index, include, exclude, remove };
  }
  function merge(rows, library, identities) {
    const seen = new Set(),
      unique = new Map(),
      result = [];
    // The discovery list and playback history can name different hard links
    // to the very same recording, even before it has an index entry.
    for (const item of library) {
      const id = identities.get(item.file) || pathKey(item.file);
      if (!unique.has(id) || item.active) unique.set(id, item);
    }
    for (const item of unique.values()) {
      const identity = identities.get(item.file);
      const pool = member(rows, item.file, identity);
      if (pool && seen.has(pool)) continue;
      if (pool) seen.add(pool);
      result.push({ ...item, pool });
    }
    for (const p of rows)
      if (!seen.has(p))
        result.push({
          file: p.file,
          map: p.map,
          rounds: p.rounds,
          pool: p,
          missing: p.state === 'missing',
          poolOnly: true,
        });
    return result;
  }
  return { pathKey, valid, migrate, forPlayer, merge, member, recheck, shouldAdd, batchTargets };
})();
if (typeof module !== 'undefined') module.exports = DemoPool;
if (typeof window !== 'undefined')
  window.Pool = (() => {
    const { pathKey, valid, migrate, forPlayer, merge } = DemoPool;
    const rows = migrate(localStorage);
    const removed = new Set();
    try {
      const ids = JSON.parse(localStorage.getItem('coach.removed') || '[]');
      if (Array.isArray(ids)) ids.forEach((id) => removed.add(id));
    } catch {
      /* Ignore damaged preferences. */
    }
    let automatic = localStorage.getItem('coach.autoIndex') !== 'off';
    let active = null;
    const activeRow = () => active && DemoPool.member(rows, active.file, active.identity);
    const t = Messages.local;
    const stateText = (r) =>
      ({
        ready: t("Indexed"),
        missing: t("File missing"),
        failed: t("Analysis failed"),
        changed: t("File changed"),
        working: t("Indexing"),
        waiting: t("Queued for indexing"),
      })[r.state];
    let busy = false,
      version = 0,
      stopped = false,
      notice = '';
    function persist() {
      try {
        localStorage.setItem('coach.removed', JSON.stringify([...removed]));
        localStorage.setItem(
          'coach.pool.v1',
          JSON.stringify(
            rows.map(({ key, map, file, enabled, identity }) => ({ key, map, file, enabled, identity })),
          ),
        );
      } catch {
        notice = t("Local storage full");
      }
    }
    function announce() {
      persist();
      updateMode();
      window.Review?.refreshPool();
      window.dispatchEvent(new Event('poolchange'));
      if (typeof V !== 'undefined' && V.tab === 'home') renderRecent(false);
    }
    function verifyFiles(stamps) {
      let updated = false;
      for (const row of rows) {
        if (stamps.has(row.file) && DemoPool.recheck(row, stamps.get(row.file))) updated = true;
      }
      if (updated) {
        announce();
        if (rows.some(r => r.state === 'waiting')) run();
      }
    }
    async function run() {
      if (busy || stopped) return;
      busy = true;
      try {
        while (!stopped) {
          const row = rows.find((r) => r.state === 'waiting');
          if (!row) break;
          const token = version;
          row.state = 'working';
          announce();
          try {
            const data = await api.poolRead(row.file, row.key, row.identity);
            if (token !== version) continue;
            if (!rows.includes(row)) {
              // The user removed this entry while the worker was running.
              if (data?.identity) removed.add(data.identity);
              if (valid(data?.key) && !rows.some((r) => r.key === data.key))
                await api.poolRemove(data.key).catch(removalError);
              continue;
            }
            if (data?.state === 'ready' && valid(data.key)) {
              removed.delete(data.identity);
              const existing = rows.find((x) => x !== row && x.key === data.key);
              if (existing) {
                Object.assign(existing, data, { file: row.file });
                rows.splice(rows.indexOf(row), 1);
                notice = t("Duplicate ignored");
              } else Object.assign(row, data);
            } else {
              row.state = data?.state || 'failed';
              row.observedIdentity = data?.observedIdentity;
            }
          } catch {
            if (token === version) row.state = 'failed';
          }
          announce();
        }
      } finally {
        busy = false;
        announce();
      }
    }
    function add(files, identity = null) {
      notice = '';
      for (const file of files) {
        const r = DemoPool.member(rows, file, identity);
        if (!r) rows.push({ file, identity, key: null, enabled: true, state: 'waiting' });
        else if (['failed', 'changed', 'missing'].includes(r.state)) {
          r.file = file;
          r.state = 'waiting';
          r.key = null;
        } else if (r.state === 'ready') {
          r.enabled = true;
          notice = t("Already indexed");
        }
      }
      stopped = false;
      announce();
      if (rows.some((r) => r.state === 'waiting')) run();
    }
    function relink(matches) {
      const applied = [];
      for (const match of matches) {
        const row = rows.find(r => r.key === match.key && r.file === match.oldFile && r.state === 'missing');
        if (!row || rows.some(r => r !== row && pathKey(r.file) === pathKey(match.file))) continue;
        Object.assign(row, {file:match.file, identity:match.identity, state:'waiting'});
        applied.push(match);
      }
      if (applied.length) {
        announce();
        run();
      }
      return applied;
    }
    function updateMode() {
      $('openMode').value = automatic ? 'auto' : 'off';
      $('modeHelp').textContent = automatic
        ? t(
            "Track progress for both teams across matches.",
          )
        : t(
            "New demos stay in Recents. The existing index is unchanged.",
          );
      const row = activeRow();
      $('indexNow').hidden = !active || !!row;
      $('indexState').textContent = row
        ? stateText(row) +
          (row.state === 'ready' ? ' · ' + row.players.length + t(" players") : '') +
          (!row.enabled ? t(" · excluded") : '')
        : active
          ? t("Not indexed")
          : '';
    }
    function setMode(on) {
      automatic = on;
      localStorage.setItem('coach.autoIndex', on ? 'on' : 'off');
      updateMode();
    }
    function opened(header) {
      active = header.library;
      const row = activeRow();
      if (row && active.identity && row.identity === active.identity && row.file !== active.file) {
        // A rename on the same volume can retain the original file identity.
        row.file = active.file;
        persist();
      }
      if (row && row.file === active.file && DemoPool.recheck(row, active.identity)) {
        announce();
        run();
      } else if (DemoPool.shouldAdd(active, automatic, removed) && !row) {
        rows.push({
          file: active.file,
          identity: active.identity,
          map: header.meta.map,
          key: null,
          enabled: true,
          state: 'waiting',
        });
        announce();
        run();
      } else updateMode();
    }
    function removalError() {
      notice = t("Could not remove the local summary.");
      announce();
    }
    async function removeMany(targets) {
      const selected = new Set(targets);
      const entries = rows.filter((row) => selected.has(row));
      if (!entries.length) return;
      const token = version;
      // Drop queued and in-flight work before awaiting IPC. run() discards any late result.
      function detach(row) {
        const pos = rows.indexOf(row);
        if (pos < 0) return;
        if (row.identity) removed.add(row.identity);
        rows.splice(pos, 1);
      }
      const cached = entries.filter((row) => valid(row.key)).map((row) => ({ row, pos: rows.indexOf(row) }));
      for (const row of entries) detach(row);
      let failed = 0;
      for (const { row, pos } of cached) {
        if (token !== version) return;
        try {
          await api.poolRemove(row.key);
        } catch {
          if (token !== version) return;
          failed++;
          if (row.identity) removed.delete(row.identity);
          if (row.state === 'working') row.state = 'waiting';
          rows.splice(pos, 0, row);
        }
      }
      if (token !== version) return;
      const n = entries.length - failed;
      notice = failed
        ? t("Removed") +
          ' · ' +
          n +
          ' / ' +
          entries.length +
          t(" — retry the remaining demos.")
        : n === 1
          ? t(
              "Demo removed from the index. The file was kept.",
            )
          : n +
            t(
              " demos removed from the index. Files were kept.",
            );
      announce();
      if (failed) run();
    }
    function setTracking(targets, enabled) {
      for (const row of targets) if (rows.includes(row)) row.enabled = enabled;
      notice = '';
      announce();
    }
    function toggle(r) {
      setTracking([r], !r.enabled);
    }
    async function pick() {
      const files = await api.reviewPick();
      if (files?.length) add(files);
    }
    function pause() {
      stopped = !stopped;
      announce();
      if (!stopped) run();
    }
    function counts() {
      const working = rows.find((r) => r.state === 'working'),
        todo = rows.filter((r) => r.state === 'waiting' || r.state === 'working').length;
      return {
        todo,
        working,
        stopped,
        notice,
        ready: rows.filter((r) => r.state === 'ready').length,
        enabled: rows.filter((r) => r.enabled && r.state === 'ready').length,
      };
    }
    async function clear() {
      version++;
      rows.length = 0;
      notice = '';
      stopped = false;
      persist();
      await api.poolClear();
      announce();
    }
    const sources = () => rows;
    function showLibrary() {
      $('sourceFilter').value = 'pool';
      $('demoSearch').value = '';
      $('favorites').setAttribute('aria-pressed', 'false');
      showTab('home');
      requestAnimationFrame(() => $('recent').scrollIntoView({ block: 'start' }));
    }
    window.addEventListener(
      'DOMContentLoaded',
      async () => {
        $('openMode').onchange = (e) => setMode(e.target.value === 'auto');
        $('indexNow').onclick = () => active && add([active.file], active.identity);
        new MutationObserver(updateMode).observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['lang'],
        });
        updateMode();
        if (!rows.length) return;
        const queued = rows.filter((r) => !r.key).map((r) => r.file);
        if (queued.length) await api.poolStamp(queued);
        run();
      },
      { once: true },
    );
    return {
      sources,
      verifyFiles,
      relink,
      counts,
      showLibrary,
      forPlayer: (id, current) => forPlayer(rows, id, current),
      merge: (items, stamps) => merge(rows, items, stamps),
      toggle,
      opened,
      removeMany,
      setTracking,
      add,
      pick,
      pause,
      clear,
      stateText,
    };
  })();
