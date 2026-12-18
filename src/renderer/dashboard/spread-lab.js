'use strict';
/* global api, V, F, Spread, $, svgEl */
// The simulator is shared by the standalone and match-backed progress views.
const renderLab = (() => {
  const groups = { rifle: 'Rifles', sniper: 'Sniper rifles', pistol: 'Pistols', smg: 'SMGs',
    shotgun: 'Shotguns', mg: 'Machine guns', equipment: 'Zeus x27' };
  const overrides = new Map();
  const state = V.lab;
  const weapons = Object.entries(Spread.WEAPONS);
  const defaultAlt = w => w.mode === 'Scoped' || w.mode === 'Silencer';
  const remembered = new Map();

  const sourceNames = {
    game: 'Installed game', cache: 'Last known values', bundled: 'Built-in values',
    historical: 'Demo version', custom: 'Custom values',
  };
  const fields = { maxSpeed: 'max speed', base: 'Standing base', crouch: 'Crouched base', move: 'Run penalty', spread: 'Intrinsic spread' };
  const units = { maxSpeed: ' u/s', range: ' u', pellets: '' };
  let catalog = { current: window.SpreadData, source: 'bundled' };
  let request = 0;

  async function loadCatalog() {
    const id = ++request;
    const updated = await api.weaponCatalog().catch(() => null);
    if (!updated?.current || request !== id) return;
    catalog = updated;
    const { current, historical, changes, previous, demo, saved } = catalog;
    $('labHistorical').parentElement.hidden = !historical;
    $('labHistorical').checked = !!historical;
    $('labEstimate').hidden = !demo || demo.exact;
    $('labPatch').textContent = demo?.patch ?? '—';
    $('labSaveWarning').hidden = saved !== false;
    $('labChanges').hidden = !changes.length;
    $('labRevisions').textContent = previous ? previous + ' → ' + current.version : '';
    const labels = { ...fields, range: 'Weapon range', pellets: 'Pellets' };
    $('labDiff').replaceChildren();
    for (const change of changes) {
      const row = $('labDiff').insertRow();
      const unit = units[change.field] ?? ' mrad';
      for (const value of [current.weapons[change.key].name, change.mode, labels[change.field],
        change.from + unit, '→', change.to + unit]) row.insertCell().textContent = value;
    }
    render();
  }
  $('labHistorical').onchange = render;
  api.on('demo:loaded', loadCatalog);
  loadCatalog();

  function button(parent, name, key, action) {
    const b = document.createElement('button');
    b.className = 'btn small';
    b.dataset.key = key;
    b.textContent = name;
    b.onclick = action;
    $(parent).append(b);
  }
  function select(key) {
    state.weapon = key;
    state.alt = defaultAlt(Spread.WEAPONS[key]);
    render();
  }
  for (const [cls, title] of Object.entries(groups)) {
    button('labGroups', title, cls, () => {
      if (Spread.WEAPONS[state.weapon].cls !== cls) select(remembered.get(cls) || weapons.find(([, w]) => w.cls === cls)[0]);
    });
  }
  for (const [key, w] of weapons) button('labWeapon', w.name, key, () => {
    if (state.weapon !== key) select(key);
  });

  $('labAlt').onchange = e => { state.alt = e.target.checked; render(); };
  $('labCrouch').onchange = e => {
    state.crouch = e.target.checked;
    if (state.crouch) state.walk = false;
    render();
  };
  $('labWalk').onchange = e => {
    state.walk = e.target.checked;
    if (state.walk) {
      state.crouch = false;
      state.pct = Math.min(state.pct, Spread.WALK);
    }
    render();
  };
  $('labSpeed').oninput = e => {
    state.pct = +e.target.value;
    if (state.pct > Spread.WALK) state.walk = false;
    render();
  };
  const presets = document.querySelectorAll('.lab-presets button');
  for (const b of presets) b.onclick = () => {
    state.pct = +b.dataset.pct;
    state.walk = state.pct === Spread.WALK;
    state.crouch = state.pct === Spread.THRESHOLD;
    render();
  };

  function target(svg, scale) {
    // silhouette in units, crosshair at (0,0) on the head, y up
    const g = svgEl('g', { class: 'target' }, svg);
    for (const [x0, y0, x1, y1] of Spread.RECTS) svgEl('rect', { x: x0 * scale, y: -y1 * scale, width: (x1 - x0) * scale, height: (y1 - y0) * scale, rx: 1.5 * scale }, g);
    svgEl('circle', { cx: 0, cy: 0, r: Spread.HEAD_R * scale }, g);
  }
  function rangeCard(container, range, w, error) {
    const sim = Spread.simulate(w, error, range.units);
    const radius = sim.radius;
    const half = Math.max(radius * 1.08, 80); // units visible either side of the crosshair
    const W = 240, s = W / 2 / half;
    container.innerHTML = `<div class="rc-head"><b>${range.name} range</b><span class="dim">${range.units} units</span></div>`;
    const svg = svgEl('svg', { width: W, height: W, viewBox: `${-W / 2} ${-W / 2} ${W} ${W}`, class: 'chart rc-svg', role: 'img', 'aria-label': `${range.name} range spread` }, container);
    target(svg, s);
    svgEl('circle', { cx: 0, cy: 0, r: radius * s, fill: 'none', stroke: 'var(--critical)', 'stroke-width': 1.5 }, svg);
    for (const [x, y, h] of sim.pts) svgEl('circle', { cx: x * s, cy: -y * s, r: 2.2, class: h ? (h === 'head' ? 'b-head' : 'b-body') : 'b-miss' }, svg);
    svgEl('path', { d: 'M-6,0H6M0,-6V6', stroke: 'var(--accent)', 'stroke-width': 1.5 }, svg);
    const lbl = svgEl('text', { x: -W / 2 + 8, y: -W / 2 + 16, class: 'axis-label' }, svg);
    lbl.textContent = `circle radius ${radius.toFixed(radius < 10 ? 1 : 0)} u`;
    const stats = document.createElement('div');
    stats.className = 'rc-stats';
    const label = w.pellets > 1 ? 'Pellet hit' : w.key === 'taser' ? 'Contact' : 'First bullet hits';
    const headLabel = w.key === 'taser' ? 'Head contact' : w.pellets > 1 ? 'Pellet to head' : 'Headshot';
    const odds = sim.head > 0 ? '1 in ' + +(1 / sim.head).toFixed(1) : '—';
    stats.innerHTML = `<div><span>${label}</span><b>${F.pct(sim.hit, sim.hit < 0.1 ? 1 : 0)}</b></div><div><span>${headLabel}</span><b>${F.pct(sim.head, sim.head < 0.1 ? 1 : 0)}</b><span class="dim">${odds}</span></div>`;
    container.appendChild(stats);
  }
  function labCurve(container, w) {
    container.innerHTML = '';
    const W = container.clientWidth || 520, H = container.clientHeight || 210, m = { l: 44, r: 12, t: 24, b: 28 };
    const svg = svgEl('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': 'Movement inaccuracy by speed' }, container);
    const maxI = Math.max(1, Spread.inaccuracy(w, 100, state.crouch) * 1.05);
    const x = (p) => m.l + (p / 100) * (W - m.l - m.r), y = (v) => H - m.b - (v / maxI) * (H - m.t - m.b);
    svgEl('rect', { x: x(0), y: m.t, width: x(Spread.THRESHOLD) - x(0), height: H - m.t - m.b, fill: 'var(--zone)' }, svg);
    for (let i = 0; i <= 4; i++) {
      const v = (maxI / 4) * i;
      svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--grid)' }, svg);
      svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = v.toFixed(maxI < 10 ? 2 : 0);
    }
    for (const p of [0, Spread.THRESHOLD, Spread.WALK, ...(W > 960 ? [Spread.FULL] : []), 100]) svgEl('text', { x: x(p), y: H - 8, 'text-anchor': p === 0 ? 'start' : p === 100 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = p + '%';
    svgEl('text', { x: m.l + 4, y: m.t + 12, class: 'axis-label zone-label' }, svg).textContent = 'no penalty';
    function curve(walking, end, stroke) {
      // Sample in penalty space so the steep onset stays smooth near 34%.
      let d = 'M' + x(0) + ',' + y(Spread.inaccuracy(w, 0, state.crouch));
      const steps = walking ? 1 : 120;
      for (let i = 0; i <= steps; i++) {
        const p = Spread.THRESHOLD + (end - Spread.THRESHOLD) * (i / steps) ** (walking ? 1 : 4);
        d += 'L' + x(p).toFixed(2) + ',' + y(Spread.inaccuracy(w, p, state.crouch, walking)).toFixed(2);
      }
      if (!walking) d += 'H' + x(100);
      svgEl('path', { d, fill: 'none', stroke, 'stroke-width': 2 }, svg);
    }
    curve(false, Spread.FULL, 'var(--ink)');
    if (!state.crouch) curve(true, Spread.WALK, 'var(--zone-edge)');
    const cur = Spread.inaccuracy(w, state.pct, state.crouch, state.walk);
    svgEl('line', { x1: x(state.pct), x2: x(state.pct), y1: m.t, y2: H - m.b, stroke: 'var(--accent)', 'stroke-dasharray': '3 3' }, svg);
    svgEl('circle', { cx: x(state.pct), cy: y(cur), r: 5, fill: 'var(--accent)', stroke: 'var(--surface)', 'stroke-width': 2 }, svg);
    svgEl('text', { x: m.l - 6, y: 10, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = 'mrad';
  }
  function parameters(w, id) {
    const params = $('labParams');
    const display = Object.entries(fields).map(([key, title]) =>
      `<label>${title} <input type="number" data-p="${key}" value="${w[key]}" step="any" min="${key === 'maxSpeed' ? 1 : 0}" max="1000"></label>`).join('');
    if (params.dataset.id === id && params.dataset.display === display) return;
    params.dataset.id = id;
    params.dataset.display = display;
    params.innerHTML = `<div class="params">${display}</div>
      <div class="lab-values"><span>Speed in u/s · cone values in mrad</span>
        <button class="btn small" ${overrides.has(id) ? '' : 'disabled'}>Restore game values</button></div>`;
    params.querySelector('button').onclick = () => { overrides.delete(id); render(); };
    for (const input of params.querySelectorAll('input')) input.onchange = () => {
      const key = input.dataset.p;
      if (!input.value || !input.validity.valid || input.valueAsNumber === w[key]) {
        input.value = w[key];
        return;
      }
      overrides.set(id, { ...overrides.get(id), [key]: input.valueAsNumber });
      render();
    };
  }

  function render() {
    if (!Object.hasOwn(Spread.WEAPONS, state.weapon)) state.weapon = 'ak47';
    const selected = $('labHistorical').checked && catalog.historical || catalog.current;
    const base = selected.weapons[state.weapon];
    state.alt = !!base.alt && (state.alt ?? defaultAlt(base));
    state.pct = Math.max(0, Math.min(100, Number(state.pct) || 0));
    state.walk = !!state.walk && !state.crouch && state.pct <= Spread.WALK;
    const id = [selected.version, state.weapon, state.alt].join(':');
    const w = { ...Spread.profile(state.weapon, state.alt, selected.weapons), ...overrides.get(id) };
    remembered.set(w.cls, state.weapon);
    for (const b of $('labGroups').children) b.setAttribute('aria-pressed', b.dataset.key === w.cls);
    for (const b of $('labWeapon').children) {
      b.hidden = Spread.WEAPONS[b.dataset.key].cls !== w.cls;
      b.setAttribute('aria-pressed', b.dataset.key === state.weapon);
    }
    $('labAlt').parentElement.hidden = !w.mode;
    $('labAltName').textContent = w.mode || '';
    $('labAlt').checked = state.alt;
    $('labCrouch').checked = !!state.crouch;
    $('labWalk').checked = state.walk;
    $('labWalkKey').hidden = !!state.crouch;
    $('labLimit').hidden = !state.crouch || state.pct <= Spread.THRESHOLD;
    const pct = state.pct;
    $('labSpeed').value = pct;
    $('labPct').textContent = pct + '%';
    $('labPct').className = 'lab-big ' + (pct <= Spread.THRESHOLD ? 'acc' : 'mov');
    $('labSpeedText').textContent = `${+(w.maxSpeed * pct / 100).toFixed(2)} u/s of ${w.maxSpeed}`;
    for (const b of presets) {
      const active = +b.dataset.pct === pct && (pct === Spread.WALK) === state.walk &&
        (pct === Spread.THRESHOLD) === !!state.crouch;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', active);
    }
    const error = Spread.inaccuracy(w, pct, state.crouch, state.walk);
    $('labValue').textContent = error.toFixed(2) + ' mrad';
    $('labName').textContent = w.name;
    const source = overrides.has(id) ? 'custom' : selected === catalog.historical ? 'historical' : catalog.source;
    if ($('labSource').dataset.source !== source) {
      $('labSource').dataset.source = source;
      $('labOrigin').textContent = sourceNames[source];
    }
    $('labVersion').textContent = 'CS2 ' + selected.version;
    $('labModel').textContent = w.pellets > 1
      ? 'Estimate per pellet. The fixed pattern of a full shell is not simulated.'
      : w.key === 'taser' ? 'Estimated contact within Zeus range. Aim at the head of a stationary target.'
      : 'Estimated first shot at a stationary target, aiming at the head. The circle includes intrinsic spread.';
    const ranges = w.key === 'taser' ? Spread.RANGES.map((r, i) => ({...r, units: w.range * (i + 1) / 3})) : Spread.RANGES;
    const wrap = $('labRanges');
    wrap.replaceChildren();
    for (const r of ranges) {
      const c = document.createElement('div');
      c.className = 'range-card';
      wrap.appendChild(c);
      rangeCard(c, r, w, error);
    }
    if ($('labCurve').offsetWidth) labCurve($('labCurve'), w);
    parameters(w, id);
  }
  window.addEventListener('resize', () => { if ($('labCurve').offsetWidth) render(); });
  return render;
})();
renderLab();
