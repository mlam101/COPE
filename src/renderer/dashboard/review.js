'use strict';
/* global $,S,V,F,api,GoalPanel,GoalMetrics,DuelSearch,SequenceLayout,ReviewMetrics,ReviewBoard,RadarGeometry,showTab,inspectDuel,currentTick,preparedPlayer */
window.Review = (() => {
  const M = ReviewMetrics,
    root = $('tab-review'),
    esc = (x) => F.esc(String(x ?? '')),
    t = Messages.local,
    pct = (v) => (v == null ? '—' : v + '%'),
    ms = (v) => (v == null ? '—' : v + ' ms'),
    money = (v) => (v == null ? '—' : v.toLocaleString(document.documentElement.lang, {style:'currency', currency:'USD', currencyDisplay:'narrowSymbol',maximumFractionDigits:0})),
    sum = (a) => a.reduce((s, n) => s + n, 0),
    group = (items, key) => [...new Set(items.map(key))],
    // Keep stable destinations for links from tables, sessions and the dashboard.
    pages = {
      1: ["Head to head", detail],
      3: ["My session", sessions],
      4: ["Heatmaps", board],
      5: ["Advantages", advantages],
      6: ["2D replay", board],
      7: ["Trades", exchanges],
      8: ["Demo history", trends],
      9: ["Find a duel", search],
      10: ["Utility", utility],
      11: ["Economy", economy],
      12: ["Drawings", board],
      13: ["Goals", goals],
      14: ["Reports and sharing", report],
      15: ["Video clips", board],
      16: ["Spread", () => '<div id="rvLabSlot"></div>'],
    },
    titleOf = (n) => t(pages[n][0]),
    boardModes = [4, 12, 15],
    matchModes = [1, 5, 10, 11],
    trendModes = [8, 9, 13, 16],
    me = () => S.analysis.player.steamid,
    name = (id) => m.players.find((p) => p.steamid === id)?.name ?? '—',
    ds = () => S.analysis.duels,
    duel = () => ds().find((d) => d.id === did) ?? ds()[0],
    round = () => m.rounds.find((x) => x.n === rn) ?? m.rounds[0],
    side = (r, id = me()) => r.roster.find((p) => p.id === id)?.team,
    sideName = (x) => (x === 2 ? 'T' : x === 3 ? 'CT' : '—'),
    at = (tick) => m.rounds.find((r) => tick >= r.start && tick <= r.end),
    who = (r, id) => side(r, id) === side(r) && side(r) != null,
    trades = () => m.rounds.flatMap((r) => r.trades),
    mine = () => trades().filter((e) => e.victim === me()),
    label = (o) =>
      ({
        won: t("Won"),
        lost: t("Lost"),
        traded: 'Trade',
        died_to_other: t("Other death"),
        enemy_killed_by_other: t("Other kill"),
      })[o] ?? t("Unresolved");
  let m,
    map,
    page = 1,
    did,
    dashboardDuel,
    rn,
    tick,
    layer = 'upper',
    loading = false,
    error = false,
    gen = 0,
    controller,
    history = [],
    filter = {},
    session = [],
    notes = [],
    q = {},
    pair = '',
    sub = 'moments',
    situation = '',
    duelSet,
    rate = 1,
    queued = null,
    focus,
    active = -1,
    mask = false,
    heat = 'all',
    heatRound = '',
    tool = 'arrow',
    previousTool = 'arrow',
    color = '#ffe06e',
    pin,
    period = 'all',
    sideFilter = '',
    mapFilter = '',
    current = null,
    clipStart,
    clipEnd,
    lastMatch = 1,
    duelPane = 'sequence',
    duelDetail = 'shots',
    closeUp = false,
    autoFloor = true,
    showOthers = localStorage.getItem('cope.radar.others') === '1',
    allRounds = true,
    tradeEvent,
    throwIndex = -1,
    returnPage = 1,
    selectedMark = -1,
    undo = [],
    redo = [],
    zoom = 1,
    center = [512, 512],
    paths,
    pathBusy = false,
    pathFailed = false,
    showPath = true,
    refreshPath,
    drawerPending = false,
    matchWidth = 48;
  const drawerEl = $('sessionDrawer');
  const progression = () => trendModes.includes(page);
  function snapshot() {
    if (!m) return null;
    return {
      page,
      lastMatch,
      rn,
      tick,
      did,
      focus,
      layer,
      zoom,
      center,
      heat,
      heatRound,
      pin,
      throwIndex,
      returnPage,
      allRounds,
      duelPane,
      duelDetail,
      closeUp,
      autoFloor,
      showOthers,
      tradeEvent,
      period,
      sideFilter,
      mapFilter,
      filter,
      duelSet,
      situation,
      sub,
      pair,
      active,
      rate,
      mask,
      clipStart,
      clipEnd,
      expanded: [...root.querySelectorAll('details')].map((d) => d.open),
    };
  }
  let expanded;
  function restore(state) {
    if (!state || !m) return;
    ({
      page,
      lastMatch,
      rn,
      tick,
      did,
      focus,
      layer,
      zoom,
      center,
      heat,
      heatRound,
      pin,
      throwIndex,
      returnPage,
      allRounds,
      duelPane,
      duelDetail,
      closeUp,
      autoFloor,
      showOthers,
      tradeEvent,
      period,
      sideFilter,
      mapFilter,
      filter,
      duelSet,
      situation,
      sub,
      pair,
      active,
      rate,
      mask,
      clipStart,
      clipEnd,
      expanded,
    } = state);
    dashboardDuel = S.selectedDuel;
    selectedMark = -1;
    if (session[active]?.id !== did) active = -1;
  }
  function position(v) {
    const r = at(v);
    if (!r) return;
    const different = rn !== r.n;
    tradeEvent = null;
    rn = r.n;
    tick = v;
    active = -1;
    throwIndex = selectedMark = -1;
    if (different || page !== 15) clipStart = clipEnd = null;
    if (different) {
      focus = did = undefined;
      pin = null;
      if (heatRound) heatRound = String(rn);
    }
  }
  function matchThrows(r = round()) {
    return (r.utilityThrows ??= M.throwsFor(m, r));
  }
  function chosenThrow() {
    return page === 10 && throwIndex >= 0 ? matchThrows()[throwIndex] : null;
  }
  const releaseTick = u => u.start ?? u.tick;
  const autoplay = $('rvAutoPlay');
  autoplay.checked = (localStorage.getItem('cope.map.autoplay') ?? localStorage.getItem('cope.utility.autoplay')) !== '0';
  autoplay.addEventListener('change', () => localStorage.setItem('cope.map.autoplay', autoplay.checked ? '1' : '0'));
  function previewUntil(end, force = false) {
    if ((!force && !autoplay.checked) || !Number.isFinite(end) || end <= tick) return {};
    return { selectionPreview: { end: Math.min(round().end, end), playing: true } };
  }
  const duelPreview = (d, force) => previewUntil(d?.lastContactTick ?? d?.endTick, force);
  function showThrowFloor(u) {
    if (!map?.lower || !u) return;
    const p = tick === u.tick && u.effect ? u.effect : M.sample(m, u.id, tick) ?? u.effect;
    if (p) layer = RadarGeometry.floor(map, p.z);
  }
  function selectThrow(r, index) {
    const u = matchThrows(r)[index];
    position(releaseTick(u));
    page = 10;
    throwIndex = index;
    showPath = true;
    focus = u.id;
    showThrowFloor(u);
  }
  const elapsed = (v, r = round()) => '+' + ((v - r.start) / m.tr).toFixed(1) + ' s';
  const winner = (r) => '<b class="camp c' + r.result + '">' + sideName(r.result) + '</b>';
  const badge = (o) =>
    '<span class="outcome ' +
    (o === 'won' ? 'win' : o === 'lost' ? 'loss' : '') +
    '">' +
    (o === 'won' ? '✓ ' : o === 'lost' ? '× ' : '') +
    esc(label(o)) +
    '</span>';
  function countSession() {
    $('rvSessionCount').textContent = session.length;
  }

  const local = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem('coach.' + k)) ?? d;
    } catch {
      return d;
    }
  };
  const save = (k, v) => localStorage.setItem('coach.' + k, JSON.stringify(v));
  const namespace = () => m.key + '.' + me();
  function persist() {
    try {
      save(namespace(), { session, notes });
      countSession();
    } catch {
      status(
        t("Storage full. Export the session before quitting."),
      );
    }
  }

  function status(msg) {
    if ($('rvStatus')) $('rvStatus').textContent = msg;
  }
  const btn = (id, text, main = false) =>
      `<button class="btn ${main ? 'primary' : ''}" id="rv${id}">${esc(text)}</button>`,
    choices = (id, list, value) =>
      `<select aria-label="${esc(id)}" id="rv${id}">${list.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(value) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`,
    field = (id, v, placeholder = '', type = 'text') =>
      `<input type="${type}" id="rv${id}" aria-label="${esc(placeholder || id)}" value="${esc(v)}" placeholder="${esc(placeholder)}" maxlength="160">`,
    row = (...h) => '<div class="rvRow">' + h.join('') + '</div>',
    box = (title, body) => `<article><h3>${esc(title)}</h3>${body}</article>`,
    hint = (text) => '<p class="rvNote">' + esc(text) + '</p>',
    grid = (...cols) => '<div class="rvGrid">' + cols.join('') + '</div>',
    kpis = (...items) =>
      '<div class="rvKpis">' +
      items
        .map(
          ([a, b, c]) =>
            `<div><span>${esc(a)}</span><strong>${esc(b ?? '—')}</strong><small>${esc(c)}</small></div>`,
        )
        .join('') +
      '</div>',
    table = (heads, rows, tips = []) =>
      `<div class="rvTable"><table><thead><tr>${heads.map((h, i) => '<th>' + (tips[i] ? '<abbr tabindex="0" aria-label="' + esc(tips[i]) + '" title="' + esc(tips[i]) + '">' + esc(h) + '</abbr>' : esc(h)) + '</th>').join('')}</tr></thead><tbody>${rows.map((a) => '<tr>' + a.map((h) => '<td>' + h + '</td>').join('') + '</tr>').join('')}</tbody></table>${rows.length ? '' : hint(t("No results"))}</div>`,
    link = (attr, v, text) => `<button class="rvLink" data-${attr}="${esc(v)}">${esc(text)}</button>`,
    seek = (v, text) => link('tick', v, text),
    on = (id, fn, event = 'click') => $('rv' + id)?.addEventListener(event, fn),
    change = (id, fn) => on(id, (e) => fn(e.target.value), 'change'),
    val = (id) => $('rv' + id).value;
  function parkWidgets() {
    if ($('rvFallback')) {
      $('tab-player').append($('app'));
      $('rvFallback').remove();
      DuelRadar.clear();
    }
  }
  function showEarly() {
    if ($('rvFallback') || !S.analysis) return;
    const host = document.createElement('div');
    host.id = 'rvFallback';
    const tabs = document.createElement('div');
    tabs.className = 'rvModes rvDuelTabs';
    const changePane = id => {
      duelPane = host.dataset.panel = id;
      for (const b of tabs.children) b.setAttribute('aria-pressed',String(b.dataset.panel === id));
      if (id === 'weapons') renderBuckets();
      if (id === 'sequence') {
        renderDuelTable();
        selectDuel(S.selectedDuel);
      }
    };
    for (const [id,label] of [['sequence',t('Sequences')],['report',t('Player report')],['weapons',t('Weapons and accuracy')]]) {
      const button = document.createElement('button');
      button.dataset.panel = id;
      button.textContent = label;
      button.onclick = () => changePane(id);
      tabs.append(button);
    }
    root.querySelector('.dlWorkspace').append(host);
    host.append(tabs,$('app'));
    changePane(duelPane);
  }
  function showPendingMap(failed=false) {
    const status = failed ? t('2D map unavailable. Your duels are still accessible.') + btn('Retry', t('Retry')) :
      '<p id="rvStage">'+t('Reading demo…')+'</p><div class="work-track"><progress id="rvLoadBar" aria-labelledby="rvStage"></progress></div>';
    root.innerHTML = '<div class="dlWorkspace">'+MatchLoading.map(status)+'</div>';
    const pane = root.querySelector('.dlMap');
    pane.querySelector('strong').textContent = S.header.meta.map;
    if (failed) {
      pane.classList.remove('dlSkeleton');
      pane.setAttribute('aria-busy','false');
      on('Retry',load);
    }
    showEarly();
  }
  function reset() {
    parkWidgets();
    pending = null;
    gen++;
    controller?.abort();
    m = map = null;
    error = false;
    loading = false;
    page = returnPage = lastMatch = 1;
    drawerEl.close();
    drawerPending = pathBusy = false;
    allRounds = true;
    duelPane = 'sequence';
    closeUp = false;
    autoFloor = true;
    tradeEvent = null;
    paths = refreshPath = null;
    pathFailed = false;
    showPath = true;
    zoom = 1;
    center = [512, 512];
    if (lockedTool(tool)) tool = previousTool;
    undo = [];
    redo = [];
    throwIndex = selectedMark = -1;
    $('rvSessionCount').textContent = '0';
    root.replaceChildren();
    duelSet = pin = focus = queued = null;
    sub = 'moments';
    pair = situation = heatRound = mapFilter = sideFilter = '';
    filter = {};
    layer = 'upper';
    active = -1;
    mask = false;
    clipStart = clipEnd = null;
    current = null;
    history = [];
  }
  api.on('review:progress', ({ key, stage, done, total }) => {
    if (!loading || key !== S.header?.resumeKey || !$('rvStage')) return;
    const labels = {
      read: t("Reading demo"),
      positions: t("Player positions"),
      economy: t("Loadouts and purchases"),
      effects: t("Throws and effects"),
      rounds: t("Rounds and trades"),
    };
    $('rvStage').textContent =
      labels[stage] + (total ? ' · ' + Math.round((100 * done) / total) + ' %' : '…');
    Experience.setMeter($('rvLoadBar'), done, total);
  });
  async function load() {
    if (loading || !S.analysis) return;
    parkWidgets();
    const token = gen;
    loading = true;
    error = false;
    root.replaceChildren();
    const timer = setTimeout(() => {
      if (token === gen && loading) showPendingMap();
    }, S.header.savedPlayers?.length ? 420 : 180);
    try {
      const result = await Promise.all([
        api.reviewRead(S.header.resumeKey),
        window.DuelRadar.loadMap(S.header.resumeKey),
      ]);
      if (token !== gen) return;
      parkWidgets();
      [m, map] = result;
      if (!m?.rounds.length) throw Error('Missing rounds');
      if (queued && queued.key !== m.key) {
        queued = null;
        page = 1;
        showStatus(t("File changed. Check the duel."), { error: true });
      }
      loading = false;
      changed();
    } catch (e) {
      console.error('Match', e);
      if (token !== gen) return;
      parkWidgets();
      controller?.abort();
      m = null;
      loading = false;
      error = true;
      showPendingMap(true);
      if (drawerPending) {
        drawerEl.close();
        showTab('review');
      }
    } finally { clearTimeout(timer); }
  }
  const windowStart = d => Math.max(round().start, d.startTick ?? d.firstContactTick);
  function locate(d) {
    tradeEvent = null;
    selectedMark = throwIndex = -1;
    did = d?.id;
    if (d) window.Session?.rememberDuel(d.id);
    rn = d?.round ?? m.rounds[0].n;
    tick = d ? windowStart(d) : round().start;
    focus = d?.enemy;
    clipStart = clipEnd = null;
    active = -1;
    pin = null;
    const p = M.sample(m, me(), tick - 1);
    layer = map?.lower && p ? RadarGeometry.floor(map, p.z) : 'upper';
  }
  function changed() {
    if (pending?.ready && me() === pending.player && pending.resumeKey === S.header.resumeKey) {
      duelPane = 'sequence';
      queued = pending;
      page = 1;
      pending = null;
      showTab('review');
      return;
    }
    if (!m) {
      if (V.tab === 'review') load();
      return;
    }
    dashboardDuel = S.selectedDuel;
    if (!queued && page !== 1 && current && current.player !== me() && at(tick)) {
      did = focus = undefined;
      active = -1;
      throwIndex = -1;
    } else locate(ds().find((d) => d.id === (queued?.id ?? dashboardDuel)) ?? ds()[0]);
    selectedMark = -1;
    undo = [];
    redo = [];
    const replay = queued?.id != null && queued.id === did;
    if (queued?.example) locateExample(queued.example);
    queued = null;
    ({ session, notes } = local(namespace(), { session: [], notes: [] }));
    countSession();
    if (current?.player !== me()) {
      filter = {};
      situation = '';
      sideFilter = mapFilter = '';
      period = 'all';
    }
    current = {
      key: m.key,
      file: m.file,
      player: me(),
      map: m.meta.map,
      duels: ds().map((d) => M.compact(d, side(m.rounds.find((r) => r.n === d.round) ?? round()))),
    };
    history = Pool.forPlayer(me(), current);
    duelSet = null;
    pair = '';
    active = -1;
    mask = false;
    render(replay ? duelPreview(duel()) : {});
    if (drawerPending || drawerEl.open) drawer();
  }
  function refreshPool() {
    if (!m || !S.analysis || !current || current.player !== me()) return;
    history = Pool.forPlayer(me(), current);
    if (filter.key && !history.some((h) => h.key === filter.key)) filter = {};
    if (mapFilter && !history.some((h) => h.map === mapFilter)) mapFilter = '';
    if (![8, 9, 13].includes(page) || V.tab !== 'review') return;
    if ($('goalDialog')?.open) {
      $('goalDialog').onclose = refreshPool;
      return;
    }
    if (root.querySelector('input:focus,select:focus')) {
      document.activeElement.addEventListener('blur', () => setTimeout(refreshPool, 100), { once: true });
      return;
    }
    const expanded = $('rvSources')?.open,
      top = root.querySelector('main')?.scrollTop;
    render();
    if (expanded && $('rvSources')) $('rvSources').open = true;
    if (top && root.querySelector('main')) root.querySelector('main').scrollTop = top;
  }
  const shortFile = (h) =>
    h.file
      .split(/[\\/]/)
      .pop()
      .replace(/\.dem$/i, '');
  function sourcePanel() {
    const rows = Pool.sources(),
      counts = Pool.counts();
    let used = history;
    if (page === 8) used = series();
    const pending = rows.filter((r) => r.enabled && r.state !== 'ready');
    const missing = rows.filter(
      (r) => r.enabled && r.state === 'ready' && !r.players.some((p) => p.steamid === me()),
    );
    const excluded = rows.filter((r) => !r.enabled);
    const description = [
      name(me()) + ' · ' + history.length + ' / ' + rows.length + t(" demos"),
      missing.length ? missing.length + t(" without this player") : '',
      excluded.length ? excluded.length + t(" excluded") : '',
      pending.length ? pending.length + t(" not ready") : '',
    ]
      .filter(Boolean)
      .join('   ·   ');
    const data = rows.map((r) => {
      const h = history.find((x) => x.key === r.key),
        sub = h && used.find((x) => x.key === h.key);
      const reason = !r.enabled
        ? t("Excluded")
        : !h
          ? r.state === 'ready'
            ? t("Player absent")
            : Pool.stateText(r)
          : !sub
            ? t("Filtered out")
            : t("Included");
      return [
        esc(shortFile(r)),
        esc(r.map || '—'),
        reason,
        h ? h.duels.length : '—',
        h ? link('history', history.indexOf(h), t("View duels")) : '',
      ];
    });
    return (
      (!history.length
        ? hint(
            counts.todo
              ? t("Results will appear once a demo for this player is ready.")
              : t("No included demos for this player. Index a demo or check tracking in My demos."),
          )
        : '') +
      '<div class="scopeBar"><details id="rvSources"><summary>' +
      esc(description) +
      '   ·   ' +
      t("Show sources") +
      '</summary>' +
      hint(
        t("Same Steam ID across included recordings. Filters and each goal’s time window narrow the selection."),
      ) +
      table(
        [t("Demo"), t("Map"), t("Status"), t("Total duels"), ''],
        data,
      ) +
      '</details>' +
      row(
        !history.length && !$('indexNow').hidden
          ? btn('IncludeCurrent', t("Track this match"), true)
          : '',
        btn('Library', t("Manage in My demos")),
        btn('Index', t("＋ Index demos"), true),
        counts.todo
          ? btn(
              'PausePool',
              counts.stopped ? t("Resume") : t("Pause after demo"),
            )
          : '',
      ) +
      '</div>' +
      (counts.todo
        ? hint(
            t("Indexing both teams in background · ") +
              counts.ready +
              ' / ' +
              rows.length,
          )
        : '') +
      (counts.notice ? hint(counts.notice) : '')
    );
  }
  function open(destination) {
    CopeNav.remember();
    if (trendModes.includes(destination)) page = destination;
    else page = destination === 'trends' ? 8 : destination === 'replay' ? 1 : lastMatch;
    if (destination === 'replay') duelPane = 'sequence';
    if (m && destination === 'replay' && did !== S.selectedDuel) locate(ds().find((d) => d.id === S.selectedDuel));
    showTab('review');
  }
  // Share the simulator and its controls with the standalone view used before opening a demo.
  function mountLab() {
    const widget = $('tab-lab').querySelector('.lab');
    $('rvLabSlot').append(widget);
    controller.signal.addEventListener('abort', () => $('tab-lab').append(widget), { once: true });
    renderLab();
    window.Locale.refresh(widget);
  }
  function tab(n) {
    if (n !== 'review') {
      controller?.abort();
      return;
    }
    if (!S.analysis) {
      root.innerHTML = hint(t("Select a player to begin."));
      return;
    }
    if (m) {
      if (dashboardDuel !== S.selectedDuel && S.selectedDuel != null) {
        dashboardDuel = S.selectedDuel;
        locate(ds().find((d) => d.id === dashboardDuel));
      }
      render();
    } else if ($('rvFallback')) {
      if (duelPane === 'weapons') renderBuckets();
      else if (duelPane === 'sequence') selectDuel(S.selectedDuel);
    } else load();
  }
  function followDuel(id, pos) {
    if (!tableActive() || CopeNav.restoring || S.loading || duelPane !== 'sequence') return;
    const cameraChanged = id !== did || (id == null && !$('rvGapSlot'));
    if (!cameraChanged) return;
    dashboardDuel = id;
    if (id != null) locate(ds().find(x => x.id === id));
    else did = null;
    if (pos != null && at(pos)) {
      tick = pos;
      rn = at(pos).n;
    }
    render();
    revealSelection();
  }
  function go(p, options = {}) {
    if (p === 3) return drawer();
    const continuePlaying =
      matchModes.includes(page) &&
      matchModes.includes(p) &&
      page !== p &&
      active < 0 &&
      !options.selectionPreview && !$('rvPlay')?.dataset.selectionPreview &&
      $('rvPlay')?.dataset.playing === 'true';
    if (boardModes.includes(p)) {
      if (page === p) p = returnPage;
      else if (matchModes.includes(page) || page === 6) returnPage = page;
    }
    if (p === 15) clipStart = clipEnd = null;
    if (p === 4) heatRound = String(rn);
    if (p === 1 && did != null) focus = duel()?.enemy;
    page = p;
    if (V.tab !== 'review') showTab('review');
    else render(options);
    if (continuePlaying) $('rvPlay')?.click();
  }
  const tableActive = () => V.tab === 'review' && page === 1 && !!m && current?.player === S.analysis?.player.steamid;
  const roundScope = () => allRounds ? null : rn;
  const selection = () => did;
  function sideChanged(n) {
    const i = m.rounds.findIndex(r => r.n === n);
    return i > 0 && !!side(m.rounds[i]) && !!side(m.rounds[i - 1]) && side(m.rounds[i]) !== side(m.rounds[i - 1]);
  }
  function duelScope() {
    if (!m || page !== 1 || current?.player !== S.analysis?.player.steamid || (allRounds && !duelSet)) return null;
    const set = q[duelSet] && new Set(q[duelSet][1]);
    return d => (allRounds || d.round === rn) && (!set || set.has(d));
  }
  function clearScope() {
    allRounds = true;
    duelSet = null;
  }
  function filterChanged() {
    if (!tableActive()) return false;
    const rows = visibleDuels();
    if (!rows.some(d => d.id === did)) {
      if (rows.length) locate(rows[0]);
      else did = focus = undefined;
    }
    render();
    const wrap = $('duelTable').closest('.table-wrap');
    wrap.scrollTop = 0;
    revealSelection();
    return true;
  }
  // Rebind after a sort/filter, and touch the DOM only at contact boundaries.
  let updateDuelTime, centerDuel;
  function trackDuels(duels) {
    const locator = $('rvLocate');
    updateDuelTime = centerDuel = null;
    if (!locator || duelPane !== 'sequence') return;
    const rows = [...$('duelTable').querySelectorAll('tbody tr[data-id]')].map((tr, i) => {
      const duel = duels[i];
      const when = duel.round < rn ? 'earlier' : duel.round > rn ? 'later' : 'current';
      tr.dataset.roundTime = when;
      const label = t({ earlier: 'Earlier round', current: 'Current round', later: 'Later round' }[when]);
      return { tr, duel, label, icon: tr.querySelector('.rvWhen'), ...ReviewInsights.bounds(duel) };
    });
    const labels = {
      past: ['✓', t('Past duel')], active: ['▶', t('In progress')], future: ['○', t('Upcoming duel')],
    };
    let target, previous;
    function paint(row, time) {
      const state = ReviewInsights.phase(row, time);
      if (row.tr.dataset.phase === state) return;
      row.tr.dataset.phase = state;
      const [symbol, label] = labels[state];
      row.icon.textContent = symbol;
      row.icon.parentElement.title = row.label + ' · ' + label;
      row.icon.setAttribute('aria-label', row.icon.parentElement.title);
    }
    for (const row of rows) paint(row, Math.round(tick));
    const currentRows = rows.filter(row => row.duel.round === rn);
    locator.disabled = !currentRows.length;
    locator.onclick = centerDuel = () => { if (target) revealSelection(target.tr, true); };
    updateDuelTime = value => {
      const time = Math.round(value);
      if (time === previous) return;
      previous = time;
      for (const row of currentRows) paint(row, time);
      const closest = ReviewInsights.nearest(currentRows, time, rn);
      if (closest === target && locator.textContent) return;
      target = closest;
      locator.textContent = '◎ ' + (target ? '#' + target.duel.id : '—');
    };
    updateDuelTime(tick);
  }
  function revealSelection(tr = $('duelTable').querySelector('tr.sel'), centerRow = false) {
    if (!tr) return;
    const wrap = tr.closest('.table-wrap');
    const row = tr.getBoundingClientRect(), viewport = wrap.getBoundingClientRect();
    const header = $('duelTable').tHead.getBoundingClientRect().height;
    if (!viewport.height) return;
    const scale = viewport.height / wrap.offsetHeight;
    if (centerRow || row.top < viewport.top + header || row.bottom > viewport.top + wrap.clientHeight * scale) {
      wrap.scrollTop += (row.top - viewport.top - (header - row.height) / 2) / scale - wrap.clientHeight / 2;
    }
  }
  function pickDuel(id) {
    const d = ds().find(x => x.id === id);
    if (!d) return;
    if ($('followCs2').checked) setFollow(false);
    locate(d);
    S.selectedDuel = dashboardDuel = d.id;
    if (!filteredDuels().includes(d)) {
      duelSet = null;
      if (!filteredDuels().includes(d)) resetDuelFilters();
    }
    render(duelPreview(d));
    revealSelection();
  }
  function sessionButton(d) {
    const added = session.some(s => s.id === d.id);
    return '<button class="rvLink" ' + (added ? 'data-go="3"' : 'data-add="' + d.id + '"') +
      ' title="' + (added ? t("My session") : t("Add to session")) +
      ' · #' + d.id + '">' + (added ? '✓' : '＋') + '</button>';
  }
  const canFollowFloor = () => map?.lower && closeUp && page === 1 && did != null;
  const layers = () =>
    map?.lower
      ? choices(
          'Layer',
          [
            ...(canFollowFloor() ? [['auto','Auto']] : []),
            ['upper', t("Upper")],
            ['lower', t("Lower")],
          ],
          canFollowFloor() && autoFloor ? 'auto' : layer,
        )
      : '';
  function list(duels) {
    return table(
      [
        '#',
        t("Opponent"),
        t("Result"),
        t("1st shot"),
        t("Raw damage"),
        t("Session"),
      ],
      duels.map((d) => [
        '<span class="rvOutcomeChip ' +
          (d.outcome === 'won'
            ? 'won'
            : d.outcome === 'lost'
              ? 'lost'
              : d.outcome === 'traded'
                ? 'traded'
                : 'neutral') +
          '">' +
          link('duel', d.id, 'R' + d.round + ' · #' + d.id) +
          '</span>',
        esc(d.enemyName),
        badge(d.outcome),
        d.firstShotAccurate == null
          ? '—'
          : d.firstShotAccurate
            ? t("Within limit")
            : t("Over limit"),
        d.damageDealt,
        session.some((s) => s.id === d.id)
          ? link('go', 3, t("Added"))
          : link('add', d.id, t("Add")),
      ]),
    );
  }
  function overview() {
    const a = current.duels,
      s = M.stats(a),
      deaths = mine();
    const eligible = m.deaths.filter(
      (e) => at(e.tick) && e.attacker === me() && e.attackerTeam !== e.victimTeam,
    );
    const played = m.rounds.filter((r) => side(r));
    const damage = sum(
      m.hurts
        .filter((e) => played.includes(at(e.tick)) && e.attacker === me() && e.attackerTeam !== e.victimTeam)
        .map((e) => e.hpDamage),
    );
    const iso = deaths.filter((e) => e.known && !e.near.length);
    q = {
      fast: [
        t("First shot over speed limit"),
        ds().filter((d) => d.firstShotAccurate === false),
      ],
      isolated: [
        t("Death with no ally within 800 units"),
        ds().filter((d) => iso.some((e) => e.tick === d.deathTick)),
      ],
      late: [
        t("Damaged before dealing damage"),
        ds().filter(
          (d) =>
            d.enemyTimeToDamageMs != null &&
            (d.timeToDamageMs == null || d.enemyTimeToDamageMs < d.timeToDamageMs),
        ),
      ],
      good: [
        t("Wins with first shot within limit"),
        ds().filter((d) => d.outcome === 'won' && d.firstShotAccurate === true),
      ],
      open: [t("Opening duels"), ds().filter((d) => d.opening)],
    };
    const rows = visibleDuels();
    return (
      '<div class="rvModes rvDuelTabs">' +
      [['sequence', t("Sequences")], ['report',t("Player report")], ['weapons',t("Weapons and accuracy")]]
        .map(([id,title]) => `<button data-pane="${id}" aria-pressed="${id === duelPane}">${title}</button>`).join('') +
      '</div><section class="rvReport" ' + (duelPane === 'report' ? '' : 'hidden') + '>' +
      '<h3>' + esc(name(me())) + ' · ' + t("Full match") + ' · ' + ds().length + ' duels · ' + S.analysis.summary.totalShotsFired + t(" shots") + '</h3>' +
      kpis(
        [t("Kills"), eligible.length, m.rounds.length + t(" rounds")],
        [
          'ADR',
          played.length ? Math.round(damage / played.length) : null,
          t("Damage / round"),
        ],
        [t("Deaths"), deaths.length, iso.length + t(" without a nearby ally")],
        [t("First shot within limit"), pct(s.first), s.stable + ' / ' + s.measured],
        [t("First damage"), ms(s.delay), t("Median after contact")],
      ) +
      '<div id="rvStripSlot"></div><div id="rvStatsSlot"></div></section>' +
      '<section id="rvWeaponSlot" ' + (duelPane === 'weapons' ? '' : 'hidden') + '></section>' +
      '<section class="rvSummary" ' + (duelPane === 'sequence' ? '' : 'hidden') + '>' +
      '<div class="rvFilterBar"><details class="rvQuick"><summary>' +
      t("Filter duels") + (duelSet ? ' · ' + esc(q[duelSet][0]) : '') +
      '</summary><div class="rvCategories">' +
      Object.entries(q)
        .map(
          ([k, [title, items]]) =>
            '<button class="rvCategory" aria-pressed="' +
            (k === duelSet) +
            '" data-filter="' +
            k +
            '"><b>' +
            items.length +
            '</b>' +
            esc(title) +
            '</button>',
        )
        .join('') +
      '</div></details>' +
      '<div class="rvScope"><button data-scope="all" id="rvAllRounds" aria-pressed="' + allRounds + '">' +
      t("Full match") + ' · ' + ds().length + '</button>' +
      '<button data-scope="' + rn + '" aria-pressed="' + !allRounds + '">' +
      t("Round ") + rn + ' · ' + ds().filter(d => d.round === rn).length + '</button></div>' +
      '<button class="btn small" id="rvLocate" title="' + t('Find the closest duel in this round') + '"></button>' +
      `<span class="rvWhenKey"><span>✓ ${t('Past')}</span><span>▶ ${t('In progress')}</span><span>○ ${t('Upcoming')}</span></span>` +
      (duelSet ? btn('All', t("Clear filter")) : '') +
      btn('Queue', t("Add to session") + ' · ' + rows.length) +
      '</div></section>'
    );
  }
  // Share the original dashboard widgets, including sort, tooltips and filter bindings.
  // Return them to their original locations before leaving or rebuilding this view.
  function mountDuels() {
    const mount = (slot, widget) => {
      const anchor = document.createComment('duels');
      widget.before(anchor);
      $(slot).append(widget);
      controller.signal.addEventListener('abort', () => anchor.replaceWith(widget), { once: true });
    };
    mount('rvStripSlot', $('roundStrip').closest('.card'));
    mount('rvStatsSlot', $('kpis'));
    mount('rvWeaponSlot', $('speedBuckets').closest('.card'));
    mount('rvWeaponSlot', $('weaponTable').closest('.card'));
    if (duelPane === 'weapons') renderBuckets();
    mount('rvTableSlot', $('duelListCard'));
    if ($('rvGapSlot')) mount('rvGapSlot', $('detail'));
    for (const tile of root.querySelectorAll('.rvReport .rvKpis > div')) {
      tile.title = [...tile.children].map(c => c.textContent).join(' · ');
    }
    const resizeFilters = new ResizeObserver(([entry]) => {
      const narrow = entry.contentRect.width < 610;
      for (const [id,label] of [['fOutcome',t("Outcome")],['fWeapon',t("Weapon")],['fMove',t("Movement")]]) {
        const select = $(id);
        select.setAttribute('aria-label', label);
        const first = select.options[0];
        if (narrow) first.label = label;
        else first.removeAttribute('label');
        select.title = select.selectedOptions[0]?.textContent ?? '';
      }
    });
    resizeFilters.observe($('rvTableSlot'));
    controller.signal.addEventListener('abort', () => {
      resizeFilters.disconnect();
      for (const id of ['fOutcome','fWeapon','fMove']) {
        $(id).options[0]?.removeAttribute('label');
        $(id).removeAttribute('title');
      }
    }, { once:true });
    renderDuelTable();
    renderRounds();
  }
  function detail() {
    const d = duel();
    if (!d || d.round !== rn || did == null)
      return hint(t("Select a duel from the list."));
    const events = M.events(m, d, me()),
      enemy = events.filter((e) => e.type === 'fire'),
      first = d.shots[0],
      tr = m.tr;
    const taken = (id) => sum(events.filter((e) => e.id === id && e.type === 'hit').map((e) => e.dmg));
    const delta = (e) => (e ? ms(Math.round((1000 * (e.tick - d.firstContactTick)) / tr)) : '—');
    return (
      '<div class="rvFace">' +
      '<h3>' + t("Head to head") +
        (first?.limit != null ? ' · ' + t("Limit ") + first.limit + ' u/s' : '') + '</h3>' +
      table(
        [
          t("Player"),
          t("Start HP"),
          t("HP removed"),
          t("1st hit"),
          t("1st shot"),
          t("Shots"),
          t("View"),
        ],
        [me(), d.enemy].map((id, i) => [
          '<b class="camp ' + (i ? 'hostile' : 'friendly') + '">' + esc(name(id)) + '</b>',
          (i ? d.enemyHealthStart : d.healthStart) ?? '—',
          taken(id),
          ms(i ? d.enemyTimeToDamageMs : d.timeToDamageMs),
          delta(i ? enemy[0] : first),
          i ? enemy.length : d.shots.length,
          link('focus', id, '2D') + ' ' + link('pov', id, 'CS2'),
        ]),
      ) +
      '</div>' +
      hint(t("Contact is estimated. Opponent shots in the window may target another player."))
    );
  }
  function leadIn(r, deaths, time) {
    const contacts = [];
    for (const { attacker, victim } of deaths) {
      for (const id of [attacker, victim]) {
        const analysis = id === me() ? S.analysis : preparedPlayer(id);
        const d = analysis?.duels.find(
          (x) =>
            x.round === r.n &&
            (id === attacker
              ? x.enemy === victim && x.killTick === time
              : x.enemy === attacker && x.deathTick === time),
        );
        if (d) contacts.push(d.firstContactTick);
      }
    }
    const contact = Math.min(...contacts);
    const start = Math.max(r.start, Number.isFinite(contact) ? contact - m.tr : time - 3 * m.tr);
    const label = Number.isFinite(contact)
      ? t("Duel start")
      : '−' + ((time - start) / m.tr).toFixed(1) + ' s';
    const title = Number.isFinite(contact)
      ? t("Replay from one second before first contact")
      : t("Unknown contact. Rewind before the kill");
    return '<button class="rvLink" data-lead="' + start + '" title="' + title + '">' + label + '</button>';
  }
  function scoreKey(s, r) {
    return side(r) === 3 ? s.ct + 'v' + s.t : s.t + 'v' + s.ct;
  }
  function score(s, r = round()) {
    const [left, right] = scoreKey(s, r).split('v');
    return (
      '<b class="rvScore"><span class="' +
      (side(r) ? 'friendly' : 'c2') +
      '">' +
      left +
      '</span> v <span class="' +
      (side(r) ? 'hostile' : 'c3') +
      '">' +
      right +
      '</span></b>'
    );
  }
  function advantages() {
    const tabs =
      '<div class="rvModes rvSub">' +
      [
        ['moments', t("Key moments")],
        ['states', t("Conversion")],
        ['trades', 'Trades'],
      ]
        .map(
          ([key, title]) =>
            '<button data-sub="' + key + '" aria-pressed="' + (sub === key) + '">' + title + '</button>',
        )
        .join('') +
      '</div>';
    if (sub === 'trades') return tabs + exchanges();
    const a = m.rounds.flatMap((r) =>
      side(r)
        ? r.steps
            .filter((e) => e.t && e.ct && r.result)
            .map((e) => ({
              ...e,
              r: r.n,
              won: r.result === side(r),
              key: scoreKey(e, r),
            }))
        : [],
    );
    const rows = group(a, (x) => x.key)
      .sort()
      .reverse()
      .map((k) => {
        const list = a.filter((x) => x.key === k),
          w = list.filter((x) => x.won).length;
        const first = list[0];
        return [
          '<button class="rvLink" aria-pressed="' +
            (situation === k) +
            '" data-state="' +
            k +
            '">' +
            score(
              first,
              m.rounds.find((x) => x.n === first.r),
            ) +
            '</button>',
          list.length,
          w,
          list.length - w,
          pct(M.ratio(w, list.length)),
        ];
      });
    const r = round();
    const moments = r.steps
      .slice(1)
      .map((s, i) => {
        const deaths = m.deaths.filter((d) => d.tick === s.tick);
        const traded = r.trades.some(
          (d) =>
            d.trader &&
            deaths.some(
              (x) =>
                x.attacker === d.trader &&
                x.victim === d.killer &&
                x.tick - d.tick <= 5 * m.tr &&
                x.tick >= d.tick,
            ),
        );
        const title = deaths.map((d) => esc(name(d.attacker)) + ' → ' + esc(name(d.victim))).join(' · ');
        return (
          '<div class="rvMoment"><button class="rvEvent" data-tick="' +
          s.tick +
          '"><small>' +
          elapsed(s.tick) +
          '</small><span>' +
          title +
          (traded ? ' · Trade' : i === 0 ? ' · ' + t("Opening") : '') +
          '</span>' +
          score(s) +
          '</button>' +
          leadIn(r, deaths, s.tick) +
          '</div>'
        );
      })
      .join('');
    const results = m.rounds.filter((x) => !situation || a.some((e) => e.r === x.n && e.key === situation));
    if (sub === 'moments')
      return (
        tabs +
        box(
          t("Key moments") + ' · R' + rn,
          '<div class="rvMoments">' +
            (moments || hint(t("No change in live players"))) +
            '</div>' +
            row(t("Win"), winner(r)),
        )
      );
    return (
      tabs +
      '<div class="rvConversion"><div class="rvStatePicker"><h3>' +
      t("Filter by situation") +
      '</h3>' +
      table([t("Allies v enemies"), 'N', '✓', '×', '%'], rows, [
        t("Players still alive"),
        t("Rounds reaching this situation"),
        t("Rounds won by your team"),
        t("Rounds lost by your team"),
        t("Conversion · rounds won divided by N"),
      ]) +
      '</div><div class="rvStateMatches"><div class="rvFilterBar"><strong>' +
      (situation ? situation + ' · ' : '') +
      results.length +
      (results.length === 1 ? t(" round") : t(" rounds")) +
      '</strong>' +
      (situation ? btn('States', t("Clear")) : '') +
      '</div><div class="rvHistory">' +
      results
        .map(
          (x) =>
            '<div class="rvResult c' +
            x.result +
            '">' +
            row(
              seek(x.start, 'R' + x.n),
              ...x.steps
                .filter((s, i) => (situation ? scoreKey(s, x) === situation : i > 0))
                .map(
                  (s) =>
                    '<button class="rvLink" data-tick="' +
                    s.tick +
                    '" aria-pressed="' +
                    (scoreKey(s, x) === situation) +
                    '">' +
                    score(s, x) +
                    (situation ? ' · ' + elapsed(s.tick, x) : '') +
                    '</button>',
                ),
              winner(x),
            ) +
            '</div>',
        )
        .join('') +
      '</div></div></div>'
    );
  }
  function exchanges() {
    const ids = group(
      m.rounds.flatMap((r) => r.roster.filter((p) => who(r, p.id))),
      (p) => p.id,
    );
    const all = trades().filter((e) => ids.includes(e.victim));
    const details = pair
      ? all.filter((e) => e.victim === pair.split('.')[0] && e.near.includes(pair.split('.')[1]))
      : all;
    const paid = all.filter((e) => e.trader);
    return (
      kpis(
        [t("Trades"), paid.length, all.length + t(" deaths")],
        [t("Median delay"), ms(M.median(paid.map((e) => e.delay))), '≤ 5 s'],
        [
          t("Isolated deaths"),
          all.filter((e) => e.known && !e.near.length).length,
          '> 800 u',
        ],
      ) +
      grid(
        box(
          t("Victim ↓  ·  nearby ally →"),
          table(
            ['', ...ids.map(name)],
            ids.map((id) => [
              esc(name(id)),
              ...ids.map((other) => {
                const cases = all.filter((e) => e.victim === id && e.near.includes(other));
                return cases.length
                  ? link(
                      'pair',
                      id + '.' + other,
                      cases.filter((e) => e.trader === other).length + ' / ' + cases.length,
                    )
                  : '—';
              }),
            ]),
          ) +
            hint(
              t("Trades in 5 s / deaths with this ally within 800 units. 3D proximity does not prove line of sight."),
            ),
        ),
        box(
          t("Sequences"),
          btn('Pairs', t("Full team")) +
            table(
              ['R', t("Victim"), 'Trade', 'Δ'],
              details.map((e) => [
                link('trade', trades().indexOf(e), 'R' + e.round),
                esc(name(e.victim)),
                esc(name(e.trader)),
                ms(e.delay),
              ]),
            ),
        ),
      )
    );
  }
  const grenadeShapes = {
    flashbang: '<path d="M7 7h8v15H7zM9 10h4m-4 4h4m-4 4h4M10 7V4h6l3 6M4 5l-2-2m2 6H1m5-6V1"/>',
    hegrenade: '<path d="M9 7V4h7l4 7m-6-4V4M6 10l11 8M6 18l11-8"/><circle cx="11.5" cy="14" r="7.5"/>',
    smokegrenade: '<path d="M5 8h12v14H5zM5 12h12M5 18h12M8 8V5h7l5 4M12 5Q10 1 16 2q6 0 5-2"/>',
    incgrenade: '<path d="M6 7h12v15H6zM9 7V3h8l4 6M6 11h12M6 18h12"/>',
    molotov: '<path d="M8 22V12l2-4V3h4v5l2 4v10zM8 15h8m-3-9c4 1 3-4 7-4"/>',
    inferno: '<path d="M7 22V12l3-4V3h4v5l3 4v10zM7 15h10m-3-9c4 1 3-4 7-4M7 8Q1 8 4 2l1 3"/>',
    decoy: '<path d="M6 8h9v14H6zM9 8V4h5l4 5m0 4q3 2 0 5m2-8q6 5 0 11M6 14h9"/>',
  };
  const pictogram = (body, cls) =>
    '<svg class="rvIcon ' +
    cls +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    body +
    '</svg>';
  function gameIcon(key, cls) {
    const src = map?.icons?.[key];
    return typeof src === 'string' && src.startsWith('data:image/svg+xml;base64,')
      ? '<img alt="" class="rvGameIcon ' + cls + '" src="' + src + '">'
      : '';
  }
  const grenadeIcon = (kind) =>
    gameIcon(kind, 'rvNadeIcon ' + kind) || pictogram(grenadeShapes[kind] ?? grenadeShapes.hegrenade, kind);
  function weaponIcon(x) {
    const key = x
      .toLowerCase()
      .replace(/^weapon_/, '')
      .replace(/[^a-z0-9]/g, '');
    const alias = {
      m4a1s: 'm4a1_silencer',
      m4a4: 'm4a1',
      galilar: 'galilar',
      usps: 'usp_silencer',
      p2000: 'hkp2000',
      glock18: 'glock',
      deserteagle: 'deagle',
      dualberettas: 'elite',
      r8revolver: 'revolver',
      sg553: 'sg556',
      cz75auto: 'cz75a',
      ppbizon: 'bizon',
      defusekit: 'defuser',
      kit: 'defuser',
    };
    return gameIcon(alias[key] ?? key, 'rvGunIcon');
  }
  const fireType = (x) =>
    /molotov/i.test(x.weapon) ? 'molotov' : /incgrenade|incend/i.test(x.weapon) ? 'incgrenade' : 'inferno';
  const teamIcon = (ally) =>
    pictogram(
      ally
        ? '<path d="M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM12 7v9m-4-5h8"/>'
        : '<circle cx="12" cy="12" r="8"/><path d="M12 1v7m0 8v7M1 12h7m8 0h7"/>',
      ally ? 'friendly' : 'hostile',
    );
  function pathControls(u) {
    if (u.start == null)
      return hint(
        t("Release unknown, only the effect area is available."),
      );
    if (pathFailed)
      return row(
        t("Could not load paths."),
        btn('Trajectory', t("Retry")),
      );
    if (!paths)
      return (
        '<div class="rvLoadingPath"><progress></progress>' +
        t("Reading match paths… You can select another throw.") +
        '</div>'
      );
    if (trajectory(u).length < 2)
      return hint(t("No recorded path for this throw."));
    return row(
      btn(
        'Trajectory',
        showPath ? t("Hide path") : t("Show path"),
      ),
      showPath ? '<span class="rvPathKey">' + t("Path on map") + '</span>' : '',
    );
  }
  async function loadPaths() {
    if (paths || pathBusy || chosenThrow()?.start == null) return;
    const token = gen;
    pathBusy = true;
    pathFailed = false;
    refreshPath?.();
    try {
      const result = await api.reviewPath(S.header.resumeKey);
      if (!Array.isArray(result)) throw Error('Missing paths');
      if (token === gen) paths = result;
    } catch {
      if (token === gen) pathFailed = true;
    } finally {
      if (token === gen) {
        pathBusy = false;
        refreshPath?.();
      }
    }
  }
  function throwTitle(x) {
    return (
      {
        flashbang: 'Flash',
        inferno:
          fireType(x) === 'molotov'
            ? 'Molotov'
            : fireType(x) === 'incgrenade'
              ? t("Incendiary")
              : t("Fire"),
        hegrenade: 'HE',
        smokegrenade: t("Smoke"),
        decoy: t("Decoy"),
      }[x.kind] || t("Throw")
    );
  }
  function utility() {
    const list = matchThrows(),
      u = chosenThrow(),
      r = round();
    const titles = throwTitle;
    const groups = [
      [name(me()), 'self', side(r)],
      [t("Allies"), 'friendly', side(r)],
      [t("Enemies"), 'hostile', side(r) ? 5 - side(r) : null],
      [t("Unknown side"), 'unknown', null],
    ];
    const throws = list.map((x, i) => ({
      x,
      i,
      group: x.id === me() ? 0 : !side(r) || !side(r, x.id) ? 3 : who(r, x.id) ? 1 : 2,
    }));
    const throwList = () =>
      groups
        .map(([title, cls, camp], n) => {
          const items = throws
            .filter((item) => item.group === n)
            .sort((a, b) =>
              a.x.id === b.x.id ? releaseTick(a.x) - releaseTick(b.x) : name(a.x.id).localeCompare(name(b.x.id)),
            );
          if (!items.length && n > 0) return '';
          let prev;
          return (
            '<section class="rvThrowGroup ' +
            cls +
            '"><h4>' +
            (n === 1 || n === 2 ? teamIcon(n === 1) : '') +
            esc(title) +
            ' · ' +
            items.length +
            ' <span class="camp c' +
            camp +
            '">' +
            sideName(camp) +
            '</span></h4>' +
            (items.length
              ? items
                  .map(({ x, i }) => {
                    const newPlayer = prev !== x.id;
                    prev = x.id;
                    return (
                      '<button class="rvEvent ' +
                      (newPlayer ? 'rvFirstThrow' : '') +
                      '" data-throw="' +
                      i +
                      '" aria-pressed="' +
                      (i === throwIndex) +
                      '"><small>' +
                      elapsed(releaseTick(x)) +
                      '</small><span class="rvNade">' +
                      grenadeIcon(x.kind === 'inferno' ? fireType(x) : x.kind) +
                      '<span><strong>' +
                      esc(name(x.id)) +
                      '</strong> · ' +
                      titles(x) +
                      '</span></span><b>' +
                      summary(x) +
                      '</b></button>'
                    );
                  })
                  .join('')
              : hint(t("No throws in this round."))) +
            '</section>'
          );
        })
        .join('');
    const hp = (x, ally) =>
      sum((x.hits || []).filter((h) => (h.attackerTeam === h.victimTeam) === ally).map((h) => h.hpDamage));
    const affected = (x, ally) =>
      x.blinds?.filter((b) => side(r, b.id) && side(r, x.id) && b.id !== x.id && whoFor(x.id, b.id) === ally);
    const whoFor = (id, other) => side(r, id) === side(r, other);
    function summary(x) {
      if (!x.effect || x.ambiguous) return '—';
      if (x.kind === 'flashbang')
        return !x.blinds
          ? '—'
          : [false, true]
              .map((ally) => {
                const count = affected(x, ally).length;
                const text =
                  count +
                  ' ' +
                  (count === 1
                    ? ally
                      ? t("ally")
                      : t("enemy")
                    : ally
                      ? t("allies")
                      : t("enemies"));
                return (
                  '<span class="rvCount ' +
                  (ally ? 'friendly' : 'hostile') +
                  '" title="' +
                  text +
                  '">' +
                  teamIcon(ally) +
                  (x.estimated ? '≈ ' : '') +
                  text +
                  '</span>'
                );
              })
              .join(' ');
      if (['inferno', 'hegrenade'].includes(x.kind)) return hp(x, false) + ' ' + t("damage");
      if (x.kind === 'smokegrenade')
        return x.smoke?.shots
          ? '≈ ' +
              x.smoke.shots.length +
              t(" shots · ") +
              x.smoke.shots.filter((s) => s.hit).length +
              t(" hits")
          : x.passes
            ? x.passes.length + t(" crossings")
            : '—';
      return x.effect.end ? ((x.effect.end - x.tick) / m.tr).toFixed(1) + ' s' : '—';
    }
    const missing = hint(
      t("Effect cannot be attributed in this demo."),
    );
    function impact(x) {
      if (!x.effect || x.ambiguous) return missing;
      if (x.kind === 'flashbang') {
        if (!x.blinds) return missing;
        return (
          kpis(
            [t("Enemies"), affected(x, false).length, ''],
            [t("Allies"), affected(x, true).length, ''],
            [t("Kills"), x.followUps, t("While flashed")],
          ) +
          x.blinds
            .map((b) =>
              meter(
                name(b.id) + ' · ' + sideName(side(r, b.id)),
                b.duration / 6,
                b.duration.toFixed(2) + ' s',
                side(r, b.id),
              ),
            )
            .join('') +
          (x.estimated
            ? hint(
                t("Estimated from changes in blindness duration on the flash tick."),
              )
            : '')
        );
      }
      const damage = ['inferno', 'hegrenade'].includes(x.kind)
        ? kpis(
            [t("Enemy damage"), hp(x, false), 'PV / HP'],
            [t("Friendly and self damage"), hp(x, true), 'PV / HP'],
          ) +
          group(x.hits || [], (h) => h.victim)
            .map((id) => {
              const total = sum(x.hits.filter((h) => h.victim === id).map((h) => h.hpDamage));
              return meter(name(id), total / 100, total + ' HP', side(r, id));
            })
            .join('')
        : '';
      const activity = x.smoke;
      const hits = activity?.shots?.filter((s) => s.hit) ?? [];
      const smoke = activity
        ? kpis(
            [t("Shots in line"), activity.shots?.length, t("Estimated")],
            [
              t("Shots with damage"),
              activity.shots ? hits.length : null,
              t("Target behind smoke"),
            ],
            [
              t("Nearby HE"),
              activity.nearbyHE.length,
              t("Possible clearing"),
            ],
          ) +
          (activity.nearbyHE.length
            ? row(...activity.nearbyHE.map((h) => link('release', h.tick, 'HE · ' + elapsed(h.tick))))
            : '') +
          (hits.length
            ? fold(
                t("Review hits") + ' · ' + hits.length,
                row(
                  ...hits.map((s) =>
                    link('release', s.tick, name(s.id) + ' · ' + elapsed(s.tick) + ' · ' + s.tick),
                  ),
                ),
              )
            : '') +
          hint(
            t("Estimated from shot direction and same-tick damage. Obstacles, exact smoke volume and clearing cannot be verified."),
          )
        : '';
      const duration =
        x.effect.end && x.kind !== 'smokegrenade'
          ? hint(
              t("Observed duration") +
                ' · ' +
                ((x.effect.end - x.tick) / m.tr).toFixed(1) +
                ' s',
            )
          : '';
      return (
        damage +
        smoke +
        duration +
        (x.passes
          ? hint(
              t("Estimated nearby crossings") +
                ' · ' +
                x.passes.length +
                '   /   ' +
                t("Retreats") +
                ' · ' +
                x.retreats.length +
                (x.retreats.length && !x.passes.length
                  ? t(" · Possible denial")
                  : '') +
                t(" — Nearby movement, no causal inference."),
            )
          : '')
      );
    }
    const byMe = (m.thrown || []).filter((x) => x.user_steamid === me() && at(x.tick));
    const unused = m.rounds.flatMap((r) => r.unused.filter((p) => p.id === me()));
    const bought = m.rounds
      .flatMap((r) => r.buys ?? [])
      .filter((e) => e.steamid === me() && /flashbang|grenade|molotov|decoy|incendiary/i.test(e.item_name));
    const damage = sum(
      m.hurts
        .filter(
          (h) =>
            at(h.tick) &&
            h.attacker === me() &&
            h.attackerTeam !== h.victimTeam &&
            /inferno|molotov|hegrenade/.test(h.weapon),
        )
        .map((h) => h.hpDamage),
    );
    const matchStats =
      kpis(
        [t("Bought"), m.purchases?.length ? bought.length : '—', ''],
        [t("Thrown"), m.thrown ? byMe.length : '—', ''],
        [t("Damage"), damage, 'HE + Fire'],
        [
          t("On death"),
          unused.some((x) => x.items) ? sum(unused.map((x) => x.items?.length || 0)) : '—',
          '',
        ],
      ) +
      table(
        [t("Player"), 'Smoke', 'Flash', 'HE', 'Fire', 'Σ'],
        group(
          m.rounds.flatMap((r) => r.roster.filter((p) => who(r, p.id))),
          (p) => p.id,
        ).map((id) => {
          const a = (m.thrown || []).filter((e) => at(e.tick) && e.user_steamid === id);
          return [
            esc(name(id)),
            ...[/smoke/, /flash/, /^he/, /inc|molotov/].map(
              (re) => a.filter((e) => re.test(e.weapon)).length,
            ),
            a.length,
          ];
        }),
      );
    return (
      '<div class="rvJumpGroups">' +
      groups
        .map(([label, cls, camp], n) => {
          const count = throws.filter((item) => item.group === n).length;
          if (!count && n !== 0) return '';
          return (
            '<button class="' +
            cls +
            '" data-group="' +
            cls +
            '" title="' +
            esc(label) +
            ' · ' +
            sideName(camp) +
            '">' +
            (n === 1 || n === 2 ? teamIcon(n === 1) : '') +
            '<span>' +
            esc(label) +
            '</span> ' +
            count +
            '</button>'
          );
        })
        .join('') +
      '</div><div class="rvList rvThrows">' +
      throwList() +
      '</div><div class="rvInspect">' +
      (u
        ? box(
            titles(u) + ' · ' + name(u.id),
            row(
              u.start != null ? link('release', u.start, t("Release") + ' ' + elapsed(u.start)) : '',
              u.effect ? link('release', u.tick, t("Effect") + ' ' + elapsed(u.tick)) : '',
              btn('Unfocus', t("Show all throws")),
            ) +
              '<div id="rvPathStatus" role="status">' +
              pathControls(u) +
              '</div>' +
              (u.id !== me() && (u.blinds || u.hits)
                ? hint(
                    t("Allies and enemies of the thrower · ") + name(u.id),
                  )
                : '') +
              impact(u),
          )
        : hint(
            t("Select a throw to isolate its path and effect on the map."),
          )) +
      fold(t("Match totals") + ' · ' + name(me()), matchStats) +
      '</div>'
    );
  }
  function trajectory(u) {
    if (!u || !paths || u.start == null) return [];
    if (u.path) return u.path;
    const matches = paths.filter(
      ([tick, id, entity, type]) =>
        id === u.id &&
        tick >= u.start - 2 &&
        tick <= u.tick &&
        (u.kind === 'inferno' ? /molotov/i.test(type) : entity === u.effect?.entityid),
    );
    const key = matches[0]?.[2];
    return (u.path = matches.filter((p) => p[2] === key).map(([time, , , , x, y, z]) => ({ time, x, y, z })));
  }
  function fold(title, content, opened = false) {
    return (
      '<details class="rvFold" ' +
      (opened ? 'open' : '') +
      '><summary>' +
      esc(title) +
      '</summary>' +
      content +
      '</details>'
    );
  }
  function meter(title, p, value, team) {
    return (
      '<div class="rvMeter c' +
      team +
      '"><span>' +
      esc(title) +
      '</span><i><em style="width:' +
      Math.min(100, Math.max(0, 100 * p)) +
      '%"></em></i><b>' +
      esc(value) +
      '</b></div>'
    );
  }
  function gauge(r) {
    const { t: terror, ct, share } = M.economy(r);
    return (
      '<div class="rvGauge"><span class="c2">' +
      money(terror) +
      '</span>' +
      (share == null ? '—' : '<i><em style="width:' + share + '%"></em></i>') +
      '<span class="c3">' +
      money(ct) +
      '</span></div>'
    );
  }
  function gear(items) {
    if (!items) return '—';
    const symbols = {
      rifle: 'M0 8L10 6H18V3H26V6H38V8H30L27 10L32 16L27 18L22 11H17L15 17H11L12 11H9L0 15Z',
      sniper: 'M0 8H12V6H10V2H23V6H18V8H40V10H22V13H17L14 17H10L12 11H9L0 15Z',
      pistol: 'M8 3H33V9H21L17 19H9L12 9H8Z',
      ak: 'M0 10L10 6H21L25 4H31V7H40V9H28Q29 14 35 15L33 19Q26 17 24 11H17L15 17H11L13 11H9L0 15Z',
      m4: 'M0 7H10V5H16V2H24V5H29V7H34V6H40V10H29L27 12L29 18H24L22 12H17L15 17H11L12 12H8L0 14Z',
      armor: 'M11 1H16Q20 9 24 1H29L32 7L28 9V19H12V9L8 7Z',
      kit: 'M11 5H29V18H11ZM17 1H23V4H17Z',
      smg: 'M4 5H28V8H34V10H23V18H18V11H14L12 17H8L10 10H4Z',
    };
    return (
      '<div class="rvKit">' +
      [...new Set(items)]
        .map((x) => {
          const k = /flash/i.test(x)
            ? 'flash'
            : /smoke/i.test(x)
              ? 'smoke'
              : /molotov|incend/i.test(x)
                ? 'fire'
                : /ak-?47/i.test(x)
                  ? 'ak'
                  : /m4a/i.test(x)
                    ? 'm4'
                    : /grenade|decoy/i.test(x)
                      ? 'nade'
                      : /kevlar|armor|helmet|casque/i.test(x)
                        ? 'armor'
                        : /kit|defus|c4/i.test(x)
                          ? 'kit'
                          : /awp|ssg|scar|g3sg/i.test(x)
                            ? 'sniper'
                            : /glock|beretta|p250|usp|deagle|eagle|p2000|cz|five|tec|r8/i.test(x)
                              ? 'pistol'
                              : /mac|mp[579]|ump|p90|bizon/i.test(x)
                                ? 'smg'
                                : 'rifle';
          const n = items.filter((v) => v === x).length;
          const short = String(x)
            .replace(/ Grenade|bang|Kevlar \+ /gi, '')
            .replace('Desert Eagle', 'Deagle')
            .replace('High Explosive', 'HE')
            .replace('Incendiary', 'Fire');
          return (
            '<span title="' +
            esc(x) +
            '">' +
            (['flash', 'smoke', 'fire', 'nade'].includes(k)
              ? grenadeIcon(
                  {
                    flash: 'flashbang',
                    smoke: 'smokegrenade',
                    fire: /molotov/i.test(x) ? 'molotov' : 'incgrenade',
                    nade: /decoy/i.test(x) ? 'decoy' : 'hegrenade',
                  }[k],
                )
              : weaponIcon(x) ||
                '<svg viewBox="0 0 40 20" aria-hidden="true"><path d="' + symbols[k] + '"/></svg>') +
            esc(short) +
            (n > 1 ? ' ×' + n : '') +
            '</span>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  function upset(x) {
    if (!M.economy(x).surprise || !side(x)) return '';
    return x.result === side(x) ? 'upset' : 'miss';
  }
  function upsetBadge(x) {
    const kind = upset(x);
    if (!kind) return '';
    const won = kind === 'upset';
    const title =
      name(me()) +
      ' · ' +
      sideName(side(x)) +
      ' · ' +
      (won
        ? t("Win despite gear disadvantage")
        : t("Loss despite gear advantage"));
    return (
      '<span class="rvUpset ' +
      kind +
      '" title="' +
      esc(title) +
      '">' +
      (won ? '★ ' + t("Upset") : '× ' + t("Lead lost")) +
      '</span>'
    );
  }
  function economy() {
    const r = round(),
      a = M.economy(r),
      teams = m.rounds.filter((x) => side(x) && x.result && M.economy(x).share != null);
    const ahead = teams.filter((x) => M.economy(x).favorite === side(x));
    const behind = teams.filter((x) => M.economy(x).favorite && M.economy(x).favorite !== side(x));
    const panel = (team) =>
      box(
        sideName(team) + ' · ' + money(team === 2 ? a.t : a.ct),
        r.roster
          .filter((p) => p.team === team)
          .map((p) => {
            const items = p.kit?.filter(
              (x) =>
                !/knife|karambit|dagger|bayonet|butterfly|stiletto|kukri|talon|falchion|navaja|ursus|gloves/i.test(
                  x,
                ),
            );
            if (items && p.armor > 0)
              items.push(p.helmet ? t("Kevlar + helmet") : 'Kevlar');
            if (items && p.defuser) items.push('Kit');
            const buys = r.buys?.filter((e) => e.steamid === p.id).map((e) => e.item_name);
            return (
              '<details class="rvGear c' +
              team +
              '"><summary><b>' +
              esc(name(p.id)) +
              '</b><span>' +
              money(p.value) +
              '</span>' +
              gear(items) +
              '</summary>' +
              hint(t("Cash") + ' · ' + money(p.cash)) +
              hint(t("Purchases")) +
              gear(buys) +
              '</details>'
            );
          })
          .join(''),
      );
    const loadout = fold(
      t("Loadout and purchases"),
      '<div class="rvTeams">' + panel(2) + panel(3) + '</div>',
    );
    const summary =
      a.share == null
        ? t("Missing equipment")
        : a.favorite
          ? t("Equipment edge ") +
            sideName(a.favorite) +
            ' · +' +
            money(Math.abs(a.t - a.ct))
          : t("Comparable equipment");
    return (
      box(
        t("Starting equipment") + ' · R' + rn,
        '<div class="rvSides"><b class="c2">T</b><span>' +
          summary +
          '</span><b class="c3">CT</b></div>' +
          gauge(r) +
          row(
            t("Win"),
            winner(r),
            side(r) ? esc(name(me())) + ' · ' + sideName(side(r)) : '',
            upsetBadge(r),
          ) +
          hint(
            t("Upset when the losing side held at least 60% of total gear value. The bar measures equipment."),
          ),
      ) +
      loadout +
      fold(
        t("Compare rounds") + ' · ' + name(me()),
        teams.length
          ? [ahead, behind]
              .map((rows, i) => {
                const wins = rows.filter((x) => x.result === side(x)).length;
                return meter(
                  i
                    ? t("Wins behind")
                    : t("Converted advantages"),
                  wins / (rows.length || 1),
                  wins + ' / ' + rows.length,
                  side(r),
                );
              })
              .join('') +
              m.rounds
                .map(
                  (x) =>
                    '<button class="rvEvent rvEconomy ' +
                    upset(x) +
                    ' c' +
                    x.result +
                    '" data-round="' +
                    x.n +
                    '" aria-pressed="' +
                    (x === r) +
                    '"><b>R' +
                    x.n +
                    '</b>' +
                    gauge(x) +
                    winner(x) +
                    '<span class="rvVerdict">' +
                    upsetBadge(x) +
                    '</span>' +
                    '</button>',
                )
                .join('')
          : '',
        true,
      )
    );
  }
  const searchColumns = [
    ['id', '#'], ['demo', 'Demo'], ['map', 'Map'], ['r', 'Round number'],
    ['enemy', 'Opponent'], ['side', 'Side'], ['gun', 'Weapon'], ['result', 'Result'],
    ['damage', 'Raw damage'], ['delay', 'First damage'],
  ];
  const searchPageSize = 150;
  function filtered() {
    return DuelSearch.find(history, filter, { shortFile, weapon: F.weapon, label });
  }
  function searchRows(list, limit) {
    return list.slice(0, limit).map(d =>
      `<tr data-result="${d.index}.${d.id}">
        <td><button class="rvLink">#${d.id}</button></td>
        <td title="${esc(d.demo)}">${esc(d.demo)}</td><td>${esc(d.map)}</td><td>${d.r}</td>
        <td><b>${esc(d.enemy)}</b></td><td class="c${d.side}">${sideName(d.side)}</td>
        <td>${esc(d.gun)}</td><td>${badge(d.outcome)}</td>
        <td>${d.damage ?? '—'}</td><td>${ms(d.delay)}</td></tr>`
    ).join('');
  }
  function chip(key, value, text, active) {
    return `<button class="btn" data-choice="${key}" value="${esc(value)}" aria-pressed="${active}">${esc(text)}</button>`;
  }
  function search() {
    const saved = local('filters.' + me(), []);
    const input = (key, title, type = 'text', placeholder = '') =>
      `<label>${t(title)}<input data-term="${key}" id="rv${key}" type="${type}" value="${esc(filter[key])}"
        ${type === 'number' ? 'min="0"' : 'maxlength="160"'} placeholder="${esc(placeholder)}"></label>`;
    const option = (key, value, text) => chip(key, value, text, filter[key] === value);
    const toggle = (key, text) => chip(key, '', t(text), !!filter[key]);
    const maps = group(history, h => h.map).filter(Boolean).sort();
    if (filter.map && !maps.includes(filter.map)) maps.push(filter.map);
    const results = group(history.flatMap(h => h.duels), d => d.outcome);
    if (filter.result && !results.includes(filter.result)) results.push(filter.result);
    const scope = history.find(h => h.key === filter.key);
    return `<article id="rvSearch">
      <div class="rvSearchBar">
        ${input('enemy', 'Opponent', 'text', t("Type all or part of a nickname…"))}
        ${input('demo', 'Demo', 'text', t("File name"))}
        ${input('gun', 'Weapon', 'text', 'AK-47')}
        ${input('round', 'Round number', 'number')}
        ${input('number', 'Duel #', 'number')}
        ${input('minimum', 'Damage ≥', 'number')}
        ${input('maximum', 'First damage ≤', 'number', 'ms')}
      </div>
      <div class="rvPills">
        ${scope ? option('key', filter.key, shortFile(scope) + ' ×') : ''}
        ${filter.weapon ? option('weapon', filter.weapon, F.weapon(filter.weapon) + ' ×') : ''}
        ${['3', '2'].map(n => option('side', n, sideName(+n))).join('')}
        <i></i>${maps.map(map => option('map', map, map.replace(/^de_/, ''))).join('')}
      </div>
      <div class="rvPills">
        ${results.map(o => option('result', o, label(o))).join('')}
        <i></i>${toggle('opening', 'Opening')}${toggle('over', 'First shot over speed limit')}${toggle('flash', 'Flashed at first shot')}
      </div>
      <div class="rvPills">
        <b id="rvCount" role="status"></b>
        ${btn('Clear', t("Clear filters"))}
        ${btn('NameQuery', t("Save this search…"))}
        ${saved.map((s, i) => link('query', i, s.name)).join('')}
      </div>
      <form id="rvSaveForm" hidden>
        ${field('Title', '', t("Filter name"))}${btn('SaveQ', t("Save"), true)}
      </form>
      <div class="rvTable"><table>
        <thead><tr>${searchColumns.map(([key, title]) =>
          `<th><button data-sort="${key}">${t(title)} <span aria-hidden="true"></span></button></th>`
        ).join('')}</tr></thead>
        <tbody id="rvMatches"></tbody>
      </table>
      <p class="rvNote" id="rvEmpty">${t("No results")}</p>
      ${btn('MoreResults', t("Show more duels"))}</div>
    </article>`;
  }
  function bindSearch() {
    const panel = $('rvSearch');
    const savedKey = 'filters.' + me();
    let list, limit;
    function display() {
      $('rvMatches').innerHTML = searchRows(list, limit);
      $('rvMoreResults').hidden = limit >= list.length;
      $('rvMoreResults').textContent = t("Show more duels") + ' · ' + limit + ' / ' + list.length;
      $('rvEmpty').hidden = !!list.length;
    }
    function update() {
      list = filtered();
      limit = searchPageSize;
      display();
      panel.querySelector('.rvTable').scrollTop = 0;
      const demos = new Set(list.map(d => d.index));
      $('rvCount').textContent = list.length + (list.length === 1 ? ' duel · ' : t(" duels · ")) +
        demos.size + (demos.size === 1 ? t(" demo") : t(" demos"));
      for (const link of $('rvSources').querySelectorAll('[data-history]')) {
        link.closest('tr').cells[2].textContent = demos.has(+link.dataset.history) ? t("Included") : t("Filtered out");
      }
      for (const button of panel.querySelectorAll('[data-sort]')) {
        const sorted = filter.sort === button.dataset.sort;
        button.parentElement.setAttribute('aria-sort', sorted ? (filter.desc ? 'descending' : 'ascending') : 'none');
        button.querySelector('span').textContent = sorted ? (filter.desc ? '↓' : '↑') : '↕';
      }
      for (const button of panel.querySelectorAll('[data-choice]')) {
        const selected = filter[button.dataset.choice];
        button.setAttribute('aria-pressed', String(button.value ? selected === button.value : !!selected));
      }
    }
    panel.oninput = ({ target }) => {
      if (!target.dataset.term) return;
      filter = { ...filter, [target.dataset.term]: target.value };
      update();
    };
    panel.onclick = e => {
      const button = e.target.closest('button');
      if (!button) return;
      const { choice, sort } = button.dataset;
      if (choice) {
        const v = filter[choice];
        filter = { ...filter, [choice]: button.value ? (button.value === v ? '' : button.value) : !v };
        if (choice === 'key' || choice === 'weapon') button.remove();
      } else if (sort) {
        filter = { ...filter, sort, desc: sort === filter.sort && !filter.desc };
      } else return;
      update();
    };
    on('MoreResults', () => {
      const table = panel.querySelector('.rvTable');
      const top = table.scrollTop;
      limit += searchPageSize;
      display();
      table.scrollTop = top;
    });
    on('Clear', () => {
      filter = {};
      render();
      $('rvenemy').focus();
    });
    on('NameQuery', () => {
      $('rvSaveForm').hidden = !$('rvSaveForm').hidden;
      if (!$('rvSaveForm').hidden) $('rvTitle').focus();
    });
    $('rvSaveForm').onsubmit = e => {
      e.preventDefault();
      const title = val('Title').trim();
      if (!title) {
        status(t("Name the filter to save it."));
        return $('rvTitle').focus();
      }
      save(savedKey, [{ name: title, filter }, ...local(savedKey, []).filter(s => s.name !== title)].slice(0, 20));
      render();
    };
    update();
  }
  const metrics = [
    "First shot within limit",
    "Duels won",
    "Median delay (ms)",
  ];
  function series() {
    return history
      .map((h, index) => ({ ...h, ordinal: index + 1 }))
      .filter((h) => !mapFilter || h.map === mapFilter)
      .map(h => sideFilter ? { ...h, duels: h.duels.filter(d => d.side === +sideFilter) } : h)
      .filter((h) => h.duels.length)
      .slice(period === 'all' ? 0 : -Number(period));
  }
  function trends() {
    if (!history.length) return '';
    const data = series(),
      all = M.stats(data.flatMap((h) => h.duels)),
      maps = group(data, (h) => h.map);
    const heads = ['first', 'win', 'delay'];
    return (
      '<article id="rvPeriod"><div class="rvPills">' +
        [['all', 'All demos'], ['3', 'Last 3'], ['5', 'Last 5'], ['10', 'Last 10'], ['20', 'Last 20']]
          .map(([n, text]) => chip('period', n, t(text), n === period)).join('') +
        '<i></i>' + ['3', '2'].map(n => chip('side', n, sideName(+n), n === sideFilter)).join('') +
        '<i></i>' + group(history, h => h.map).filter(Boolean).sort()
          .map(map => chip('map', map, map.replace(/^de_/, ''), map === mapFilter)).join('') +
      '</div>' + hint(t("Demos in index order, from first added to most recent. Click a bar to explore its duels.")) + '</article>' +
      kpis(
        [t("Demos"), data.length, maps.length + t(" maps shown")],
        [t("Duels"), all.total, all.measured + t(" speeds measured")],
        [t(metrics[0]), pct(all.first), all.stable + ' / ' + all.measured],
        [t(metrics[1]), pct(all.win), all.won + ' / ' + (all.won + all.lost)],
      ) +
      heads
        .map((k, i) => {
          const vals = data.map((h) => M.stats(h.duels)[k]),
            max = i === 2 ? Math.max(1, ...vals) : 100;
          return box(
            i === 2 ? t("Median time to first damage") : t(metrics[i]),
            '<div class="rvBars">' +
              vals
                .map(
                  (v, j) =>
                    `<button data-history="${data[j].ordinal - 1}" title="${esc(data[j].file.split(/[\\/]/).pop())}"><b>${i === 2 ? ms(v) : pct(v)}</b><i style="height:${v == null ? 0 : Math.round((68 * v) / max)}px"></i><span>#${data[j].ordinal} · ${esc(data[j].map.replace(/^de_/, ""))}</span><small>${esc(
                      shortFile(data[j])
                        .replace(/-m\d+-.+$/, '')
                        .replace('-vs-', ' · '),
                    )}</small></button>`,
                )
                .join('') +
              '</div>',
          );
        })
        .join('')
    );
  }
  let goalState;
  function goals() {
    // The currently loaded match already has positions, effects and a full analysis.
    if (history.includes(current) && !current.events) {
      m.goalEvents ??= GoalMetrics.events(m, M);
      current.events = m.goalEvents[me()] ?? [];
    }
    goalState = GoalPanel.layout(history, me());
    return goalState.html;
  }
  function locateExample(d) {
    const r = m.rounds.find(x => x.n === d.r);
    if (!r) return;
    if (d.index != null) {
      const index = matchThrows(r).findIndex(u => u.id === me() && u.tick === d.t);
      if (index >= 0) return selectThrow(r, index);
      page = 10;
      position(d.t);
      focus = me();
    } else {
      page = 5;
      sub = d.victim ? 'trades' : 'moments';
      position(Math.max(r.start, d.t - 2 * m.tr));
      tradeEvent = r.trades.find(x => x.tick === d.t && x.victim === d.victim);
      focus = d.victim ?? me();
    }
    const p = M.sample(m, focus, tick);
    if (map?.lower && p) layer = RadarGeometry.floor(map, p.z);
  }
  function replayExample(h, d) {
    CopeNav.remember();
    if (d.id != null) return openResult(h, d.id);
    if (h.key !== m.key) return openResult(h, null, d);
    locateExample(d);
    render();
  }
  function add(d) {
    if (!d || session.some((s) => s.id === d.id)) return;
    const r = at(d.firstContactTick);
    if (!r) return;
    session.push({
      id: d.id,
      start: Math.max(r.start, d.firstContactTick - m.tr * 4),
      end: Math.min(r.end, d.lastContactTick + m.tr * 2),
      rate: 1,
      note: '',
      question: '',
    });
    persist();
  }
  function focusReady() { return !!m && !!S.analysis && !loading && current?.player===me(); }
  function focusShot(row,clip) {
    if (!focusReady() || !clip) return;
    CopeNav.remember();
    if (followingPlayback()) setFollow(false);
    if (row.d) {
      selectDuel(row.d.id);
      dashboardDuel=row.d.id;
      locate(row.d);
    } else {
      did=focus=undefined;
      dashboardDuel=S.selectedDuel;
    }
    duelPane='sequence';
    const r=at(row.tick);
    if (!r) return;
    rn=r.n;
    tick=Math.max(r.start,clip.start);
    active=-1;
    page=1;
    if (V.tab!=='review') showTab('review');
    render(previewUntil(clip.end,true));
  }
  function focusSession(rows,question) {
    if (!focusReady()) return;
    for (const row of rows) {
      const d=row.d, r=d && at(d.firstContactTick);
      if (!r || session.some(s=>s.id===d.id)) continue;
      const start=Math.max(r.start,row.tick-m.tr*2), end=Math.min(r.end,row.tick+m.tr);
      if (end<=start) continue;
      session.push({id:d.id,start,end,rate:0.5,note:'Tick '+row.tick,question:question(row).slice(0,160)});
    }
    persist();
    drawer();
  }
  function playEntry(i, autoplay = true) {
    const s = session[i];
    if (!s) return;
    drawerEl.close();
    locate(ds().find((d) => d.id === s.id));
    tick = s.start;
    rate = s.rate;
    active = i;
    go(6);
    if (autoplay) $('rvPlay')?.click();
  }
  function sessions() {
    return (
      row(
        choices(
          'SessionDuel',
          [
            ['', t("Add duel…")],
            ...ds()
              .filter((d) => !session.some((s) => s.id === d.id))
              .map((d) => [d.id, 'R' + d.round + ' · #' + d.id + ' ' + d.enemyName]),
          ],
          '',
        ),
        btn('PlayList', t("▶ Play in 2D"), true),
        '<label><input id="rvMask" type="checkbox" ' +
          (mask ? 'checked' : '') +
          '>' +
          t(" Pause before contact") +
          '</label>',
        link('go', 14, t("Share")),
      ) +
      hint(
        t("One session per player per demo. Times are ticks. Notes are saved locally."),
      ) +
      (session.length
        ? session
            .map((s, i) => {
              const d = ds().find((d) => d.id === s.id);
              return box(
                'R' +
                  d.round +
                  '    ·    #' +
                  s.id +
                  '    /    ' +
                  d.enemyName +
                  '    ·    ' +
                  ((s.end - s.start) / m.tr).toFixed(1) +
                  ' s',
                row(
                  link('entry', i, '▶ ' + t("Watch")),
                  link('up', i, '↑'),
                  link('down', i, '↓'),
                  link('remove', i, t("Remove")),
                  link('edit', i, t("Annotate")),
                  t("Start"),
                  field('Start' + i, s.start, '', 'number'),
                  t("End"),
                  field('End' + i, s.end, '', 'number'),
                  choices(
                    'Rate' + i,
                    [0.25, 0.5, 1, 2, 4].map((v) => [v, v + '×']),
                    s.rate,
                  ),
                ) +
                  row(
                    field('Note' + i, s.note, t("Coach note")),
                    field('Question' + i, s.question, t("Question for the player")),
                  ),
              );
            })
            .join('')
        : hint(
            t("Add a duel or a selection from Overview."),
          ))
    );
  }
  function report() {
    return (
      row(
        btn('PDF', 'PDF', true),
        btn('CSV', 'CSV'),
        btn('Share', t("Export session")),
        btn('Import', t("Import session")),
        '<input type="file" id="rvFile" hidden accept=".json">',
      ) +
      hint(
        t("Sessions contain notes and a demo reference without local paths. Open the same demo and player to import."),
      ) +
      '<div id="rvPrint"><img class="report-logo" src="../../brand/logo-noir.svg" alt="DuelLens" height="32">' +
      box(
        name(me()) + '    ·    ' + demoTitle(m.meta.file),
        overview().split('<div class="rvGrid">')[0],
      ) +
      box(
        t("Review session"),
        table(
          ['#', 'R', t("Opponent"), 'Note', 'Question'],
          session.map((s) => {
            const d = ds().find((x) => x.id === s.id);
            return [d.id, d.round, esc(d.enemyName), esc(s.note), esc(s.question)];
          }),
        ),
      ) +
      box(t("Duel details"), list(ds())) +
      '</div>'
    );
  }
  async function importSession(data) {
    const ok = (v, n) => Number.isInteger(v) && v >= 0 && v <= n;
    if (
      data.version !== 1 ||
      data.key !== m.key ||
      data.player !== me() ||
      !Array.isArray(data.session) ||
      !Array.isArray(data.notes) ||
      data.session.length > ds().length ||
      data.notes.length > 2000
    )
      throw Error();
    const text = (x) => typeof x === 'string' && x.length <= 160;
    for (const s of data.session) {
      const d = ds().find((d) => d.id === s.id),
        r = d && at(d.firstContactTick);
      if (
        !r ||
        !ok(s.start, r.end) ||
        s.start < r.start ||
        !ok(s.end, r.end) ||
        s.end <= s.start ||
        ![0.25, 0.5, 1, 2, 4].includes(s.rate) ||
        !text(s.note) ||
        !text(s.question)
      )
        throw Error();
    }
    for (const n of data.notes) {
      if (
        !ok(n.tick, m.meta.lastTick) ||
        !['upper', 'lower'].includes(n.layer) ||
        !MarkEditor.validGeometry(n) ||
        !text(n.text) ||
        !/^#[0-9a-f]{6}$/i.test(n.color)
      )
        throw Error();
    }
    const confirmed = await Experience.ask(
      "Replace session and annotations?",
      "The imported file will replace the current clips and drawings for this player. This cannot be undone.",
      "Replace",
    );
    if (!confirmed || m?.key !== data.key || me() !== data.player) return;
    session = data.session;
    notes = data.notes;
    undo = [];
    redo = [];
    selectedMark = active = -1;
    persist();
    render();
  }
  const heatColors = {
    won: '#86efae', lost: '#ff6863', other: '#ffce65', effects: '#b59aff', time: '#55cbff',
  };
  function heatLegend() {
    const labels = {
      won: t("Won"), lost: t("Lost"), other: t("Other"), effects: t("Grenade effects"),
      time: t("Presence"), kill: t("Kills"), death: t("Deaths"),
    };
    const keys = ['all', 'contact'].includes(heat) ? ['won', 'lost', 'other'] : [heat];
    const dots = keys.map(key => {
      const color = heatColors[key] ?? heatColors[key === 'kill' ? 'won' : 'lost'];
      return `<span><i aria-hidden="true" style="background:${color}"></i>${esc(labels[key])}</span>`;
    });
    const help = heat === 'effects' ? t("Select an area on the map, then choose a throw.")
      : t("Click to isolate nearby events.");
    return `<div class="rvNote rvHeatLegend">${esc(help)}${dots.join('')}</div>`;
  }
  function heatData() {
    const a = [],
      wanted = (n) => !heatRound || +heatRound === n;
    const add = (p, k, d, tick, color, soft = false) => {
      if (p && wanted(at(tick)?.n) && (heat === 'all' || heat === k)) a.push({ ...p, d, tick, color, soft });
    };
    if (heat === 'effects')
      for (const r of m.rounds) {
        if (!wanted(r.n)) continue;
        matchThrows(r).forEach((u, index) => {
          if (Number.isFinite(u.effect?.x)) add({ ...u.effect, index, u }, heat, null, u.tick, heatColors.effects);
        });
      }
    if (heat === 'time')
      for (const r of m.rounds)
        if (wanted(r.n))
          for (let i = r.start; i < r.end; i += 32) add(M.sample(m, me(), i), heat, null, i, heatColors.time, true);
    for (const d of ds()) {
      const x = d.firstContactTick;
      if (['all', 'won', 'lost', 'contact'].includes(heat))
        add(
          M.sample(m, me(), x - 1),
          heat === 'contact' ? 'contact' : d.outcome,
          d,
          x,
          heatColors[d.outcome] ?? heatColors.other,
        );
    }
    if (heat === 'death' || heat === 'kill')
      for (const e of m.deaths)
        if ((heat === 'death' ? e.victim : e.attacker) === me())
          add(M.sample(m, me(), e.tick - 1), heat, null, e.tick, heat === 'death' ? heatColors.lost : heatColors.won);
    return a;
  }
  function drawingList() {
    return notes
      .map(
        (n, i) =>
          '<div class="rvDrawing"><button data-mark="' +
          i +
          '" class="btn" aria-pressed="' +
          (i === selectedMark) +
          '"><span style="color:' +
          n.color +
          '">' +
          { circle: '◯', arrow: '➜', freehand: '✎', note: 'T' }[n.tool] +
          '</span> #' +
          (i + 1) +
          ' · R' +
          at(n.tick)?.n +
          ' · ' +
          esc(n.text || n.tick) +
          '</button></div>',
      )
      .join('');
  }
  function board() {
    const r = round(),
      heatMode = page === 4,
      s = session[active],
      d = duel();
    const video = page === 15;
    if (video) {
      clipStart ??= Math.max(r.start, Math.round(tick) - m.tr * 3);
      clipEnd ??= Math.min(r.end, Math.round(tick) + m.tr * 3);
    }
    const tools =
      page === 12
        ? box(
            t("Draw on map"),
            row(btn('Image', t("Export map as PNG"))) +
              hint(
                lockedTool(tool) ? toolHint(tool) : tool === 'freehand'
                  ? t("Draw over any mark. Use the pointer to move a stroke.")
                  : tool === 'note'
                  ? t("Drag a box and type. Enter saves, Shift + Enter adds a line. Click text to edit or drag a corner to resize.")
                  : t("Drag a handle to adjust or the middle to move. Draw elsewhere to add a mark."),
              ) +
              hint(
                t("Right-click to delete. Marks stay visible for ± 2 s on this floor."),
              ) +
              '<div id="rvDrawingList">' +
              drawingList() +
              '</div>',
          )
        : '';
    const videoUI = video
      ? box(
          t("Tactical clip • WebM"),
          '<div id="rvClipInfo"></div>' +
            hint(
              t("Hover over the clip track and click to extend. Drag the handles to trim."),
            ) +
            row(btn('Preview', t("Preview selection"))) +
            row(
              btn('Clip', t("Generate clip"), true),
              btn('Batch', t("Session clips")),
              btn('Stop', t("Cancel")),
            ) +
            hint(
              t("Animated map 1024 × 1024, silent. Maximum 60 seconds per clip. Keep this page open while rendering."),
            ),
        )
      : '';
    const heatUI = heatMode
      ? box(
          t("Active layer"),
          row(
            choices(
              'Heat',
              [
                ['all', t("All duels")],
                ['won', t("Won duels")],
                ['lost', t("Lost duels")],
                ['kill', t("Kills")],
                ['death', t("Deaths")],
                ['contact', t("Contacts")],
                ['effects', t("Grenade effects")],
                ['time', t("Presence")],
              ],
              heat,
            ),
            choices(
              'HeatRound',
              [['', t("All rounds")], ...m.rounds.map((r) => [r.n, 'R' + r.n])],
              heatRound,
            ),
          ) +
            heatLegend() +
            '<div id="rvHits"></div>',
        )
      : '';
    return (
      (s
        ? box(
            active + 1 + ' / ' + session.length + ' · R' + rn + ' · #' + s.id + ' · ' + (d?.enemyName ?? ''),
            esc(s.question) +
              row(
                session[active + 1]
                  ? link('entry', active + 1, t("Next sequence →"))
                  : '',
                link('go', 3, t("Session")),
              ),
          )
        : '') +
      tools +
      videoUI +
      heatUI +
      (page === 6 && !(mask && s)
        ? box(
            t("Events"),
            table(
              ['+ s', t("Player"), '→'],
              m.deaths
                .filter((e) => at(e.tick) === r)
                .map((e) => [seek(e.tick, elapsed(e.tick)), esc(name(e.attacker)), esc(name(e.victim))]),
            ),
          )
        : '')
    );
  }
  function clipRange(r) {
    const handle = (id, text, value) =>
      '<input type="range" min="' +
      r.start +
      '" max="' +
      r.end +
      '" value="' +
      value +
      '" aria-label="' +
      text +
      '" id="rv' +
      id +
      '">';
    return (
      '<div class="rvRange">' +
      handle('From', t("Clip start"), clipStart) +
      handle('Until', t("Clip end"), clipEnd) +
      '<span id="rvGhost" hidden></span></div><div class="rvBounds"><strong id="rvDuration"></strong></div>'
    );
  }
  const lockedTool = key => key === 'pan' || key === 'erase';
  const toolHint = key => key === 'pan'
    ? t("Pan the zoomed map with left drag · Shortcut: hold the middle mouse button and drag · Esc to exit")
    : t("Delete a mark with left click · Shortcut: right-click · Ctrl + Z to undo · Esc to exit");
  function drawingTools() {
    const icon = path => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    const items = [
      ['pointer', '↖', t("Pointer · select or adjust a mark")],
      ['pan', icon('M7 12V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7c-3 0-5-2-7-5l-3-5c-1-2 1-3 2.5-2L7 13'), toolHint('pan')],
      ['arrow', '➜', t("Arrow · drag on map")],
      ['circle', '◯', t("Area · drag from center")],
      ['freehand', icon('M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4'), t("Freehand · drag to draw, click to add a dot")],
      ['note', 'T', t("Text · draw a box and type")],
      ['erase', icon('M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7'), toolHint('erase')],
    ];
    return (
      '<div class="rvDrawTools" role="group" aria-label="' +
      t("Annotate map") +
      '">' +
      items
        .map(
          ([key, icon, label]) =>
            '<button data-tool="' +
            key +
            '" title="' +
            label +
            '" aria-label="' +
            label +
            '" aria-pressed="' +
            (tool === key) +
            '">' +
            icon +
            '</button>',
        )
        .join('') +
      field('Color', notes[selectedMark]?.color ?? color, t("Color"), 'color') +
      '<button id="rvUndo" title="' +
      t("Undo · Ctrl + Z") +
      '">↶</button><button id="rvRedo" title="' +
      t("Redo · Ctrl + Y") +
      '">↷</button></div>'
    );
  }
  function mapPane() {
    const r = round(),
      heatMode = page === 4;
    const index = m.rounds.indexOf(r);
    const arrow = (delta, text, glyph) => {
      const next = m.rounds[index + delta];
      return `<button class="btn small rvAdjacent" aria-label="${text}" title="${text}" ${next ? 'data-round="' + next.n + '"' : 'disabled'}>${glyph}</button>`;
    };
    const steps =
      (mask && session[active]) || heatMode
        ? ''
        : '<div class="rvSteps">' +
          r.steps
            .map(
              (s) =>
                '<button data-tick="' +
                s.tick +
                '" title="' +
                elapsed(s.tick) +
                '">' +
                score(s) +
                '<small>' +
                elapsed(s.tick) +
                '</small></button>',
            )
            .join('') +
          '</div>';
    return (
      '<div class="rvMap"><div class="rvViewport"><div class="rvMapTop">' +
      arrow(-1, t("Previous round"), '‹') +
      '<strong>' + (heatMode && !heatRound ? t("Full match") : 'R' + rn) + '</strong>' +
      arrow(1, t("Next round"), '›') +
      layers() +
      (side(r) && !(heatMode && !heatRound)
        ? `<span class="rvMySide c${side(r)}"><b>${esc(name(me()))}</b> · ${sideName(side(r))}</span>`
        : '') +
      '<span class="spacer"></span>' +
      '<button class="btn small" id="rvFit" aria-pressed="' + closeUp + '" title="' +
      t("Frame the action · Escape for full map") + '">' +
      (closeUp ? t("⛶ Map") : t("⛶ Zoom in")) + '</button>' +
      btn('Minus', '−') +
      btn('Zoom', Math.round(zoom * 100) + '%') +
      btn('Plus', '+') +
      '</div>' +
      (page === 1 && did != null && closeUp ? '<label class="rvOthers chk"><input id="rvOthers" type="checkbox" ' +
        (showOthers ? 'checked' : '') + '>' + t("Other players") + '</label>' : '') +
      '<div class="rvPlane"><canvas id="rvBoard" width="1024" height="1024"></canvas></div></div>' +
      (heatMode
        ? ''
        : steps +
          '<input id="rvTimebar" aria-label="Temps" type="range" min="' +
          r.start +
          '" max="' +
          r.end +
          '" value="' +
          tick +
          '">' +
          (page === 15 ? clipRange(r) : '') +
          '<div class="rvTransport">' +
          btn('Play', '▶', true) +
          choices(
            'Speed',
            [0.25, 0.5, 1, 2, 4, 8].map((x) => [x, x + '×']),
            rate,
          ) +
          '<b id="rvTime"></b><label class="rvMatchTick" title="' +
          t("Match tick · Enter to seek") +
          '">Tick ' +
          field('Tick', Math.round(tick), t("Match tick"), 'number') +
          '</label><span class="spacer"></span>' +
          btn('Sync', t("Follow CS2")) +
          btn('Jump', t("Watch in CS2")) +
          '</div>') +
      '<div class="rvModes rvTools">' +
      drawingTools() +
      boardModes
        .map((n) =>
          mode(
            n,
            n === 15
              ? t("Clips")
              : n === 12
                ? titleOf(n) + ' <span id="rvDrawingCount">' + notes.length + '</span>'
                : titleOf(n),
          ),
        )
        .join('') +
      '</div></div>'
    );
  }
  function mode(n, title) {
    return '<button data-go="' + n + '" aria-pressed="' + (page === n) + '">' + title + '</button>';
  }
  function duelView() {
    const summary = overview();
    const d = (followingPlayback() ? ds() : visibleDuels()).find(x => x.id === did && x.round === rn);
    const list = '<div id="rvTableSlot" class="rvList" ' + (duelPane === 'sequence' ? '' : 'hidden') + '></div>';
    if (duelPane !== 'sequence') return summary + list;
    if (!d) {
      const empty = followingPlayback() && S.selectedDuel == null ? '<div id="rvGapSlot"></div>' :
        hint(t("Select a duel in the table or chart."));
      return summary + list + '<div class="rvInspect">' + empty + '</div>';
    }
    const { versus, legend, metrics, shots } = duelContent(d, true);
    const rows = visibleDuels(), i = rows.indexOf(d);
    const grip = title => `<div class="rvSplitGrip" role="separator" aria-orientation="horizontal"
      tabindex="0" aria-label="${title}" title="${t("Drag to resize or use the up and down arrows. Double-click to reset.")}"></div>`;
    const panels = [
      ['stats', t("Key stats"), metrics],
      ['shots', t("Shots") + ' · ' + d.shots.length, shots],
      ['face', t("Head to head"), detail()],
    ];
    return summary + `<div class="rvInspect rvDuelContent rvSequenceGrid">
      ${list}${grip(t("Duel list and graph"))}
      <section class="rvPlot">
      <div class="rvDuelHead">
        <button class="btn small" id="rvPrevDuel" title="${t("Previous duel")}" ${i > 0 ? '' : 'disabled'}>‹</button>
        <button class="btn small nm" id="rvContact" title="${t("Jump to first contact (0 s on the graph)")}">#${d.id} · R${d.round} · ${elapsed(d.firstContactTick)}</button>
        <button class="btn small" id="rvNextDuel" title="${t("Next duel")}" ${i + 1 < rows.length ? '' : 'disabled'}>›</button>
        ${versus}<button class="btn small" id="rvReplayDuel">▶ Replay 2D</button>
        <button class="btn small" id="rvWatchDuel">${t("Watch in CS2")}</button>
        <button class="btn small rvPlotInfo" popovertarget="rvPlotLegend" title="${t("Duel and shot legend")}">ⓘ</button>
      </div>
      <div id="rvPlotLegend" popover>${versus}${legend}</div>
      <article><div class="sub-head"><h3>${t("Speed and shots")} · #${d.id} · ${esc(d.enemyName)}</h3>
      <div class="legend"><span><i class="line"></i>${t("Speed")}</span><span><i class="zone"></i>${t("Under limit")} (≤34 %)</span></div></div>
      <div id="rvSpeedChart" title="${t("Drag to scrub · Shift + click to watch in CS2")}"></div>
      <div id="rvSequence" class="chart-box seq"></div>${legend}</article>
      </section>
      ${grip(t("Graph and details"))}
      <section class="rvDetails">
        <div class="rvDetailTabs">
          ${panels.map(([key,label]) => `<button data-detail="${key}" aria-controls="rvDetail-${key}" aria-pressed="${duelDetail === key}">${label}</button>`).join('')}
          <button class="rvResetLayout" aria-label="${t("Reset pane heights")}" title="${t("Reset pane heights")}">↺</button>
        </div>
        ${panels.map(([key,,body]) => `<div class="rvDetailBody" id="rvDetail-${key}" ${duelDetail === key ? '' : 'hidden'}>${body}</div>`).join('')}
      </section>
    </div>`;
  }
  function noteChange(next, index = -1, quiet = false) {
    undo.push(notes);
    if (undo.length > 60) undo.shift();
    redo = [];
    notes = next;
    selectedMark = index;
    persist();
    if (!quiet) render();
  }
  function undoMark(reverse) {
    const from = reverse ? redo : undo,
      to = reverse ? undo : redo;
    if (!from.length) return;
    to.push(notes);
    notes = from.pop();
    selectedMark = -1;
    persist();
    render();
  }
  function deleteMark() {
    if (notes[selectedMark]?.layer === layer && Math.abs(tick - notes[selectedMark].tick) <= 2 * m.tr)
      noteChange(notes.filter((_, i) => i !== selectedMark));
  }
  document.addEventListener('keydown', (e) => {
    if (
      isEditingText(e) ||
      V.tab !== 'review' ||
      !$('rvBoard') ||
      $('rvBoard').classList.contains('recording') ||
      !m ||
      document.querySelector('dialog[open]') ||
      e.target.matches('input:not(#rvOthers),textarea,select')
    )
      return;
    if (e.altKey || e.metaKey || (e.ctrlKey ? !['z','y'].includes(e.key.toLowerCase()) : e.shiftKey)) return;
    if (e.key === 'Enter' && tableActive() && duelPane === 'sequence' && !e.target.closest('button,[data-preview]')) {
      $('rvWatchDuel')?.click();
    } else if (tableActive() && !e.altKey && !e.ctrlKey && ['ArrowDown','ArrowUp','j','k'].includes(e.key)) {
      const list = visibleDuels(), i = list.findIndex(d => d.id === did);
      const next = list[i < 0 ? 0 : i + (['ArrowDown','j'].includes(e.key) ? 1 : -1)];
      if (next) {
        pickDuel(next.id);
        $('duelTable').querySelector('tr.sel')?.focus({ preventScroll: true });
      }
    } else if (e.key === 'Delete') deleteMark();
    else if (e.ctrlKey && ['z', 'y'].includes(e.key.toLowerCase()))
      undoMark(e.shiftKey || e.key.toLowerCase() === 'y');
    else if (e.key === 'Escape') {
      const quick = root.querySelector('.rvQuick[open]');
      if (quick) {
        quick.open = false;
        quick.querySelector('summary').focus();
        return;
      }
      if (document.querySelector(':popover-open,#coachTip:not([hidden])')) return;
      if (lockedTool(tool)) return root.querySelector('[data-tool="' + tool + '"]').click();
      if (selectedMark < 0 && closeUp) return $('rvFit').click();
      selectedMark = -1;
      render();
    } else return;
    e.preventDefault();
  });
  async function exportFile(kind, data) {
    try {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      const ok = await api.reviewSave(kind, bytes);
      status(ok ? t("Saved") : t("Export cancelled"));
      return ok;
    } catch {
      status(t("Export failed"));
      return false;
    }
  }
  async function camera(id = me()) {
    const ok = await api.reviewCamera(S.header.resumeKey, id, Math.round(tick)).catch(() => false);
    status(
      ok
        ? t("Camera confirmed · analysis locked")
        : t("Camera not confirmed. Open the same demo in CS2."),
    );
  }
  function bindBoard(selectionPreview) {
    const canvas = $('rvBoard'),
      b = ReviewBoard.create(canvas, m, map, t),
      bar = $('rvTimebar'),
      s = session[active],
      r = round();
    const points = page === 4 ? heatData() : null,
      signal = controller.signal;
    let pulse = 0,
      previewing = false,
      job;
    let hits = [],
      playing = false,
      sync = false,
      last = 0,
      raf,
      editor,
      paused = false;
    const selectedDuel = page === 1 && did != null && duel()?.round === rn ? duel() : null;
    let precise;
    if (closeUp && selectedDuel) {
      window.DuelRadar.positions(S.header.resumeKey, me(), did).then(data => {
        if (signal.aborted || !data?.tracks) return;
        precise = { start:data.start, end:data.end, tracks:new Map(data.tracks.map(track => [track.steamid,track])) };
        draw();
      });
    }
    function playerFloor(time) {
      const track = precise?.tracks.get(me());
      const point = RadarGeometry.sample(track, Math.round(time) - (precise?.start ?? 0)) ?? M.sample(m, me(), time);
      return point ? RadarGeometry.floor(map, point.z) : layer;
    }
    const frame = (tick, r0 = r, floor = layer, target = me()) => {
      if (!job && autoFloor && canFollowFloor()) floor = playerFloor(tick);
      canvas.dataset.floor = floor;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(zoom, 0, 0, zoom, 512 - center[0] * zoom, 512 - center[1] * zoom);
      return b.draw({
        duel: closeUp && !job ? selectedDuel : null,
        showOthers,
        precise: job ? null : precise,
        isolate: chosenThrow(),
        effects: chosenThrow() ? [chosenThrow()] : matchThrows(r0),
        pulse: page === 10 && !playing && !sync ? pulse : 0,
        path: showPath ? trajectory(chosenThrow()) : [],

        tick,
        round: r0,
        layer: floor,
        points,
        focus,
        trade: page === 5 && sub === 'trades' && !job ? tradeEvent : null,
        me: target,
        mask: mask && !!s,
        marks: notes.filter((n) => n.layer === floor && Math.abs(n.tick - tick) <= 2 * m.tr),
        ...(job ? {} : editor?.preview()),
      });
    };
    let chart;
    if ($('rvSpeedChart')) {
      const d = duel(),
        container = $('rvSpeedChart');
      const observer = new ResizeObserver(() => {
        if (signal.aborted) return;
        chart = Charts.speedChart(container, {
          trace: d.speedTrace,
          shots: d.shots,
          tickrate: m.tr,
          zeroTick: d.firstContactTick,
          height: Math.max(85, container.clientHeight),
          events: [{tick:d.killTick,label:'kill'}, {tick:d.deathTick,label:'death'}].filter(e => e.tick != null),
          onPreview: value => {
            if (value == null) draw();
            else if (!playing && !sync) frame(Math.max(r.start,Math.min(r.end,value)));
          },
          onClick: value => api.gotoTick(value, false),
          tooltip: tip,
          playhead: tick,
          onScrub: (value, first) => {
            if (first) {
              CopeNav.remember();
              if (followingPlayback()) setFollow(false);
            }
            stop();
            tick = Math.max(r.start, Math.min(r.end, value));
            draw();
          },
        });
        Charts.firingSequence($('rvSequence'), d.shots, {tooltip:tip, x:chart?.x, width:chart?.width, onSeek:seekShot});
      });
      function seekShot(value) {
        if (followingPlayback()) setFollow(false);
        CopeNav.remember();
        stop();
        tick = Math.max(r.start, Math.min(r.end, value));
        draw();
      }
      for (const tr of root.querySelectorAll('.shots tr[data-shot]')) {
        tr.onclick = e => {
          const btn = e.target.closest('[data-cs-tick]');
          if (btn) api.gotoTick(+btn.dataset.csTick, true);
          else seekShot(+tr.dataset.shot);
        };
      }
      observer.observe(container);
      signal.addEventListener(
        'abort',
        () => {
          observer.disconnect();
          tip.hide();
        },
        { once: true },
      );
    }
    function draw() {
      if (!job && autoFloor && canFollowFloor()) layer = playerFloor(tick);
      chart?.setPlayhead?.(tick);
      hits = frame(tick);
      if (
        selectedMark >= 0 &&
        (!notes[selectedMark] ||
          notes[selectedMark].layer !== layer ||
          Math.abs(notes[selectedMark].tick - tick) > 2 * m.tr)
      ) {
        selectedMark = -1;
        if ($('rvDrawingList')) $('rvDrawingList').innerHTML = drawingList();
        if ($('rvColor')) $('rvColor').value = color;
      }
      if (pin && points) b.mark({ tool: 'circle', a: pin, b: [pin[0] + 85, pin[1]], color: '#fafaff' });
      if (bar) {
        if (page === 1 && duelPane === 'sequence' && !job) updateDuelTime?.(tick);
        bar.value = tick;
        const index = r.steps.findLastIndex((x) => x.tick <= tick);
        if (bar.dataset.step !== String(index)) {
          bar.dataset.step = String(index);
          root
            .querySelectorAll('.rvSteps button')
            .forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
          root
            .querySelectorAll('.rvEvent[data-tick]')
            .forEach((el) =>
              el.setAttribute('aria-pressed', String(+el.dataset.tick === r.steps[index]?.tick)),
            );
        }
        if ($('rvTick') && document.activeElement !== $('rvTick')) $('rvTick').value = Math.round(tick);
        $('rvTime').textContent = '+' + ((tick - r.start) / m.tr).toFixed(1) + ' s';
      }
    }
    if (chosenThrow()) {
      refreshPath = () => {
        if (signal.aborted || !chosenThrow()) return;
        $('rvPathStatus').innerHTML = pathControls(chosenThrow());
        on('Trajectory', () => {
          if (pathFailed) return loadPaths();
          showPath = !showPath;
          refreshPath();
        });
        draw();
      };
      if (!paths && !pathFailed && !pathBusy) loadPaths();
      else refreshPath();
    }
    const showDamage = chosenThrow();
    function clearSelectionPreview() {
      selectionPreview = null;
      if (bar) delete $('rvPlay').dataset.selectionPreview;
    }
    autoplay.addEventListener('change', () => {
      if (!autoplay.checked && selectionPreview) {
        stop();
        clearSelectionPreview();
      }
    }, { signal });
    if (
      showDamage?.kind === 'hegrenade' &&
      showDamage.hits?.length &&
      Math.abs(tick - showDamage.tick) <= 2 &&
      !document.body.classList.contains('still') &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const start = performance.now();
      const rise = (now) => {
        if (signal.aborted || playing || sync || Math.abs(tick - showDamage.tick) > 2) return;
        pulse = Math.min(1, (now - start) / 650);
        draw();
        if (pulse < 1) requestAnimationFrame(rise);
      };
      requestAnimationFrame(rise);
    }
    function stop() {
      previewing = false;
      playing = sync = false;
      cancelAnimationFrame(raf);
      if (bar) {
        $('rvPlay').textContent = '▶';
        $('rvPlay').dataset.playing = 'false';
      }
    }
    function loop(now) {
      if (signal.aborted) return;
      if (sync) {
        const pos = currentTick();
        if (pos == null || !S.sync.netcon) {
          stop();
          status(t("CS2 unavailable"));
          return;
        }
        const rr = at(pos);
        if (rr && rr !== r) {
          position(pos);
          render();
          $('rvSync')?.click();
          return;
        }
        if (rr) tick = pos;
      } else if (playing) {
        const cap = previewing ? clipEnd : selectionPreview?.end ?? s?.end ?? r.end;
        const before = tick;
        tick = Math.min(cap, tick + ((now - last) * rate * m.tr) / 1000);
        if (selectionPreview && showDamage && before < showDamage.tick && tick >= showDamage.tick) {
          showThrowFloor(showDamage);
          if ($('rvLayer')) $('rvLayer').value = layer;
        }
        const point = duel()?.firstContactTick - 1;
        if (!previewing && s && mask && !paused && tick >= point) {
          tick = point;
          paused = true;
          stop();
        }
        if (tick >= cap) {
          const preview = previewing;
          stop();
          clearSelectionPreview();
          if (!preview && s && session[active + 1]) {
            playEntry(active + 1);
            return;
          }
        }
      }
      last = now;
      draw();
      if (sync || playing) raf = requestAnimationFrame(loop);
    }
    signal.addEventListener('abort', stop);
    if (page === 1 && duelPane === 'sequence') {
      const follow = setInterval(() => {
        if (playing || sync || job || !followingPlayback() || V.tab !== 'review') return;
        const pos = currentTick();
        if (pos == null || tick === pos || at(pos) !== r) return;
        tick = pos;
        draw();
      }, 100);
      signal.addEventListener('abort', () => clearInterval(follow));
    }
    canvas.addEventListener('toolchange', draw, { signal });
    draw();
    function play() {
      if (playing || sync) return stop();
      if (tick >= (s?.end ?? r.end)) {
        tick = s?.start ?? r.start;
        paused = false;
      }
      playing = true;
      $('rvPlay').dataset.playing = 'true';
      last = performance.now();
      $('rvPlay').textContent = 'Ⅱ';
      raf = requestAnimationFrame(loop);
    }
    on('Play', play);
    if (selectionPreview && tick < selectionPreview.end) {
      $('rvPlay').dataset.selectionPreview = 'true';
      if (selectionPreview.playing) play();
    }
    on('Sync', () => {
      if (sync) return stop();
      stop();
      clearSelectionPreview();
      sync = true;
      $('rvPlay').textContent = 'Ⅱ';
      raf = requestAnimationFrame(loop);
    });
    on('Jump', () => camera());
    $('rvTick')?.addEventListener('focus', () => {
      stop();
      if (followingPlayback()) setFollow(false);
      $('rvTick').select();
    });
    change('Speed', (v) => (rate = +v));
    on(
      'Timebar',
      () => {
        if (followingPlayback()) setFollow(false);
        stop();
        clearSelectionPreview();
        tick = +bar.value;
        draw();
      },
      'input',
    );
    const point = (e) => {
      const a = canvas.getBoundingClientRect();
      return [e.clientX - a.left, e.clientY - a.top].map((v, i) =>
        Math.max(0, Math.min(1024, center[i] + ((1024 * v) / a.width - 512) / zoom)),
      );
    };
    const clampCenter = () => {
      center = center.map((x) => Math.max(512 / zoom, Math.min(1024 - 512 / zoom, x)));
    };
    function scale(z, p = center) {
      const next = Math.max(1, Math.min(closeUp ? 8 : 4, z));
      center = center.map((v, i) => p[i] + ((v - p[i]) * zoom) / next);
      zoom = next;
      clampCenter();
      draw();
      $('rvZoom').textContent = Math.round(zoom * 100) + '%';
    }
    function fitAction() {
      const points = [];
      const add = p => { if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) points.push(b.project(p)); };
      if (selectedDuel) {
        for (const id of [me(), selectedDuel.enemy])
          for (let time = selectedDuel.startTick; time <= selectedDuel.endTick; time += m.step)
            add(M.sample(m, id, time));
      } else if (chosenThrow()) {
        const u = chosenThrow();
        add(M.sample(m,u.id,u.start));
        add(u.effect);
        for (const p of trajectory(u)) add(p);
      } else if (page === 5 && sub === 'trades' && tradeEvent) {
        for (const id of [tradeEvent.victim, tradeEvent.killer, tradeEvent.trader])
          if (id) add(M.sample(m,id,tradeEvent.tick-1));
      } else if (pin) points.push(pin);
      if (!points.length) add(M.sample(m,focus ?? me(),tick));
      if (!points.length) add(M.sample(m,me(),tick-1));
      const view = RadarGeometry.fit(points, 1024, 1024);
      zoom = Math.max(1,Math.min(3.2, view.scale * .76));
      center = [view.x,view.y];
      clampCenter();
      $('rvZoom').textContent = Math.round(zoom*100) + '%';
    }
    const scene = [page, rn, did, throwIndex, tradeEvent?.tick, focus, me(), layer].join('/');
    if (closeUp && !CopeNav.restoring && root.dataset.scene !== scene) fitAction();
    root.dataset.scene = scene;
    on('Fit', () => {
      const resume = sync ? 'rvSync' : playing && !previewing ? 'rvPlay' : null;
      closeUp = !closeUp;
      if (closeUp) autoFloor = true;
      root.dataset.scene = '';
      if (!closeUp) { zoom = 1; center = [512,512]; }
      render({ selectionPreview: selectionPreview && { ...selectionPreview, playing } });
      if (resume && !selectionPreview) $(resume)?.click();
    });
    change('Others', () => {
      showOthers = $('rvOthers').checked;
      localStorage.setItem('cope.radar.others', showOthers ? '1' : '0');
      draw();
    });
    on('Minus', () => scale(zoom / 1.25));
    on('Plus', () => scale(zoom * 1.25));
    on('Zoom', () => closeUp ? $('rvFit').click() : scale(1));
    canvas.tabIndex = 0;
    canvas.onkeydown = e => {
      if (e.key === 'Home') $('rvZoom').click();
      else if (e.key === '0') closeUp ? (fitAction(), draw()) : $('rvFit').click();
      else if (['=', '+', '-'].includes(e.key)) scale(zoom * (e.key === '-' ? .8 : 1.25));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    canvas.ondblclick = e => {
      if (closeUp && tool === 'pointer' && !editor?.over(point(e))) $('rvFit').click();
    };
    let pan, panned = false;
    canvas.onwheel = (e) => {
      e.preventDefault();
      if (pan || job) return;
      scale(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), point(e));
    };
    canvas.onpointerdown = canvas.onpointerup = canvas.onpointermove = canvas.onclick = null;
    // Suppress Chromium's middle-button autoscroll, including at the minimum zoom.
    canvas.addEventListener('mousedown', e => {
      if (e.button === 1) e.preventDefault();
    }, { signal });
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (job || !e.isPrimary) return;
        panned = false;
        const pointerPan = tool === 'pointer' && zoom > 1 && !editor?.over(point(e));
        if (e.button !== 1 && !(e.button === 0 && (e.shiftKey || tool === 'pan' || pointerPan))) return;
        $('rvText')?.blur();
        e.preventDefault();
        e.stopImmediatePropagation();
        panned = !pointerPan || e.shiftKey;
        if (zoom <= 1) return;
        pan = { id: e.pointerId, x: e.clientX, y: e.clientY, center };
        canvas.style.cursor = 'grabbing';
        canvas.setPointerCapture(e.pointerId);
      },
      { signal, capture: true },
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (pan?.id !== e.pointerId) return;
        e.stopImmediatePropagation();
        if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) >= 4) panned = true;
        center = [e.clientX - pan.x, e.clientY - pan.y].map(
          (x, i) => pan.center[i] - (x * 1024) / canvas.getBoundingClientRect().width / zoom,
        );
        clampCenter();
        draw();
      },
      { signal },
    );
    canvas.addEventListener('lostpointercapture', e => {
      if (pan?.id !== e.pointerId) return;
      pan = null;
      editor?.refreshCursor(point(e));
    }, { signal });
    if (points) {
      function selected() {
        const near = hits.filter((h) => !pin || Math.hypot(h.x - pin[0], h.y - pin[1]) < 85);
        $('rvHits').innerHTML =
          row(btn('Area', t("Full map")), near.length + t(" points")) +
          table(
            heat === 'effects'
              ? ['R', t("Time"), t("Throw")]
              : ['R', 'Tick', t("Duel")],
            near
              .slice(0, heat === 'effects' ? near.length : 150)
              .map(({ pt }) =>
                pt.u
                  ? [
                      'R' + at(pt.tick).n,
                      elapsed(pt.tick, at(pt.tick)),
                      link(
                        'effect',
                        at(pt.tick).n + '.' + pt.index,
                        throwTitle(pt.u) + ' · ' + name(pt.u.id),
                      ),
                    ]
                  : [
                      'R' + at(pt.tick)?.n,
                      seek(pt.tick, pt.tick),
                      pt.d ? link('duel', pt.d.id, '#' + pt.d.id + ' ' + pt.d.enemyName) : '—',
                    ],
              ),
          );
        on('Area', () => {
          pin = null;
          draw();
          selected();
        });
      }
      canvas.onclick = (e) => {
        if (panned || e.shiftKey || lockedTool(tool) || tool === 'note' || editor?.consumed) return;
        pin = point(e);
        draw();
        selected();
      };
      selected();
      change('Heat', (v) => {
        heat = v;
        pin = null;
        render();
      });
      change('HeatRound', (v) => {
        heatRound = v;
        if (v) position(m.rounds.find((x) => x.n === +v).start);
        render();
      });
    }
    {
      const refreshTools = () => {
        $('rvUndo').disabled = !undo.length;
        $('rvRedo').disabled = !redo.length;
        if ($('rvDrawingList')) $('rvDrawingList').innerHTML = drawingList();
        $('rvDrawingCount').textContent = notes.length;
        $('rvColor').value = notes[selectedMark]?.color ?? color;
        draw();
      };
      change('Color', (v) => {
        color = v;
        if (notes[selectedMark])
          noteChange(
            notes.map((n, i) => (i === selectedMark ? { ...n, color } : n)),
            selectedMark,
          );
      });
      on('Undo', () => undoMark(false));
      on('Redo', () => undoMark(true));
      editor = MarkEditor.mount({
        canvas,
        point,
        draw,
        stop,
        signal,
        translate: t,
        read: () => ({
          notes,
          tool,
          color,
          layer,
          tick,
          zoom,
          center,
          selected: selectedMark,
          visible: (n) => n.layer === layer && Math.abs(n.tick - tick) <= 2 * m.tr,
        }),
        select: (i) => {
          selectedMark = i;
          refreshTools();
        },
        save: (a, i) => {
          noteChange(a, i, true);
          refreshTools();
        },
      });
      refreshTools();
      on('Image', () => {
        const active = editor;
        editor = null;
        frame(tick);
        canvas.toBlob(async (blob) => exportFile('png', new Uint8Array(await blob.arrayBuffer())));
        editor = active;
        draw();
      });
    }
    if (page === 15) {
      $('rvStop').hidden = true;
      $('rvBatch').disabled = !session.length;
      const paintRange = () => {
        const from = $('rvFrom'),
          until = $('rvUntil'),
          len = (clipEnd - clipStart) / m.tr;
        from.value = clipStart;
        until.value = clipEnd;
        const percent = (v) => (100 * (v - r.start)) / (r.end - r.start || 1) + '%';
        from.parentNode.style.setProperty('--from', percent(clipStart));
        from.parentNode.style.setProperty('--to', percent(clipEnd));
        from.setAttribute('aria-valuetext', elapsed(clipStart));
        until.setAttribute('aria-valuetext', elapsed(clipEnd));
        $('rvDuration').textContent = len.toFixed(2) + ' s';
        $('rvClipInfo').innerHTML = kpis(
          [t("Start"), elapsed(clipStart), 'Tick ' + clipStart],
          [t("End"), elapsed(clipEnd), 'Tick ' + clipEnd],
        );
        $('rvClip').disabled = len < 1 || len > 60;
        status(
          len < 1 || len > 60
            ? t("Choose between 1 and 60 seconds.")
            : '',
        );
      };
      function bound(start, value) {
        stop();
        if (start) {
          clipStart = Math.min(r.end - 1, Math.round(value));
          if (clipStart >= clipEnd) clipEnd = Math.min(r.end, clipStart + 3 * m.tr);
        } else {
          clipEnd = Math.max(r.start + 1, Math.round(value));
          if (clipEnd <= clipStart) clipStart = Math.max(r.start, clipEnd - 3 * m.tr);
        }
        tick = start ? clipStart : clipEnd;
        paintRange();
        draw();
      }
      on('From', (e) => bound(true, +e.target.value), 'input');
      on('Until', (e) => bound(false, +e.target.value), 'input');
      const track = $('rvFrom').parentElement, ghost = $('rvGhost');
      const duration = () => ((clipEnd - clipStart) / m.tr).toFixed(2) + ' s';
      const hideGhost = () => {
        ghost.hidden = true;
        $('rvDuration').textContent = duration();
      };
      function extension(e) {
        hideGhost();
        if (job || e.buttons || e.target.matches('.rvRange input')) return;
        const rect = track.getBoundingClientRect();
        const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const value = Math.round(r.start + fraction * (r.end - r.start));
        if (value >= clipStart && value <= clipEnd) return;
        const start = value < clipStart;
        const length = (Math.max(clipEnd, value) - Math.min(clipStart, value)) / m.tr;
        const pos = (v) => (v - r.start) / (r.end - r.start) * 100 + '%';
        ghost.style.left = start ? pos(value) : pos(clipEnd);
        ghost.style.right = 'calc(100% - ' + pos(start ? clipStart : value) + ')';
        ghost.classList.toggle('earlier', start);
        ghost.hidden = false;
        $('rvDuration').textContent = duration() + ' → ' + length.toFixed(2) + ' s' + (length > 60 ? ' · 60 s max' : '');
        return {start, value};
      }
      for (const surface of [bar, track]) {
        surface.onpointermove = extension;
        surface.onpointerleave = hideGhost;
        surface.onpointerdown = hideGhost;
      }
      track.onclick = e => {
        if (job) return;
        const next = extension(e);
        if (!next) return;
        bound(next.start, next.value);
        hideGhost();
      };
      on('Preview', () => {
        stop();
        tick = clipStart;
        previewing = true;
        playing = true;
        last = performance.now();
        draw();
        $('rvPlay').textContent = 'Ⅱ';
        raf = requestAnimationFrame(loop);
      });
      paintRange();
    }
    on('Stop', () => job?.abort());
    async function record(batch) {
      if (job) return;
      const jobs = batch
        ? session.map((x) => ({ ...x, r: at(x.start) }))
        : [{ start: +val('From'), end: +val('Until'), r }];
      if (
        !jobs.length ||
        jobs.some(
          (x) =>
            !x.r ||
            !Number.isInteger(x.start) ||
            !Number.isInteger(x.end) ||
            x.start < x.r.start ||
            x.end > x.r.end ||
            x.start >= x.end ||
            x.end - x.start > 60 * m.tr,
        )
      ) {
        status(
          t("Select 1–60 seconds within a round or check your session."),
        );
        return;
      }
      stop();
      $('rvStop').hidden = false;
      job = new AbortController();
      canvas.classList.add('recording');
      signal.addEventListener('abort', () => canvas.classList.remove('recording'), { once: true });
      const capture = job;
      signal.addEventListener('abort', () => capture.abort(), { once: true });
      const frozen = [...root.querySelectorAll('button,select,input')].filter(
        (el) => el.id !== 'rvStop' && !el.disabled,
      );
      frozen.forEach((el) => (el.disabled = true));
      try {
        for (const [i, x] of jobs.entries()) {
          const p = M.sample(m, me(), x.start),
            floor = batch && p && map?.lower ? RadarGeometry.floor(map, p.z) : layer;
          const bytes = await ReviewBoard.clip(
            canvas,
            x.start,
            x.end,
            m.tr,
            (v) => {
              frame(v, x.r, floor);
              status(
                'WebM   ' +
                  (i + 1) +
                  ' / ' +
                  jobs.length +
                  '   ·   ' +
                  Math.round((100 * (v - x.start)) / (x.end - x.start)) +
                  '%',
              );
            },
            job.signal,
          );
          if (!bytes || !(await exportFile('webm', bytes)) || signal.aborted) break;
        }
      } catch {
        status(t("Video rendering interrupted"));
      } finally {
        job = null;
        if (!signal.aborted) {
          canvas.classList.remove('recording');
          $('rvStop').hidden = true;
          frozen.forEach((el) => (el.disabled = false));
          draw();
          if (capture.signal.aborted) status(t("Cancelled"));
        }
      }
    }
    on('Clip', () => record(false));
    on('Batch', () => record(true));
  }
  let pending;
  async function openResult(h, id, example) {
    duelPane = 'sequence';
    if (h.key === m.key) {
      clearScope();
      const result = ds().find(d => d.id === id);
      if (!filteredDuels().includes(result)) resetDuelFilters();
      locate(result);
      go(1, duelPreview(result));
      return;
    }
    const request = { file: h.file, id, player: me(), key: h.key, example };
    CopeNav.setTransition(true);
    try {
      const result = await api.openRecent(h.file).catch(() => null);
      if (!result?.ok) {
        status(t("File unavailable"));
        return;
      }
      if (S.header?.resumeKey !== result.header?.resumeKey) return;
      pending = { ...request, ready: true, resumeKey: S.header.resumeKey };
      if (S.analysis?.player.steamid === request.player) changed();
      else if (!(await api.selectPlayer(request.player))?.ok) pending = null;
    } finally {
      CopeNav.setTransition(false);
    }
  }
  function bind(selectionPreview) {
    if ($('rvWatchDuel')) {
      const d = duel(), rows = visibleDuels(), i = rows.indexOf(d);
      on('PrevDuel', () => rows[i-1] && pickDuel(rows[i-1].id));
      on('NextDuel', () => rows[i+1] && pickDuel(rows[i+1].id));
      on('WatchDuel', () => watchInGame(d));
      on('Contact', () => {
        CopeNav.remember();
        if (followingPlayback()) setFollow(false);
        position(d.firstContactTick);
        render();
      });
      on('ReplayDuel', () => {
        position(windowStart(d));
        render(duelPreview(d, true));
      });
    }
    if ($('rvPlayList')) $('rvPlayList').disabled = !session.length;
    if ($('rvQueue')) $('rvQueue').disabled = !visibleDuels().length;
    on('Unfocus', () => {
      throwIndex = -1;
      focus = undefined;
      render();
    });
    change('Layer', (v) => {
      autoFloor = v === 'auto';
      if (!autoFloor) layer = v;
      render();
    });
    on(
      'Tick',
      (e) => {
        if (e.key === 'Escape') {
          $('rvTick').value = Math.round(tick);
          $('rvTick').blur();
        }
        if (e.key === 'Enter') $('rvTick').blur();
      },
      'keydown',
    );
    on(
      'Tick',
      () => {
        const v = $('rvTick').valueAsNumber;
        if (v === Math.round(tick)) return;
        if (!Number.isInteger(v) || !at(v)) {
          $('rvTick').value = Math.round(tick);
          status(t("Tick outside playable rounds"));
          return;
        }
        CopeNav.remember();
        position(v);
        render();
        if (page === 1 && duelPane === 'sequence') centerDuel?.();
      },
      'blur',
    );
    on('All', () => {
      duelSet = null;
      filterChanged();
    });
    on('Queue', () => {
      visibleDuels().forEach(add);
      render();
      status(t("Added selection to session"));
    });
    on('States', () => {
      situation = '';
      render();
    });
    on('Pairs', () => {
      pair = '';
      render();
    });
    on('Period', e => {
      const button = e.target.closest('[data-choice]');
      if (!button) return;
      const { value, dataset: { choice } } = button;
      if (choice === 'period') period = value;
      if (choice === 'map') mapFilter = value === mapFilter ? '' : value;
      if (choice === 'side') sideFilter = value === sideFilter ? '' : value;
      render();
    });
    on('Index', Pool.pick);
    on('PausePool', Pool.pause);
    on('Library', Pool.showLibrary);
    if (page === 9) bindSearch();
    if (page === 13) {
      GoalPanel.mount($('goalPanel'), history, me(), goalState, refreshPool, replayExample);
      goalState = null;
    }
    on('PDF', () => exportFile('pdf'));
    on('Share', () =>
      exportFile('json', JSON.stringify({ version: 1, key: m.key, player: me(), session, notes })),
    );
    on('Import', () => $('rvFile').click());
    change('File', async () => {
      try {
        const input = $('rvFile');
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (file.size > 2e6) throw Error();
        await importSession(JSON.parse(await file.text()));
      } catch {
        status(t("Invalid session or different demo / player."));
      }
    });
    on('CSV', () => {
      const rows = ds().map((d) => M.compact(d, side(at(d.firstContactTick) ?? round())));
      const quote = (x) =>
        '"' +
        String(x ?? '')
          .replace(/^(?=\s*[=+@-])/, "'")
          .replaceAll('"', '""') +
        '"';
      exportFile(
        'csv',
        '\uFEFF' +
          [Object.keys(rows[0] ?? {}), ...rows.map(Object.values)]
            .map((r) => r.map(quote).join(';'))
            .join('\r\n'),
      );
    });
    if ($('rvBoard')) bindBoard(selectionPreview);
  }
  function drawer() {
    if (!m) {
      drawerPending = true;
      drawerEl.innerHTML =
        '<button class="btn" id="rvClose">×</button>' +
        hint(t("Preparing session…"));
      on('Close', () => drawerEl.close());
      if (!drawerEl.open) drawerEl.showModal();
      load();
      return;
    }
    drawerPending = false;
    const top = drawerEl.open ? drawerEl.scrollTop : 0;
    drawerEl.innerHTML =
      '<div class="rvHead"><h2>' +
      titleOf(3) +
      ' · ' +
      esc(name(me())) +
      '</h2>' +
      btn('Close', t("Close")) +
      '</div>' +
      sessions();
    on('Close', () => drawerEl.close());
    change('SessionDuel', (v) => {
      if (v) {
        add(ds().find((d) => d.id === +v));
        drawer();
      }
    });
    $('rvPlayList').disabled = !session.length;
    on('PlayList', () => {
      CopeNav.remember();
      playEntry(0);
    });
    change('Mask', () => (mask = $('rvMask').checked));
    session.forEach((s, i) => {
      for (const field of ['Note', 'Question', 'Start', 'End', 'Rate']) {
        const prop = field.toLowerCase();
        if (field === 'Note' || field === 'Question') {
          on(
            field + i,
            (e) => {
              s[prop] = e.target.value;
              persist();
            },
            'input',
          );
          continue;
        }
        change(field + i, (v) => {
          const r = at(s.start),
            x = Math.round(+v);
          if (field === 'Rate') s.rate = +v;
          if (field === 'Start' && x >= r.start && x < s.end) s.start = x;
          if (field === 'End' && x <= r.end && x > s.start) s.end = x;
          $('rv' + field + i).value = s[prop];
          persist();
        });
      }
    });
    if (!drawerEl.open) drawerEl.showModal();
    drawerEl.scrollTop = top;
  }
  drawerEl.onclose = () => {
    drawerPending = false;
    drawerEl.replaceChildren();
  };
  root.addEventListener(
    'change',
    (e) => {
      if (['rvLayer', 'rvHeatRound', 'rvAllRounds'].includes(e.target.id)) CopeNav.remember();
    },
    true,
  );
  root.addEventListener(
    'click',
    (e) => {
      if (
        e.target.closest(
          '[data-pane],[data-scope],[data-trade],[data-sub],[data-effect],[data-lead],#rvStates,[data-preview],[data-go],[data-duel],[data-tick],[data-round],[data-throw],[data-focus],[data-state],[data-history],[data-filter],[data-entry],[data-query],[data-result],[data-pair],[data-release],[data-mark],#rvClear',
        )
      )
        CopeNav.remember();
    },
    true,
  );
  root.addEventListener('keydown', (e) => {
    if (e.target.matches('tr[data-preview]') && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      e.target.click();
    }
  });
  root.addEventListener('contextmenu', e => {
    const mark = e.target.closest('[data-mark]');
    if (!mark) return;
    e.preventDefault();
    noteChange(notes.filter((_, i) => i !== +mark.dataset.mark));
  });
  root.onclick = drawerEl.onclick = (e) => {
    const button = e.target.closest('button');
    const result = e.target.closest('tr[data-result]');
    if (result) {
      const [i, id] = result.dataset.result.split('.');
      return openResult(history[i], +id);
    }
    const preview = e.target.closest('tr[data-preview]');
    if (!button && preview) {
      return pickDuel(+preview.dataset.preview);
    }
    if (!button || button.disabled) return;
    const a = button.dataset;
    if (drawerEl.open && (a.go != null || a.entry || a.edit)) {
      CopeNav.remember();
      drawerEl.close();
    }
    if (a.detail) {
      duelDetail = a.detail;
      for (const tab of root.querySelectorAll('[data-detail]')) {
        const active = tab.dataset.detail === duelDetail;
        tab.setAttribute('aria-pressed', active);
        $(tab.getAttribute('aria-controls')).hidden = !active;
      }
      return;
    }
    if (button.hasAttribute("popovertarget") || a.csTick || a.shotSeek || button.closest('#rvGapSlot,#rvFallback')) return;
    if (a.pane) {
      duelPane = a.pane;
      render();
      if (duelPane === 'sequence') revealSelection();
      return;
    }
    if (a.sub) {
      sub = a.sub;
      render();
      root.querySelector('main').scrollTop = 0;
      return;
    }
    if (a.go != null) return go(+a.go);
    if (a.group) {
      root.querySelector('.rvThrowGroup.' + CSS.escape(a.group))?.scrollIntoView({ block: 'start' });
      return;
    }
    if (a.tool) {
      if (!lockedTool(tool)) previousTool = tool;
      tool = lockedTool(tool) && a.tool === tool ? previousTool : a.tool;
      selectedMark = -1;
      if (page === 12) render();
      else {
        for (const el of root.querySelectorAll('[data-tool]'))
          el.setAttribute('aria-pressed', String(el.dataset.tool === tool));
        $('rvColor').value = color;
        $('rvBoard').dispatchEvent(new Event('toolchange'));
      }
      return;
    }
    if (a.mark != null) {
      const n = notes[+a.mark];
      position(n.tick);
      layer = n.layer;
      selectedMark = +a.mark;
      render();
      return;
    }
    if (a.throw != null || a.effect) {
      const [n, index] = a.effect ? a.effect.split('.').map(Number) : [rn, +a.throw];
      selectThrow(m.rounds.find(x => x.n === n), index);
      render(a.throw != null ? previewUntil(chosenThrow().tick + 3 * m.tr) : {});
      if (a.effect)
        root.querySelector('[data-throw][aria-pressed=true]')?.scrollIntoView({ block: 'center' });
      return;
    }
    if (a.release) {
      tick = +a.release;
      showThrowFloor(chosenThrow());
      render();
      return;
    }
    if (a.duel && tableActive()) return pickDuel(+a.duel);
    if (a.duel) {
      duelPane = 'sequence';
      clearScope();
      const d = ds().find((d) => d.id === +a.duel);
      locate(d);
      return go(1, duelPreview(d));
    }
    if (a.trade != null) {
      const event = trades()[+a.trade];
      const r = m.rounds.find(x => x.n === event.round);
      position(Math.max(r.start, event.tick - 2 * m.tr));
      tradeEvent = event;
      focus = event.victim;
      const p = M.sample(m, focus, event.tick - 1);
      if (map?.lower && p) layer = RadarGeometry.floor(map, p.z);
      render();
      return;
    }
    if (a.lead) {
      position(+a.lead);
      const event = m.deaths.find((d) => d.tick === +button.previousElementSibling.dataset.tick);
      if (event) {
        focus = event.attacker;
        const p = M.sample(m, event.attacker, tick);
        if (map?.lower && p) layer = RadarGeometry.floor(map, p.z);
      }
      render();
      $('rvPlay').click();
      return;
    }
    if (a.tick) {
      position(+a.tick);
      if (page === 5) {
        const event = m.deaths.find((d) => d.tick === tick);
        focus = event?.attacker;
        const p = event && M.sample(m, event.victim, tick - 1);
        if (map?.lower && p) layer = RadarGeometry.floor(map, p.z);
      }
      if (page === 1 && button.closest('.rvSteps')) {
        // A manual step owns the map cursor, just like scrubbing the timebar.
        // Otherwise the next CS2 update immediately restores the live tick.
        if (followingPlayback() || ($('followCs2').checked && S.sync?.awaitingSeek)) setFollow(false);
        did = undefined;
        focus = undefined;
      }
      if (page === 4) page = 5;
      render();
      if (page === 1 && duelPane === 'sequence' && button.closest('.rvSteps')) centerDuel?.();
      return;
    }
    if (a.pov) return camera(a.pov);
    if (a.focus) {
      focus = a.focus;
      const p = M.sample(m, focus, tick);
      if (p && map?.lower) layer = RadarGeometry.floor(map, p.z);
      return render();
    }
    if (a.entry) return playEntry(+a.entry);
    if (a.edit) {
      playEntry(+a.edit, false);
      tick = duel().firstContactTick;
      return go(12);
    }
    if (a.effects) {
      heat = 'effects';
      pin = null;
      return go(4);
    }
    if (a.history) {
      const h = history[+a.history];
      filter = { key: h.key, side: page === 8 ? sideFilter : '' };
      return go(9);
    }
    if (a.add) {
      add(ds().find((d) => d.id === +a.add));
      if (!session.some((s) => s.id === +a.add)) return status(t("Duel unavailable"));
      button.textContent = page === 1 ? '✓' : t("Added");
      button.title = t("My session");
      delete button.dataset.add;
      button.dataset.go = '3';
      $('rvSessionCount').textContent = session.length;
      return status(t("Added to session"));
    }
    if (a.scope) {
      duelPane = 'sequence';
      allRounds = a.scope === 'all';
      if (!allRounds && +a.scope !== rn) position(m.rounds.find(r => r.n === +a.scope).start);
      return filterChanged();
    }
    if (a.filter) {
      root.querySelector('.rvQuick').open = false;
      duelSet = duelSet === a.filter ? null : a.filter;
      return filterChanged();
    }
    else if (a.pair) pair = a.pair;
    else if (a.round) {
      if (page === 4) heatRound = a.round;
      position(m.rounds.find((x) => x.n === +a.round).start);
    } else if (a.state) situation = situation === a.state ? '' : a.state;
    else if (a.query) {
      filter = DuelSearch.restore(local('filters.' + me(), [])[+a.query].filter);
      if (filter.key && !history.some(h => h.key === filter.key)) {
        filter = { ...filter, key: '' };
        render();
        return status(t("Saved demo unavailable. Searching all included demos."));
      }
    }
    else if (a.remove || a.up || a.down) {
      const i = +(a.remove || a.up || a.down),
        [s] = session.splice(i, 1);
      if (!a.remove) session.splice(Math.max(0, i + (a.up ? -1 : 1)), 0, s);
      active = -1;
      persist();
      if (drawerEl.open) drawer();
    } else return;
    render();
  };
  function roundStrip() {
    const hidden = mask && !!session[active];
    const player = me();
    const rows = m.rounds.map((r,i) => {
      const team = side(r), split = sideChanged(r.n);
      const kills = r.trades.filter(e => e.killer === player && !who(r,e.victim));
      const death = r.trades.find(e => e.victim === player);
      const damage = sum(m.hurts.filter(e => e.tick >= r.start && e.tick <= r.end &&
        e.attacker === player && e.attackerTeam !== e.victimTeam).map(e => e.hpDamage));
      const lines = [
        split && t("Side switch"),
        'R' + r.n + ' · ' + name(player) + ' · ' + sideName(team),
        !hidden && t("Winner ") + sideName(r.result),
        !hidden && team && (kills.length + t(" kills · ") + damage + t(" damage")),
        !hidden && kills.length && kills.map(k => name(k.victim)).join(', '),
        !hidden && death && t("Killed by ") + name(death.killer),
        !hidden && death?.trader && 'Trade · ' + name(death.trader) + ' · ' + ms(death.delay),
      ].filter(Boolean);
      const bars = kills.map(() => '<i></i>').join('');
      return `<button data-round="${r.n}" class="rvRound side${team || 0}${split ? ' swapped' : ''} c${hidden ? '' : r.result}"
        aria-pressed="${rn === r.n && (page !== 4 || !!heatRound)}" title="${esc(lines.join('\n'))}">
        ${!i || split ? '<span class="rvSideStart">' + (i ? '⇄ ' : '') + sideName(team) + '</span>' : ''}
        R${r.n}${hidden ? '' : winner(r)}
        ${hidden ? '' : '<span class="rvPersonal" aria-hidden="true">' + bars +
          (death ? '<em>×</em>' : '') + (!death && !kills.length ? '–' : '') + '</span>'}
      </button>`;
    });
    return `<div class="rvStrip"><span>${t("Rounds")}${hidden ? '' :
      '<small><i></i> ' + t("Kill") + ' <em>×</em> ' + t("Death") + '</small>'}</span>
      <div class="rvRounds">${rows.join('')}</div></div>`;
  }
  function render({ selectionPreview } = {}) {
    if (V.tab !== 'review' || !m || !S.analysis) return;
    const trend = progression(),
      match = !trend && page !== 14;
    if (match) lastMatch = page;
    const sameRound = root.dataset.currentRound === String(rn) && root.dataset.currentPlayer === me();
    const prev = root.dataset.page === String(page) && (page !== 1 || root.dataset.duelPane === duelPane),
      canvas = $('rvBoard');
    const scroll = prev ? root.querySelector('main')?.scrollTop : 0;
    const inspectScroll = prev && root.dataset.currentDuel === String(did) ? root.querySelector('.rvInspect')?.scrollTop : 0;
    root.dataset.currentDuel = String(did);
    const stepsLeft = root.querySelector('.rvSteps')?.scrollLeft;
    const nestedScroll = '.rvTable, .rvList, .rvHistory, .rvMoments, .rvSummary, .round-strip, #duelListCard .table-wrap';
    const scrolls = prev
      ? [...root.querySelectorAll(nestedScroll)].map((el) => [el.scrollLeft, el.scrollTop])
      : [];
    const selected = prev && root.contains(document.activeElement) ? document.activeElement : null;
    const attr = selected
      ?.getAttributeNames()
      .find((k) => /^data-(duel|throw|state|tick|preview|round|lead)$/.test(k));
    const open = expanded ?? (prev ? [...root.querySelectorAll('details')].map((d) => d.open) : []);
    expanded = null;
    const roundsLeft = root.querySelector('.rvRounds')?.scrollLeft;
    controller?.abort();
    controller = new AbortController();
    const nav = trend ? trendModes : match ? matchModes : [14];
    const title = (n) => (n === 1 ? t("Duels") : titleOf(n));
    const navBar =
      '<div class="rvModes rvNav">' + nav.map(n => mode(n, title(n))).join('') + '</div>';
    const heading =
      '<div class="rvHead"><div><small>' +
      (trend ? '' : esc(m.meta.map.toUpperCase()) + ' / ') +
      esc(name(me())) +
      '</small><h2>' +
      title(page) +
      '</h2></div>' +
      '<span role="status" id="rvStatus"></span></div>';
    const strip = match ? roundStrip() : '';
    const panel = page === 1 ? duelView() : pages[page][1]();
    const body =
      '<div class="rvPanel">' +
      navBar +
      '<main>' +
      heading +
      (trend && page !== 16 ? sourcePanel() : '') +
      panel +
      '</main></div>';
    root.innerHTML = match
      ? strip +
        '<div class="rvWorkspace">' +
        mapPane() +
        '<div id="rvGrip" role="separator" aria-label="' +
        t("Map width") +
        '"></div>' +
        body +
        '</div>'
      : body;
    if (canvas && match) $('rvBoard').replaceWith(canvas);
    root.dataset.page = page;
    root.dataset.duelPane = duelPane;
    if (page === 1) {
      mountDuels();
      const split = root.querySelector('.rvSequenceGrid');
      if (split) SequenceLayout.mount(split, controller.signal, revealSelection);
      const quick = root.querySelector('.rvQuick');
      document.addEventListener('pointerdown', e => {
        if (quick?.open && !quick.contains(e.target)) quick.open = false;
      }, {signal: controller.signal});
    }
    if (page === 16) mountLab();
    root.dataset.currentRound = rn;
    root.dataset.currentPlayer = me();
    root.querySelectorAll('details').forEach((el, i) => {
      if (open[i] != null) el.open = open[i];
    });
    if (scroll) root.querySelector('main').scrollTop = scroll;
    if (inspectScroll && root.querySelector('.rvInspect')) root.querySelector('.rvInspect').scrollTop = inspectScroll;
    const resetResults = root.dataset.stateFilter !== situation;
    root.dataset.stateFilter = situation;
    for (const button of root.querySelectorAll('[data-trade]')) {
      const tr = button.closest('tr');
      tr.classList.add('rvStateRow');
      tr.setAttribute('aria-selected', String(trades()[+button.dataset.trade] === tradeEvent));
      tr.onclick = e => { if (!e.target.closest('button')) button.click(); };
    }
    if (page === 5 && sub === 'states') {
      for (const button of root.querySelectorAll('[data-state]')) {
        const tr = button.closest('tr');
        tr.classList.add('rvStateRow');
        tr.onclick = (e) => {
          if (!e.target.closest('button')) button.click();
        };
      }
    }
    root.querySelectorAll(nestedScroll).forEach((el, i) => {
      if (resetResults && el.matches('.rvHistory')) return;
      if (scrolls[i] && (sameRound || !el.matches('.rvMoments,.rvThrows'))) el.scrollTo(...scrolls[i]);
    });
    if (attr)
      root.querySelectorAll('[' + attr + ']').forEach((el) => {
        if (
          el.getAttribute(attr) === selected.getAttribute(attr) &&
          el.parentElement.className === selected.parentElement?.className
        )
          el.focus({ preventScroll: true });
      });
    if (page === 5 && sub === 'states' && situation) {
      const pane = root.querySelector('.rvStatePicker .rvTable');
      const selected = pane.querySelector('[aria-pressed=true]');
      if (selected) {
        const ensureVisible = () => {
          const a = selected.getBoundingClientRect(),
            b = pane.getBoundingClientRect(),
            h = pane.querySelector('thead').getBoundingClientRect().height;
          if (a.top < b.top + h - 1 || a.bottom > b.bottom + 1)
            pane.scrollTop +=
              (a.top - (b.top + h + (b.height - h - a.height) / 2)) / (S.settings?.fontScale || 1);
        };
        const resized = new ResizeObserver(ensureVisible);
        resized.observe(pane);
        controller.signal.addEventListener('abort', () => resized.disconnect(), { once: true });
      }
    }
    if (page === 10 && !prev)
      root.querySelector('[data-throw][aria-pressed=true]')?.scrollIntoView({ block: 'center' });
    if (page === 1 && duelPane === 'sequence' && !prev) {
      revealSelection();
      if (!CopeNav.restoring) requestAnimationFrame(() => {
        if (tableActive() && !CopeNav.restoring) revealSelection();
      });
    }
    if (match) {
      const stripEl = root.querySelector('.rvRounds'),
        chosen = stripEl.querySelector('[aria-pressed=true]');
      stripEl.scrollLeft = roundsLeft || 0;
      const resizeStrip = new ResizeObserver(() => {
        if (
          chosen &&
          (chosen.offsetLeft < stripEl.scrollLeft ||
            chosen.offsetLeft + chosen.offsetWidth > stripEl.scrollLeft + stripEl.clientWidth)
        )
          stripEl.scrollLeft = chosen.offsetLeft - stripEl.clientWidth / 2;
      });
      resizeStrip.observe(stripEl);
      controller.signal.addEventListener('abort', () => resizeStrip.disconnect(), { once: true });
      const steps = root.querySelector('.rvSteps');
      if (steps && stepsLeft) steps.scrollLeft = stepsLeft;
      for (const el of [stripEl, steps]) {
        el?.addEventListener(
          'wheel',
          (e) => {
            if (!e.deltaX && el.scrollWidth > el.clientWidth) {
              el.scrollLeft += e.deltaY;
              e.preventDefault();
            }
          },
          { passive: false },
        );
      }
      const grip = $('rvGrip');
      grip.onpointerdown = (e) => grip.setPointerCapture(e.pointerId);
      grip.onpointermove = (e) => {
        if (!grip.hasPointerCapture(e.pointerId)) return;
        const rect = root.getBoundingClientRect();
        matchWidth = Math.max(32, Math.min(66, (100 * (e.clientX - rect.x)) / rect.width));
        root.style.setProperty('--map-width', matchWidth + '%');
      };
      grip.ondblclick = () => root.style.removeProperty('--map-width');
    }
    on('IncludeCurrent', () => $('indexNow').click());
    CopeNav.paint();
    bind(selectionPreview);
  }
  new MutationObserver(() => {
    render();
    if (drawerEl.open) drawer();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  async function clearIndex() {
    for (const k of Object.keys(localStorage)) if (k.startsWith('coach.history.') || k.startsWith('cope.openers.v20.')) localStorage.removeItem(k);
    await Pool.clear();
  }
  return { focusReady, focusSession, focusShot, followDuel, tableActive, trackDuels, selection, roundScope, sideChanged, filterChanged, revealSelection, duelScope, clearScope, sessionButton, pickDuel, tab, open, reset, changed, clearIndex, refreshPool, snapshot, restore, progression, drawer };
})();
