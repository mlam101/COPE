'use strict';
// Capture semantic jumps only. Scrubbing, playback and resizing never fill the stack.
window.CopeNav = (() => {
  const past = [],
    future = [];
  let transitioning = false,
    restoring = false,
    captured = false;
  function paint() {
    const area = ['home', 'batch'].includes(V.tab)
      ? 'library'
      : V.tab === 'lab' || (V.tab === 'review' && window.Review?.progression())
        ? 'progress'
        : 'match';
    document.body.dataset.area = area;
    $('navBack').disabled = !past.length || restoring;
    $('navForward').disabled = !future.length || restoring;
    $('navSession').hidden = !S.analysis;
    const autoplay = $('rvAutoPlay').parentElement;
    autoplay.querySelector('span').textContent = Messages.local("Autoplay");
    autoplay.title = Messages.local("Play selected duels until the last contact and throws until 3 seconds after the effect. Only affects the 2D map.");
    document.querySelector('[data-tab="review"]').disabled = !S.header;
    $('navProgress').textContent = S.analysis
      ? Experience.local("Progress")
      : Experience.local("Spread");
    for (const [button, key] of [
      [document.querySelector('[data-tab="home"]'), 'library'],
      [document.querySelector('[data-tab="review"]'), 'match'],
      [$('navProgress'), 'progress'],
    ]) {
      button.classList.toggle('on', key === area);
      button.setAttribute('aria-pressed', String(key === area));
    }
  }
  function snap() {
    const section = $('tab-' + V.tab);
    return {
      tab: V.tab,
      file: S.header?.library?.file,
      key: S.header?.resumeKey,
      player: S.analysis?.player.steamid,
      duel: S.selectedDuel,
      filters: { ...S.filters },
      sort: { ...S.sort },
      review: window.Review?.snapshot(),
      scroll: [
        section,
        ...section.querySelectorAll(
          'main,.rvTable,.table-wrap,.rvRounds,.rvSteps,.rvPanel,.rvList,.rvMoments,.rvHistory,.rvInspect,.rvDetailBody,.round-strip',
        ),
      ].map((el) => [el.scrollLeft, el.scrollTop]),
    };
  }
  function remember() {
    if (restoring || captured || transitioning) return;
    captured = true;
    setTimeout(() => (captured = false), 0);
    past.push(snap());
    if (past.length > 80) past.shift();
    future.length = 0;
    paint();
  }
  async function move(dir) {
    if (restoring || document.querySelector('dialog[open]')) return;
    const [from, to] = dir < 0 ? [past, future] : [future, past];
    if (!from.length) return;
    restoring = true;
    const target = from.pop(),
      previous = snap();
    paint();
    try {
      if (target.file && target.key !== S.header?.resumeKey) {
        const result = await api.openRecent(target.file);
        if (!result?.ok || target.key !== S.header?.resumeKey) throw Error('demo');
      }
      const key = S.header?.resumeKey;
      if (target.player && target.player !== S.analysis?.player.steamid) {
        const result = await api.selectPlayer(target.player);
        if (!result?.ok) throw Error('player');
        for (
          let i = 0;
          i < 600 && target.player !== S.analysis?.player.steamid && key === S.header?.resumeKey;
          i++
        )
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (key !== S.header?.resumeKey) return;
        if (target.player !== S.analysis?.player.steamid) throw Error('player');
      }
      if (target.player && S.analysis) {
        S.sort = target.sort;
        S.filters = target.filters;
        for (const [id, k] of Object.entries(duelFilters))
          $(id)[id === 'fOpening' ? 'checked' : 'value'] = S.filters[k];
        renderDuelTable();
        if (S.selectedDuel !== target.duel) selectDuel(target.duel);
        if (target.review && !window.Review.snapshot()) {
          showTab('review');
          for (let i = 0; i < 1200 && !window.Review.snapshot() && key === S.header?.resumeKey; i++) {
            if ($('rvRetry')) throw Error('loading');
            await new Promise((resolve) => setTimeout(resolve, 75));
          }
          if (!window.Review.snapshot() || key !== S.header?.resumeKey) throw Error('match');
        }
        window.Review.restore(target.review);
      }
      showTab(target.tab);
      const section = $('tab-' + target.tab);
      [
        section,
        ...section.querySelectorAll(
          'main,.rvTable,.table-wrap,.rvRounds,.rvSteps,.rvPanel,.rvList,.rvMoments,.rvHistory,.rvInspect,.rvDetailBody,.round-strip',
        ),
      ].forEach((el, i) => {
        if (target.scroll[i]) el.scrollTo(...target.scroll[i]);
      });
      to.push(previous);
    } catch {
      from.push(target);
      showStatus(Experience.local("Navigation unavailable"), { error: true });
    } finally {
      restoring = false;
      paint();
    }
  }
  $('navBack').onclick = () => move(-1);
  $('navForward').onclick = () => move(1);
  $('navProgress').onclick = () => (S.analysis ? window.Review.open('trends') : showTab('lab'));
  $('navSession').onclick = () => window.Review.drawer();
  api.on('review:history', move);
  document.addEventListener('keydown', (e) => {
    if (!isEditingText(e) && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey &&
        !document.querySelector('dialog[open]') && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      move(e.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  document.addEventListener(
    'click',
    (e) => {
      if (
        e.target.closest(
          '#playerChoices button,#duelTable [data-id],#prevDuel,#nextDuel,#roundStrip .cell,#allTable tbody tr',
        )
      )
        remember();
    },
    true,
  );
  function reset() {
    if (S.header && !restoring) remember();
    paint();
  }
  new MutationObserver(paint).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang'],
  });
  paint();
  return {
    remember,
    setTransition(value) {
      transitioning = value;
    },
    paint,
    reset,
    get restoring() {
      return restoring;
    },
  };
})();
