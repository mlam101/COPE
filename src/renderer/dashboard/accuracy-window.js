'use strict';

const AccuracyWindow = (() => {
  const t = Messages.local;
  let last,
    observer,
    compare = false,
    mode = 'density',
    includeOther = false;
  const { fmt } = AccuracyCurves;

  function render(analysis) {
    const root = $('speedBuckets'),
      scope = $('windowScope');
    const lang = document.documentElement.lang;
    const first = scope.value === 'first';
    const ready = !!window.Review?.focusReady();
    if (
      last?.analysis === analysis &&
      last.first === first &&
      last.lang === lang &&
      last.ready === ready &&
      last.compare === compare
    )
      return;
    const previousTick = last?.analysis === analysis ? last.tick : null;
    observer?.disconnect();
    last = { analysis, first, lang, ready, compare };
    $('windowTitle').textContent = t('Accuracy window');
    scope.replaceChildren(new Option(t('All duel shots'), 'all'), new Option(t('First shot per duel'), 'first'));
    scope.value = first ? 'first' : 'all';
    scope.onchange = () => render(analysis);
    $('hitRates').querySelector('summary').textContent = t('Hit rate by movement speed · All duel shots');
    $('hitRates').querySelector('.note').textContent = t('Speed as % of weapon maximum · Smoothed estimate');

    const rate = analysis.tickrate || 64;
    const {
      measured,
      under,
      ready: stable,
      timed,
      missing,
      instant,
    } = ReviewInsights.windowStats(analysis.duels, first);
    const n = measured.length;
    const expanded = n > stable.length && (compare || !stable.length);
    const visible = expanded ? measured : stable;
    const groups = {
      ready: stable,
      other: measured.filter((s) => s.group === 'other'),
      over: measured.filter((s) => s.group === 'over'),
    };
    const delayCount = (rows) => rows.filter((s) => s.ticks != null).length;
    const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    const pct = (a, b) => (b ? number.format((100 * a) / b) + ' %' : '—');
    const other = new Map();
    for (const shot of under) {
      if (shot.f.shotAccurate === true && shot.f.verdictSource !== 'local') continue;
      const state = shot.f.verdict ? F.verdict(shot.f) : t('Unknown verdict');
      other.set(state, (other.get(state) || 0) + 1);
    }
    const details = [...other].map(([label, count]) => label + ' · ' + count).join(' / ');
    const legend = (key, label, count, help = '') =>
      `<span title="${F.esc(help)}"><i class="aw-${key}"></i>${t(label)} <b>${count}</b></span>`;
    const below = pct(under.length, n);
    root.innerHTML = `<div class="aw-total"><strong>${below}</strong>
        <div><b>${t('At or below the speed limit')}</b><small>${under.length} / ${n}${t(' shots')}</small></div>
      </div>
      <svg viewBox="0 0 100 1" preserveAspectRatio="none" role="img" aria-label="${t('At or below the speed limit')} · ${below}">
        ${
          n
            ? `<rect width="100" height="1" class="aw-over"/>
          <rect width="${(100 * under.length) / n}" height="1" class="aw-other"/>
          <rect width="${(100 * stable.length) / n}" height="1" class="aw-ready"/>`
            : ''
        }
      </svg>
      <div class="aw-legend">
        ${legend('ready', 'Stabilized shots', stable.length, t('No movement, airborne or recovery penalty. A hit is not required.'))}
        ${legend('other', 'Other shots within limit', under.length - stable.length, details)}
        ${legend('over', 'Above speed limit', n - under.length)}
        ${missing ? `<span>${t('Not measured')} · ${missing}</span>` : ''}
      </div>
      ${
        visible.length
          ? `<section class="aw-distributions"><div class="aw-heading">
          ${stable.length && stable.length < n ? `<label class="aw-compare"><input type="checkbox" id="awCompare" ${expanded ? 'checked' : ''}>${t('Compare with other shots')}</label>` : `<h3>${t(stable.length ? 'Stabilized shots' : 'No confirmed stabilized shots.')}</h3>`}
          <div class="aw-switch"><button type="button" data-mode="density">${t('Density')}</button>
          <button type="button" data-mode="cumulative">${t('Cumulative')}</button>
          <button type="button" data-mode="both">${t('Both charts')}</button></div></div>
        <div class="aw-distribution" id="awDensity">
        <div class="aw-scope"><b>${t('Density')}</b>
          ${expanded ? `<span class="aw-key-ready">${t('At or below the speed limit')} · ${under.length}</span>
          <span class="aw-key-over">${t('Above speed limit')} · ${groups.over.length}</span>` : `<span>${t('Stabilized shots')} · ${stable.length}</span>`}</div>
        <div class="aw-grid">
          <section><h4>${t(expanded ? 'Player speed' : 'Speed of stabilized shots')}</h4><small>${t('As a percentage of maximum speed with the weapon')}</small>
            <div class="aw-plot" id="awSpeed"></div><div class="aw-read"></div></section>
          <section><h4>${t(expanded ? 'Time relative to crossing' : 'Time below the limit')}</h4>
            <small>${t('Measured delays')} · ${delayCount(visible)} / ${visible.length} · ${t('ms, expanded near zero')}</small>
            <div class="aw-plot" id="awDelay"></div><div class="aw-read"></div></section>
        </div>
        <p class="note">${t('Peaks show where shots cluster. The curve is smoothed. The delay count is exact to the tick.')}</p>
        </div>
        <div class="aw-distribution" id="awCumulative">
          <div class="aw-scope"><b>${t('Cumulative')}</b> ${t('Each group keeps its own total.')}
          ${expanded && groups.other.length && (stable.length || groups.over.length) ? `<label class="aw-compare"><input type="checkbox" id="awOther" ${includeOther?'checked':''}>${t('Other shots within limit')} · ${groups.other.length}</label>` : ''}</div>
          <div class="aw-grid">
            <section><h4>${t('Proximity to the accuracy limit')}</h4><small>${t('Shots between the chosen speed and the limit')}</small>
              <div class="aw-plot" id="awCSpeed"></div><div class="aw-read"></div></section>
            <section><h4>${t('Time from the crossing')}</h4><small>${t(expanded?'− Before · 0 Crossing · + After':'Time below the limit')} · ${t('ms, expanded near zero')}</small>
              <div class="aw-plot" id="awCDelay"></div><div class="aw-read"></div></section>
          </div>
        </div>
        ${
          expanded
            ? `<div class="aw-counts">${t('Measured delays')} · ${Object.entries(groups)
                .filter(([, rows]) => rows.length)
                .map(
                  ([key, rows]) =>
                    `<button type="button" class="aw-key aw-key-${key}" data-group="${key}">${AccuracyCurves.groupLabel(key)} <b>${delayCount(rows)} / ${rows.length}</b></button>`,
                )
                .join('')}</div>`
            : ''
        }
        <p class="note">${t('Click a curve to inspect a shot or drag to select several')}</p></section>
        ${
          timed.length
            ? `<button type="button" class="aw-instant" aria-pressed="false" ${instant.length ? '' : 'disabled'}>
          <strong>${instant.length}</strong><span>${t('90–100% of the limit on the first tick below it')}</span>
          ${instant.length ? '<b>›</b>' : ''}
        </button>`
            : ''
        }
        <div class="aw-example">
          <button type="button" class="btn small aw-reset" hidden></button>
          <div class="aw-nav">
            <button type="button" aria-label="${t('Previous shot')}">‹</button>
            <b></b>
            <button type="button" aria-label="${t('Next shot')}">›</button>
          </div>
          <div aria-live="polite" class="aw-detail"></div>
          ${ready ? '<button type="button" class="btn small aw-watch">▶ 2D</button>' : ''}
          <div class="aw-history"><h4>${t('Speed around the shot')} <span></span></h4>
            <div class="aw-plot" id="awTrace"></div><div class="aw-read"></div></div>
        </div>
        <p class="note">1 tick ≈ ${fmt(1000 / rate)} ms · ${t('Only crossings visible on the 2D speed trace are timed.')}</p>`
          : `<p class="note">${t('No confirmed stabilized shots.')}</p>`
      }`;

    let showShot = () => {};
    if (visible.length) {
      if ($('awCompare'))
        $('awCompare').onchange = (e) => {
          compare = e.target.checked;
          render(analysis);
          $('awCompare')?.focus({ preventScroll: true });
        };
      const quick = root.querySelector('.aw-instant');
      const [prev, next] = root.querySelectorAll('.aw-nav button');
      const modes = root.querySelectorAll('.aw-switch button');
      const watch = root.querySelector('.aw-watch');
      const reset = root.querySelector('.aw-reset');
      const active = visible.find((s) => s.tick === previousTick) || stable[0] || visible[0];
      let items = groups[active.group];
      let index = Math.max(0, items.indexOf(active));
      function select(row, subset = groups[row.group], label = '') {
        items = subset;
        reset.hidden = !label;
        reset.textContent = label + ' ×';
        reset.title = t('Clear filter');
        index = items.indexOf(row);
        showShot();
      }
      const groupButtons = root.querySelectorAll('.aw-counts button');
      const otherSwitch = $('awOther');
      if(otherSwitch)otherSwitch.onchange=()=>{
        includeOther=otherSwitch.checked;
        if(!includeOther && mode==='cumulative' && items[index].group==='other') select(stable[0] || groups.over[0]);
        else showShot();
      };
      for (const button of groupButtons) button.onclick = () => {
        const key=button.dataset.group;
        if(key==='other' && mode!=='density' && otherSwitch)includeOther=otherSwitch.checked=true;
        select(groups[key][0]);
      };
      const speedPlot = AccuracyCurves.distribution(visible, true, 1000 / rate, select, expanded);
      const delayPlot = AccuracyCurves.distribution(visible, false, 1000 / rate, select, expanded);
      // Reuse the SVG paths while navigating. Only the marker, readouts and
      // the selected duel's individual movement trace depend on the shot.
      let geometry;
      const highlights = [];
      const inspect = shot => highlights.forEach(show => show?.(shot));
      showShot = () => {
        const row = items[index],
          { f, d } = row;
        last.tick = row.tick;
        for (const button of groupButtons)
          button.setAttribute('aria-pressed', String(button.dataset.group === row.group));
        quick?.setAttribute('aria-pressed', String(items === instant));
        for (const button of modes)
          button.setAttribute('aria-pressed', String(mode === button.dataset.mode));
        $('awDensity').hidden = mode==='cumulative';
        $('awCumulative').hidden = mode==='density';
        prev.disabled = !index;
        next.disabled = index === items.length - 1;
        root.querySelector('.aw-nav b').textContent = index + 1 + ' / ' + items.length;
        root.querySelector('.aw-detail').innerHTML =
          `${expanded ? `<span class="aw-key aw-key-${row.group}">${AccuracyCurves.groupLabel(row.group)}</span> · ` : ''}<b>${t('Round ')}${d.round} · #${d.id} · ${F.esc(F.weapon(f.weapon))} · Tick ${row.tick}</b>
          <small>${fmt(f.speed, 2)} / ${fmt(f.limit, 2)} u/s · ${pct(f.speed, f.limit)} ${t('of the limit')}
          · ${row.ticks == null ? t('Delay unknown') : (row.ticks < 0 ? '' : '+') + fmt((row.ticks * 1000) / rate) + ' ms'}
          ${f.taggedSlowdown ? ' · ' + t('Slowed by a hit') : ''}</small>`;
        root.querySelector('.aw-history span').textContent = t('Limit') + ' ' + fmt(f.limit, 2) + ' u/s';
        if (!root.clientWidth) return;
        const drawOther = !otherSwitch || otherSwitch.checked;
        const key = [root.clientWidth, mode, drawOther].join('/');
        if (geometry === key) {
          highlights.forEach(show => show?.(row, true));
        } else {
          highlights.length = 0;
          geometry = key;
          if (mode !== 'cumulative') {
            highlights.push(speedPlot($('awSpeed'), row, false, true, inspect),
              delayPlot($('awDelay'), row, false, true, inspect));
          }
          if (mode !== 'density') {
            highlights.push(speedPlot($('awCSpeed'), row, true, drawOther, inspect),
              delayPlot($('awCDelay'), row, true, drawOther, inspect));
          }
        }
        AccuracyCurves.trace($('awTrace'), row, rate);
      };
      for (const button of modes)
        button.onclick = () => {
          mode = button.dataset.mode;
          if(mode==='cumulative' && otherSwitch && items[index].group==='other')includeOther=otherSwitch.checked=true;
          showShot();
        };
      prev.onclick = () => {
        if (index > 0) {
          index--;
          showShot();
        }
      };
      next.onclick = () => {
        if (index + 1 < items.length) {
          index++;
          showShot();
        }
      };
      reset.onclick = () => select(items[index]);
      if (quick)
        quick.onclick = () => {
          if (items === instant) select(items[index]);
          else select(instant[0], instant);
        };
      if (watch)
        watch.onclick = () => {
          const row = items[index];
          const r = S.header.rounds.find((r) => r.startTick <= row.tick && row.tick <= r.endTick);
          if (r)
            Review.focusShot(row, {
              start: Math.max(r.startTick, row.tick - Math.round(1.5 * rate)),
              end: Math.min(r.endTick, row.tick + Math.max(0, -row.ticks) + Math.round(0.5 * rate)),
            });
        };
    }
    // The same card moves between the dashboard and the resizable review pane.
    // Wait for a real width, and do not reset selection on a height change.
    let hits, width;
    function drawHits() {
      if (!$('hitRates').open || !root.clientWidth) return;
      hits ??= AccuracyCurves.hitRates(analysis.duels);
      hits($('awHits'));
    }
    $('hitRates').ontoggle = drawHits;
    function resize() {
      if (width === root.clientWidth) return;
      width = root.clientWidth;
      showShot();
      drawHits();
    }
    observer = new ResizeObserver(resize);
    observer.observe(root);
    resize();
  }
  return { render };
})();
