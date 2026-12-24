'use strict';
/* global window, document */
// Small SVG chart builders shared by dashboard and overlay. No dependencies.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };
  const C = { hit: 'var(--hit)', miss: 'var(--miss)', line: 'var(--ink)', grid: 'var(--grid)', zone: 'var(--zone)', muted: 'var(--ink-2)' };

  function niceMax(v) { const p = Math.pow(10, Math.floor(Math.log10(v || 1))); for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }

  /**
   * Shot mark, DuelLens encoding: shape = movement state (● accurate, ✕ moving),
   * colour = outcome (blue = hit, light grey = miss), outer ring = headshot.
   */
  function shotMark(g, x, y, s, r = 5) {
    const col = s.hit ? C.hit : C.miss;
    el('circle', { cx: x, cy: y, r: r + 2.5, fill: 'var(--surface)' }, g); // surface halo
    if (window.F.shotOK(s) == null) el('text', { x, y: y + r, 'text-anchor': 'middle', fill: col }, g).textContent = '?';
    else if (window.F.shotOK(s)) el('circle', { cx: x, cy: y, r, fill: col }, g);
    else {
      const k = r * 0.95;
      el('path', { d: `M${x - k},${y - k}L${x + k},${y + k}M${x + k},${y - k}L${x - k},${y + k}`, stroke: col, 'stroke-width': 2.6, 'stroke-linecap': 'round' }, g);
    }
    if (s.headshot) el('circle', { cx: x, cy: y, r: r + 4, fill: 'none', stroke: C.hit, 'stroke-width': 1.5 }, g);
    if (s.taggedSlowdown) el('circle', { cx: x, cy: y, r: r + 4, fill: 'none', stroke: 'var(--warning)', 'stroke-width': 1.5, 'stroke-dasharray': '2 2' }, g);
  }

  /**
   * DuelLens "firing sequence": one mark per shot with its tick. With opts.x (the speed chart's
   * x scale) each mark sits under its own moment on the chart; otherwise shots are spaced evenly.
   */
  function firingSequence(container, shots, opts = {}) {
    container.innerHTML = '';
    const W = opts.width || container.clientWidth || 500, H = 46;
    const svg = el('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': 'Firing sequence' }, container);
    if (!shots.length) { el('text', { x: 0, y: 24, class: 'axis-label' }, svg).textContent = 'No shots'; return svg; }
    const pad = 14, step = shots.length > 1 ? (W - pad * 2) / (shots.length - 1) : 0;
    const xs = shots.map((s, i) => (opts.x ? opts.x(s.tick) : shots.length > 1 ? pad + i * step : W / 2));
    el('line', { x1: opts.x ? Math.min(...xs) - 8 : pad, x2: opts.x ? Math.max(...xs) + 8 : W - pad, y1: 16, y2: 16, stroke: C.grid, 'stroke-width': 2 }, svg);
    let lastLabel = -Infinity;
    shots.forEach((s, i) => {
      const x = xs[i];
      const g = el('g', { class: 'seq-shot' }, svg);
      shotMark(g, x, 16, s, 6);
      // tick labels only where they fit
      if (x - lastLabel >= 44) { el('text', { x, y: 40, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = s.tick; lastLabel = x; }
      if (opts.tooltip) {
        const prev = i ? xs[i - 1] : x - 16, next = i < xs.length - 1 ? xs[i + 1] : x + 16;
        const l = Math.max(x - 10, (prev + x) / 2), r = Math.min(x + 10, (x + next) / 2);
        const hit = el('rect', { x: l, y: 0, width: Math.max(4, r - l), height: H, fill: 'transparent' }, svg);
        if (opts.onSeek) {
          hit.style.cursor = 'pointer';
          hit.addEventListener('click', () => opts.onSeek(s.tick));
        }
        hit.addEventListener('mousemove', (e) => opts.tooltip.show(e, shotTip(s)));
        hit.addEventListener('mouseleave', () => opts.tooltip.hide());
      }
    });
    return svg;
  }

  function shotTip(s) {
    const F = window.F;
    return `<div class="tt-title">Tick ${s.tick} · ${s.hit ? (s.headshot ? 'Headshot' : 'Hit') : 'Miss'}</div>
      <div class="tt-row"><span>State</span><b>${F.esc(F.verdict(s))}</b></div>
      ${F.shotNotes(s) ? `<div class="tt-row">${F.esc(F.shotNotes(s))}</div>` : ''}
      <div class="tt-row"><span>Speed</span><b>${s.speed == null ? 'Unknown' : Math.round(s.speed) + ' u/s'}</b></div>
      ${F.stopped(s) != null ? `<div class="tt-row"><span>Within speed limit</span><b>+${F.ms(F.stopped(s))}</b></div>` : ''}
      ${s.hit ? `<div class="tt-row"><span>Damage</span><b>${s.damage} · ${F.esc(s.hitgroups.join(', '))}</b></div>` : ''}
      ${s.taggedSlowdown ? '<div class="tt-row"><span>Note</span><b>within the movement limit after a hit</b></div>' : ''}
      ${s.lucky ? '<div class="tt-row"><span>Note</span><b>running shot that hit (lucky)</b></div>' : ''}`;
  }

  /**
   * Speed-over-time with accurate-speed band and shots.
   * opts: { width, height, trace:[{tick,speed,limit}], shots, tickrate, startTick, events:[{tick,label}], playhead, onHover }
   */
  function speedChart(container, opts) {
    container.innerHTML = '';
    const W = opts.width || container.clientWidth || 600, H = opts.height || 220;
    const m = { l: 40, r: 12, t: 24, b: 26 };
    const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Movement speed over the duel, with shots' }, container);
    const tr = opts.tickrate || 64, trace = opts.trace || [];
    if (!trace.length) { el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = 'No movement data'; return svg; }
    const t0 = opts.startTick ?? trace[0].tick, t1 = trace[trace.length - 1].tick;
    const ymax = niceMax(Math.max(260 * 0.5, ...trace.map((p) => p.speed)) * 1.05);
    const x = (t) => m.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - m.l - m.r);
    const y = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);
    // grid + y axis
    for (let i = 0; i <= 4; i++) {
      const v = (ymax / 4) * i;
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: C.grid, 'stroke-width': 1 }, svg);
      el('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = Math.round(v);
    }
    // x axis in seconds relative to first contact
    const zero = opts.zeroTick ?? t0;
    const span = (t1 - t0) / tr, step = span > 6 ? 1 : 0.5;
    for (let s = Math.ceil((t0 - zero) / tr / step) * step; s <= (t1 - zero) / tr; s += step) {
      const xx = x(zero + s * tr);
      el('text', { x: xx, y: H - 8, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = (s > 0 ? '+' : '') + s.toFixed(step < 1 ? 1 : 0) + 's';
    }
    el('text', { x: m.l - 6, y: 10, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = 'u/s';
    // accurate-speed zone (below limit)
    let zone = `M${x(trace[0].tick)},${y(0)}`;
    for (const p of trace) zone += `L${x(p.tick)},${y(p.limit)}`;
    zone += `L${x(trace[trace.length - 1].tick)},${y(0)}Z`;
    el('path', { d: zone, fill: C.zone }, svg);
    let lim = '';
    trace.forEach((p, i) => { lim += (i ? 'L' : 'M') + x(p.tick) + ',' + y(p.limit); });
    el('path', { d: lim, fill: 'none', stroke: 'var(--zone-edge)', 'stroke-width': 1, 'stroke-dasharray': '4 3' }, svg);
    const last = trace[trace.length - 1];
    el('text', { x: W - m.r - 2, y: y(last.limit) - 5, 'text-anchor': 'end', class: 'axis-label zone-label' }, svg).textContent = 'accurate ≤ ' + Math.round(last.limit);
    // event lines (kill / death)
    for (const ev of opts.events || []) {
      el('line', { x1: x(ev.tick), x2: x(ev.tick), y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)', 'stroke-width': 1, 'stroke-dasharray': '2 3' }, svg);
      const nearEnd = x(ev.tick) > W - 74;
      el('text', { x: x(ev.tick) + (nearEnd ? -4 : 4), y: m.t + 10, 'text-anchor': nearEnd ? 'end' : 'start', class: 'axis-label' }, svg).textContent = ev.label;
    }
    // speed line
    let d = '';
    trace.forEach((p, i) => {
      if (p.speed == null) return;
      const connected = i && trace[i - 1].speed != null && trace[i - 1].tick === p.tick - 1;
      d += (connected ? 'L' : 'M') + x(p.tick).toFixed(1) + ',' + y(p.speed).toFixed(1); });
    el('path', { d, fill: 'none', stroke: C.line, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    // shots
    const sg = el('g', {}, svg);
    let lastLabelX = -99;
    for (const s of opts.shots || []) {
      if (s.speed == null) continue;
      shotMark(sg, x(s.tick), y(s.speed), s, 5);
      if (x(s.tick) - lastLabelX > 22) { // DuelLens-style value labels, thinned when shots are dense
        el('text', { x: x(s.tick), y: y(s.speed) - 10, 'text-anchor': 'middle', class: 'value-label ' + (window.F.shotOK(s) ? 'v-acc' : 'v-mov') }, sg).textContent = Math.round(s.speed);
        lastLabelX = x(s.tick);
      }
    }
    // playhead
    const ph = 'playhead' in opts ? el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--accent)', 'stroke-width': 2 }, svg) : null;
    function setPlayhead(tick) {
      if (!ph) return;
      const visible = tick != null && tick >= t0 && tick <= t1;
      ph.setAttribute('visibility', visible ? 'visible' : 'hidden');
      if (visible) {
        ph.setAttribute('x1', x(tick));
        ph.setAttribute('x2', x(tick));
      }
    }
    setPlayhead(opts.playhead);
    // hover crosshair + tooltip
    if (opts.tooltip) {
      const cross = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' }, svg);
      const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
      hit.addEventListener('mousemove', (e) => {
        const r = svg.getBoundingClientRect();
        const tick = t0 + (((e.clientX - r.left) * W / r.width - m.l) / (W - m.l - m.r)) * (t1 - t0);
        let p = trace[0];
        for (const q of trace) if (Math.abs(q.tick - tick) < Math.abs(p.tick - tick)) p = q;
        const shot = (opts.shots || []).find((s) => Math.abs(s.tick - p.tick) <= 2);
        cross.setAttribute('x1', x(p.tick)); cross.setAttribute('x2', x(p.tick)); cross.setAttribute('visibility', 'visible');
        opts.onPreview?.(p.tick);
        opts.tooltip.show(e, tooltipHtml(p, shot, (p.tick - zero) / tr));
      });
      hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); opts.onPreview?.(null); opts.tooltip.hide(); });
      function timeAt(e) {
        const rect=hit.getBoundingClientRect();
        const fraction=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
        return Math.round(t0+fraction*(t1-t0));
      }
      if(opts.onScrub){
        let active=null, last=null;
        hit.style.touchAction='none';
        hit.style.cursor='ew-resize';
        function seek(e){
          if(e.pointerId!==active)return;
          const tick=timeAt(e);
          if(tick!==last)opts.onScrub(tick,last===null);
          last=tick;
        }
        hit.addEventListener('pointerdown', e=>{
          if(active!==null||e.button!==0)return;
          if(e.shiftKey && opts.onClick) return opts.onClick(timeAt(e));
          e.preventDefault();
          active=e.pointerId;last=null;
          hit.setPointerCapture(active);seek(e);
        });
        hit.addEventListener('pointermove',seek);
        hit.addEventListener('pointerup',seek);
        hit.addEventListener('lostpointercapture',e=>{
          if(e.pointerId===active)active=null;
        });
      }else if (opts.onClick) hit.addEventListener('click',e=>opts.onClick(timeAt(e)));
    }
    return { svg, x, width: W, setPlayhead };
  }

  function tooltipHtml(p, shot, sec) {
    const F = window.F;
    let h = `<div class="tt-title">${sec >= 0 ? '+' : ''}${sec.toFixed(2)}s</div>`;
    h += `<div class="tt-row"><span>Speed</span><b>${p.speed == null ? 'Unknown' : Math.round(p.speed) + ' u/s'}</b></div>`;
    h += `<div class="tt-row"><span>Accurate limit</span><b>${Math.round(p.limit)}</b></div>`;
    if (p.crouch) h += `<div class="tt-row"><span>Crouching</span><b>yes</b></div>`;
    if (p.air) h += `<div class="tt-row"><span>Airborne</span><b>yes</b></div>`;
    if (shot) h += `<div class="tt-sep"></div>` + shotTip(shot).replace('tt-title', 'tt-row tt-sub');
    return h;
  }

  /** Simple vertical bars: [{label, value, sub, title}] value in 0..1 */
  function bars(container, items, opts = {}) {
    container.innerHTML = '';
    const W = opts.width || container.clientWidth || 400, H = opts.height || 180;
    const m = { l: 34, r: 8, t: 18, b: 34 };
    const svg = el('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': opts.label || 'bar chart' }, container);
    const y = (v) => H - m.b - v * (H - m.t - m.b);
    for (let i = 0; i <= 4; i++) {
      el('line', { x1: m.l, x2: W - m.r, y1: y(i / 4), y2: y(i / 4), stroke: C.grid }, svg);
      el('text', { x: m.l - 6, y: y(i / 4) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = i * 25 + '%';
    }
    const bw = (W - m.l - m.r) / items.length;
    items.forEach((it, i) => {
      const cx = m.l + bw * i + bw / 2, w = Math.min(36, bw - 8);
      if (it.value != null) {
        const top = y(it.value), h = Math.max(0, y(0) - top);
        const r = Math.min(4, h);
        el('path', { d: `M${cx - w / 2},${y(0)}V${top + r}Q${cx - w / 2},${top} ${cx - w / 2 + r},${top}H${cx + w / 2 - r}Q${cx + w / 2},${top} ${cx + w / 2},${top + r}V${y(0)}Z`, fill: it.color || 'var(--series-1)' }, svg);
        el('text', { x: cx, y: top - 5, 'text-anchor': 'middle', class: 'value-label' }, svg).textContent = Math.round(it.value * 100) + '%';
      }
      el('text', { x: cx, y: H - m.b + 14, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = it.label;
      if (it.sub) el('text', { x: cx, y: H - m.b + 27, 'text-anchor': 'middle', class: 'axis-label faint' }, svg).textContent = it.sub;
      if (opts.tooltip) {
        const hit = el('rect', { x: cx - bw / 2, y: m.t, width: bw, height: H - m.t - m.b, fill: 'transparent' }, svg);
        hit.addEventListener('mousemove', (e) => opts.tooltip.show(e, it.title));
        hit.addEventListener('mouseleave', () => opts.tooltip.hide());
      }
    });
    return svg;
  }

  /**
   * Line chart of where on the speed scale bullets left the gun, one line per series.
   * opts: { series:[{ name, color, values:[share 0..1 per equal-width bucket] }], height, tooltip, label }
   * The running zone (above 34% of max speed) is shaded, with markers at crouch (34%) and shift-walk (52%).
   */
  function speedDistribution(container, opts) {
    container.innerHTML = '';
    const W = opts.width || container.clientWidth || 520, H = opts.height || 240;
    const m = { l: 40, r: 14, t: 22, b: 38 };
    const svg = el('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-label': opts.label || 'Speed when the bullet left the gun' }, container);
    const series = (opts.series || []).filter((s) => s.values && s.values.length);
    if (!series.length) { el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'axis-label' }, svg).textContent = 'No shots'; return svg; }
    const n = series[0].values.length;
    const top = Math.max(0.05, ...series.flatMap((s) => s.values)) * 1.03;
    const ystep = [0.01, 0.02, 0.05, 0.1, 0.2].find((st) => top / st <= 6) || 0.25;
    const ymax = Math.ceil(top / ystep) * ystep;
    const x = (p) => m.l + (p / 100) * (W - m.l - m.r);
    const y = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);
    const mid = (i) => ((i + 0.5) / n) * 100;
    // running zone + markers
    el('rect', { x: x(34), y: m.t, width: x(100) - x(34), height: H - m.t - m.b, fill: 'rgba(220, 60, 61, 0.09)' }, svg);
    el('rect', { x: x(52), y: m.t, width: x(100) - x(52), height: H - m.t - m.b, fill: 'rgba(220, 60, 61, 0.06)' }, svg);
    for (const [p, label, col] of [[34, 'crouch 34%', 'var(--serious)'], [52, 'shift-walk', 'var(--ink-3)']]) {
      el('line', { x1: x(p), x2: x(p), y1: m.t - 6, y2: H - m.b, stroke: col, 'stroke-width': 1, 'stroke-dasharray': '4 3' }, svg);
      el('text', { x: x(p) + 4, y: m.t + 6, class: 'axis-label' }, svg).textContent = label;
    }
    // grid + axes
    for (let i = 0; i <= Math.round(ymax / ystep); i++) {
      const v = ystep * i;
      el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: C.grid }, svg);
      el('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-label' }, svg).textContent = Math.round(v * 100) + '%';
    }
    for (const p of [0, 20, 34, 52, 80, 100]) el('text', { x: x(p), y: H - m.b + 16, 'text-anchor': p === 0 ? 'start' : p === 100 ? 'end' : 'middle', class: 'axis-label' }, svg).textContent = p + '%';
    el('text', { x: m.l + (W - m.l - m.r) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-label faint' }, svg).textContent = 'speed when the bullet left the gun (% of top speed)';
    // lines
    for (const s of series) {
      const d = s.values.map((v, i) => (i ? 'L' : 'M') + x(mid(i)).toFixed(1) + ',' + y(v).toFixed(1)).join('');
      el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': s.dash ? 1.6 : 2, 'stroke-linejoin': 'round', 'stroke-dasharray': s.dash ? '6 4' : null, opacity: s.dash ? 0.9 : 1 }, svg);
      if (!s.dash) s.values.forEach((v, i) => el('circle', { cx: x(mid(i)), cy: y(v), r: 2.6, fill: s.color }, svg));
    }
    // hover: one bucket, every series
    if (opts.tooltip) {
      const cross = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' }, svg);
      const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
      hit.addEventListener('mousemove', (e) => {
        const r = svg.getBoundingClientRect();
        const i = Math.max(0, Math.min(n - 1, Math.floor((((e.clientX - r.left) * W / r.width - m.l) / (W - m.l - m.r)) * n)));
        const lo = Math.round((i / n) * 100), hi = Math.round(((i + 1) / n) * 100);
        cross.setAttribute('x1', x(mid(i))); cross.setAttribute('x2', x(mid(i))); cross.setAttribute('visibility', 'visible');
        opts.tooltip.show(e, `<div class="tt-title">${lo}–${hi}%${i === n - 1 ? '+' : ''} of top speed</div>` +
          series.map((s) => `<div class="tt-row"><span><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s.color};margin-right:6px"></i>${window.F.esc(s.name)}</span><b>${(s.values[i] * 100).toFixed(1)}%</b></div>`).join(''));
      });
      hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); opts.tooltip.hide(); });
    }
    return svg;
  }

  /** Top-down view of both players' paths during a duel. */
  function trails(container, duel, opts = {}) {
    container.innerHTML = '';
    const W = opts.width || container.clientWidth || 300, H = opts.height || 220;
    const svg = el('svg', { width: W, height: H, class: 'chart', style: 'overflow:hidden;border-radius:8px;background:var(--surface-2)', role: 'img', 'aria-label': 'Top-down positions during the duel' }, container);
    const pts = [...duel.meTrail, ...duel.enTrail];
    if (!pts.length) return svg;
    let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
    let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    const span = Math.max(x1 - x0, y1 - y0, 300) * 1.15, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const s = Math.min(W, H) / span;
    const X = (v) => W / 2 + (v - cx) * s, Y = (v) => H / 2 - (v - cy) * s;
    // 100u scale grid
    for (let g = Math.floor((cx - span) / 200) * 200; g < cx + span; g += 200) {
      el('line', { x1: X(g), x2: X(g), y1: 0, y2: H, stroke: C.grid }, svg);
      el('line', { y1: Y(g), y2: Y(g), x1: 0, x2: W, stroke: C.grid }, svg);
    }
    const path = (trail, color, label) => {
      if (!trail.length) return;
      el('path', { d: trail.map((p, i) => (i ? 'L' : 'M') + X(p[0]) + ',' + Y(p[1])).join(''), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
      const e = trail[trail.length - 1], a = (e[2] * Math.PI) / 180;
      el('line', { x1: X(e[0]), y1: Y(e[1]), x2: X(e[0]) + Math.cos(a) * 18, y2: Y(e[1]) - Math.sin(a) * 18, stroke: color, 'stroke-width': 2 }, svg);
      el('circle', { cx: X(e[0]), cy: Y(e[1]), r: 5, fill: color, stroke: 'var(--surface)', 'stroke-width': 2 }, svg);
      const right = X(e[0]) > W * 0.6;
      el('text', { x: X(e[0]) + (right ? -8 : 8), y: Y(e[1]) + 16, 'text-anchor': right ? 'end' : 'start', class: 'value-label' }, svg).textContent = label;
    };
    path(duel.enTrail, 'var(--series-2)', duel.enemyName);
    path(duel.meTrail, 'var(--series-1)', opts.meName || 'You');
    el('text', { x: 6, y: H - 6, class: 'axis-label faint' }, svg).textContent = 'grid = 200 units';
    return svg;
  }

  function makeTooltip(root = document.body) {
    const tip = document.createElement('div');
    tip.className = 'tooltip';
    root.appendChild(tip);
    return {
      show(e, html) {
        tip.innerHTML = html; tip.style.display = 'block';
        const r = tip.getBoundingClientRect();
        let x = e.clientX + 14, y = e.clientY + 14;
        if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - 14;
        if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - 14;
        tip.style.left = x + 'px'; tip.style.top = y + 'px';
      },
      hide() { tip.style.display = 'none'; },
    };
  }

  window.Charts = { speedChart, speedDistribution, bars, trails, shotMark, firingSequence, shotTip, makeTooltip, el };
})();
