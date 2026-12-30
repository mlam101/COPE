'use strict';
/* global api, S, V, F, Spread, $, svgEl, spreadChart */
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
    if (state.walk) state.crouch = false;
    render();
  };
  $('labSpeed').oninput = e => {
    state.pct = +e.target.value;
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
  const mrad = n => n.toFixed(2) + ' mrad';
  const speed = (w, pct) => +(w.maxSpeed * pct / 100).toFixed(2) + ' u/s';
  let mode = 'steady', frame = 0, dataset;
  const phase = $('labPhase'), start = $('labStart'), release = $('labRelease');
  const player = $('labPlayer'), pose = $('labPose'), moving = $('labMoving'), shot = $('labShot');
  const modes = Array.from($('labModes').children);

  function pause() {
    cancelAnimationFrame(frame);
    frame = 0;
    $('labPlay').textContent = 'Play transition';
  }
  $('labPlay').onclick = () => {
    if (frame) return pause();
    if (+phase.value === 100) phase.value = 0;
    const origin = performance.now() - 40 * +phase.value;
    $('labPlay').textContent = 'Pause';
    function advance(now) {
      if (!$('labTransition').offsetWidth) return pause();
      const p = Math.min(100, Math.floor((now-origin)/40));
      if (p !== +phase.value) {
        phase.value = p;
        render();
      }
      if (p >= 100) pause();
      else frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  };
  phase.oninput = () => { pause(); render(); };
  start.onchange = release.onchange = () => {
    pause();
    start.value = Math.max(Spread.THRESHOLD, Math.min(Spread.WALK, Math.round(+start.value)));
    render();
  };
  for (const b of modes) b.onclick = () => {
    if (mode === b.dataset.mode) return;
    pause();
    if (b.dataset.mode === 'transition' && mode === 'steady') {
      start.value = state.walk && state.pct > Spread.THRESHOLD ? state.pct : Spread.WALK;
      phase.value = 0;
    }
    mode = b.dataset.mode;
    render();
  };
  const stable = $('labStable'), zoom = $('labZoom');
  for (const el of [player,pose,moving,stable,zoom]) el.onchange = render;
  $('labRetry').onclick = () => { dataset = null; render(); };
  api.on('demo:loaded', () => { dataset = null; pause(); });

  function fetchShots(key) {
    const current = dataset = { key, names:new Map(), status:'Reading demo…' };
    player.replaceChildren(new Option('All players',''));
    pose.value = '';
    moving.checked = stable.checked = zoom.checked = false;
    if (!key) {
      current.status = 'Open a demo to compare shots.';
      return;
    }
    for (const p of S.header.players) {
      current.names.set(p.steamid, p.name);
      player.add(new Option(p.name, p.steamid));
    }
    api.spreadShots(key).catch(() => null).then(shots => {
      if (dataset !== current || key !== S.header?.resumeKey) return;
      current.shots = shots;
      current.status = shots ? 'No comparable ground shots for this selection.' : 'Shot data unavailable.';
      if (mode === 'demo') render();
    });
  }

  function demoChart(w) {
    const key = S.header?.resumeKey;
    if (!dataset || dataset.key !== key) fetchShots(key);
    const bounds = zoom.checked ? [33.75,35.25] : null;
    const rows = Spread.comparison(w,dataset.shots || [],player.value,pose.value,moving.checked)
      .filter(r => (!stable.checked || r.stable) && (!bounds || (r.pct >= bounds[0] && r.pct <= bounds[1])));
    $('labMap').textContent = S.header?.meta?.map || '';
    $('labStatus').textContent = rows.length ? '' : dataset.status;
    $('labRetry').hidden = dataset.shots !== null;
    $('labDetail').hidden = $('labSummary').hidden = !rows.length;
    $('labLimit').hidden = true;
    $('labExplain').textContent = 'Ground shots during live rounds. Only the movement penalty is compared. Total inaccuracy also includes weapon recovery.';
    $('labModel').textContent = 'Direct values come from CS2. Otherwise the engine subtracts the estimated weapon penalty from recorded inaccuracy. Near 34%, small speed differences matter.';
    const direct = rows.filter(r => r.direct).length;
    $('labDirect').textContent = direct;
    $('labDerived').textContent = rows.length - direct;
    const errors = rows.map(r => Math.abs(r.delta)).sort((a,b) => a-b);
    const half = Math.floor(errors.length/2);
    $('labMedian').textContent = errors.length ? mrad((errors[half]+errors[Math.floor((errors.length-1)/2)])/2) : '—';
    const old = shot.value;
    shot.replaceChildren(...rows.map(r => new Option((dataset.names.get(r.steamid) || r.steamid)+' · Tick '+r.tick, r.steamid+':'+r.tick)));
    shot.value = old;
    function pick(i) {
      shot.selectedIndex = i;
      const r = rows[i];
      if (r) {
        $('labObservedPose').textContent = {stand:'Without Shift',walk:'Walking (Shift)',duck:'crouched'}[r.pose];
        $('labObservedSpeed').textContent = +r.speed.toFixed(4)+' u/s · '+ +r.pct.toFixed(4)+'%';
        $('labMethod').textContent = r.direct ? 'Direct' : 'Reconstructed';
        $('labStance').textContent = r.stable ? 'Stable posture confirmed across two ticks.' : 'Stable posture unconfirmed. A transition is possible.';
        $('labTotal').textContent = mrad(r.total);
        $('labObserved').textContent = mrad(r.move);
        $('labPredicted').textContent = mrad(r.expected);
        $('labDelta').textContent = (r.delta>0 ? '+' : '')+mrad(r.delta);
        $('labLimit').hidden = r.pct <= Spread.steady(100,r.ducking,r.walking).cap;
        $('labLimit').textContent = r.stable && r.ducking
          ? 'The recorded speed exceeds the crouch limit despite a stable posture. Speed alone cannot establish the exact penalty.'
          : 'Above steady speed. The model uses the recorded posture and speed without limiting them.';
      }
      spreadChart($('labCurve'), w, { mode, rows, selected:i, pick, bounds });
    }
    shot.onchange = () => pick(shot.selectedIndex);
    const example = rows.findIndex(r => r.ducking && r.pct > Spread.THRESHOLD);
    pick(shot.selectedIndex >= 0 ? shot.selectedIndex : Math.max(0,example));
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
    state.walk = !!state.walk && !state.crouch;
    const { cap, pct } = Spread.steady(state.pct, state.crouch, state.walk);
    state.pct = pct;
    $('labSpeed').max = cap;
    $('labCap').textContent = cap + '%';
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
    for (const b of modes) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    const demo = mode === 'demo', changing = mode === 'transition';
    $('labSteady').hidden = changing || demo;
    $('labDemo').hidden = !demo;
    $('labTransition').hidden = !changing;
    $('labRanges').hidden = $('labBreakdown').hidden = demo;
    $('labDetail').hidden = $('labLimit').hidden = true;
    $('labCurve').classList.toggle('lab-records',demo);
    $('labGraphTitle').textContent = demo ? 'Movement penalty by speed' : changing ? 'Transition progress' : 'Movement inaccuracy by speed';
    $('labRunKey').textContent = changing ? 'Inaccuracy (mrad)' : 'Without Shift';
    $('labWalkKey').textContent = changing ? 'Speed (%)' : 'Walking (Shift)';
    $('labDuckKey').hidden = demo || changing;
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
    $('labName').textContent = w.name;
    const source = overrides.has(id) ? 'custom' : selected === catalog.historical ? 'historical' : catalog.source;
    if ($('labSource').dataset.source !== source) {
      $('labSource').dataset.source = source;
      $('labOrigin').textContent = sourceNames[source];
    }
    $('labVersion').textContent = 'CS2 ' + selected.version;
    parameters(w, id);
    if (demo) return demoChart(w);
    const step = changing ? Spread.transition(w,+start.value,+phase.value,release.checked) : null;
    const error = step?.error ?? Spread.inaccuracy(w, pct, state.crouch, state.walk);
    const floor = step?.base ?? (state.crouch ? w.crouch : w.base);
    $('labValue').textContent = mrad(error);
    $('labBase').textContent = mrad(floor);
    $('labMove').textContent = mrad(error-floor);
    $('labIntrinsic').textContent = mrad(w.spread);
    if (changing) {
      $('labCurrent').textContent = step.pct.toFixed(1)+'% · '+speed(w,step.pct);
      $('labExplain').textContent = release.checked
        ? 'Releasing Shift switches immediately to the running curve. The penalty falls as speed approaches 34%.'
        : 'This illustration keeps the Shift curve until speed drops to 34%.';
    } else {
      $('labExplain').textContent = 'Crouch-walking stops at 34% of maximum speed. Shift-walking reaches 52%. Both have zero movement penalty up to 34% in this model.';
    }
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
    spreadChart($('labCurve'), w, { mode, pct:step?.pct ?? pct, error,
      phase:+phase.value, start:+start.value, release:release.checked });
  }
  window.addEventListener('resize', () => { if ($('labCurve').offsetWidth) render(); });
  return render;
})();
renderLab();
