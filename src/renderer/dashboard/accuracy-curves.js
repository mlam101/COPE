'use strict';

const AccuracyCurves = (() => {
  const col = (k) => 'var(--' + k + ')';
  const kernel = (z) => Math.exp((-z * z) / 2);
  const fmt = (x, d = 1) => x.toLocaleString(document.documentElement.lang, { maximumFractionDigits: d });
  const pc = (x) => fmt(x) + ' %';
  const t = Messages.local;
  function chart(box, left, right, top, bottom) {
    const w = box.clientWidth,
      h = box.clientHeight;
    const ns = 'http://www.w3.org/2000/svg',
      svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('aria-hidden', 'true');
    const L = left,
      R = w - right,
      T = top,
      B = h - bottom;
    function make(tag, opts, parent = svg) {
      const a = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(opts)) a.setAttribute(k, v);
      parent.append(a);
      return a;
    }
    const text = (x, y, s, color = 'ink-2', anchor = 'middle', bold = 400, p = svg) => {
      const a = make('text', { x, y, fill: col(color), 'text-anchor': anchor, 'font-weight': bold }, p);
      a.textContent = s;
      return a;
    };
    const line = (x, y, x2, y2, c = 'grid', dash = '', p = svg) =>
      make('line', { x1: x, y1: y, x2, y2, stroke: col(c), 'stroke-dasharray': dash }, p);
    const defs = make('defs', {});
    function draw(coords, c, fill = true, clip = null, dash = '', split = null) {
      if (!coords.length) return;
      const id = box.id + '-' + c + '-' + defs.childElementCount,
        path = 'M' + coords.map((a) => a.map((v) => v.toFixed(2)).join(',')).join('L');
      const part = make('g', {});
      if (clip) {
        const cp = make('clipPath', { id: id + '-mask' }, defs);
        make('rect', { x: clip[0], y: 0, width: clip[1] - clip[0], height: h }, cp);
        part.setAttribute('clip-path', 'url(#' + id + '-mask)');
      }
      let stroke = col(c);
      if (split) {
        // A single path, with a hard colour change at the threshold.
        const gradient = make('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: L, x2: R, y1: 0, y2: 0 }, defs);
        for (const [offset, color] of [[0, c], [split.at, c], [split.at, split.color], [1, split.color]])
          make('stop', { offset, 'stop-color': col(color) }, gradient);
        stroke = 'url(#' + id + ')';
      }
      if (fill && !split) {
        const grad = make('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
        for (const [offset, opacity] of [
          [0, 0.23],
          [1, 0.015],
        ])
          make('stop', { offset, 'stop-color': col(c), 'stop-opacity': opacity }, grad);
      }
      if (fill) {
        make(
          'path',
          {
            d: path + 'L' + coords.at(-1)[0] + ',' + B + 'L' + coords[0][0] + ',' + B + 'Z',
            fill: 'url(#' + id + ')',
            opacity: split ? 0.13 : 1,
          },
          part,
        );
      }
      make(
        'path',
        {
          d: path,
          stroke,
          'stroke-width': 2.25,
          'stroke-dasharray': dash,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          fill: 'none',
        },
        part,
      );
    }
    function axisY(vals, scale, unit) {
      for (const v of vals) {
        const y = scale(v);
        line(L, y, R, y);
        text(L - 6, y + 4, v + unit, 'ink-2', 'end');
      }
    }
    function observe(hover, reset, choose) {
      const where = (e) => {
        const rect = box.getBoundingClientRect();
        return Math.max(0, Math.min(1, (((e.clientX - rect.left) * w) / rect.width - L) / (R - L)));
      };
      let start, shade;
      box.onpointermove = (e) => {
        const end = where(e);
        if (start != null) {
          shade.setAttribute('x', L + Math.min(start, end) * (R - L));
          shade.setAttribute('width', Math.abs(start - end) * (R - L));
        }
        hover(end, e.offsetY);
      };
      box.onpointerleave = reset;
      if (!choose) return;
      box.onpointerdown = (e) => {
        if (!e.isPrimary || e.button !== 0) return;
        box.setPointerCapture(e.pointerId);
        start = where(e);
        shade = make('rect', { y: T, height: B - T, fill: col('accent'), opacity: 0.14 });
      };
      box.onpointercancel = () => {
        shade?.remove();
        start = null;
        reset();
      };
      box.onpointerup = (e) => {
        if (start == null || !e.isPrimary) return;
        const end = where(e),
          from = start;
        start = null;
        shade.remove();
        choose(end, Math.abs(from - end) * (R - L) > 4 ? from : null, e.offsetY);
      };
    }
    function marker(x, y, label, c = 'accent') {
      const group = make('g', {});
      line(x, T, x, B, c, '3 4', group);
      make('circle', { cx: x, cy: y, r: 4.2, fill: col(c) }, group);
      text(Math.max(32, Math.min(w - 32, x)), 13, label, c, 'middle', 650, group);
      return group;
    }
    box.replaceChildren(svg);
    return { w, L, R, T, B, line, text, draw, axisY, observe, make, marker, svg };
  }

  // Density uses all visible observations. Cumulative shares are always
  // calculated within each group, independently of other visible groups.
  function distribution(rows, speed, tickMs, select, compare) {
    const limit = 100 * WeaponLimits.ratio;
    const read = row => speed ? row.ratio * limit : row.ticks == null ? null : row.ticks * tickMs;
    const obs = rows.map(row => ({row, x: read(row)})).filter(o => o.x != null);
    if (!obs.length) return box => {
      box.hidden = true;
      box.nextElementSibling.textContent = t('Delay unknown');
    };
    const low = speed || !compare ? 0 : Math.min(-100, ...obs.map((o) => o.x));
    const high = speed
      ? compare
        ? Math.max(100, ...obs.map((o) => o.x))
        : limit + 4
      : Math.max(100, ...obs.map((o) => o.x));
    const scale = (x) => (speed ? x : Math.sign(x) * Math.log1p(Math.abs(x) / 32));
    const inverse = (x) => (speed ? x : Math.sign(x) * 32 * Math.expm1(Math.abs(x)));
    const norm = (x) => (scale(x) - scale(low)) / (scale(high) - scale(low));
    const bandwidth = speed ? 0.036 * limit : 30;
    const groups = new Map(), freq = new Map();
    for (const {x} of obs) freq.set(x, (freq.get(x) || 0) + 1);
    for (const key of ['ready', 'over', 'other']) {
      const points = obs.filter(o => o.row.group === key);
      if (!points.length) continue;
      const over = key === 'over';
      const color = over ? 'aw-orange' : key === 'other' ? 'aw-gray' : speed || compare ? 'mint' : 'aw-blue';
      const start = speed ? (over ? limit : 0) : over ? low : 0;
      const end = speed ? (over ? high : limit) : over ? 0 : high;
      const {steps, counts} = ReviewInsights.proximity(points.map(o=>o.x), start, end, speed, over);
      groups.set(key, {points, color, steps, counts});
    }
    // Smooth in physical units. Only sampling for display uses the non-linear
    // time axis. In comparison mode neither 34% nor 0 ms is a boundary.
    const upper = speed && !compare ? limit : high;
    const fraction = x => norm(x) / norm(upper);
    let density, peak;
    const sampleDensity = () => Array.from({length:801}, (_,i)=>{
      const x = inverse(scale(low) + (scale(upper) - scale(low)) * i / 800);
      let y = 0;
      for (const {x:v} of obs) {
        y += kernel((x - v) / bandwidth);
        if (speed || !compare) y += kernel((x + v) / bandwidth);
        if (speed && !compare) y += kernel((x + v - 2*limit) / bandwidth);
      }
      return y;
    });
    return function paint(box, current, cumulative, showOther, inspect) {
      if (!cumulative && !density) {
        density = sampleDensity();
        peak = Math.max(...density);
      }
      const info = box.nextElementSibling;
      const shown = key => !cumulative || key !== 'other' || showOther;
      const points = obs.filter(o=>shown(o.row.group));
      box.hidden = !points.length;
      if (!points.length) {
        info.textContent = t('No measured delays for the visible groups.');
        return;
      }
      const a = chart(box, cumulative ? 36 : 31, speed && !compare ? 12 : 23, 24, 31),
        { L, R, T, B } = a;
      const X = (x) => L + (R - L) * norm(x),
        Y = (f) => B - (B - T) * f;
      const edge = X(speed ? limit : 0);
      if (speed && !compare) {
        a.make('rect', {
          x: edge,
          y: T,
          width: R - edge,
          height: B - T,
          fill: col('aw-orange'),
          opacity: 0.075,
        });
      }
      if (cumulative) a.axisY([0, 50, 100], (v) => Y(v / 100), '%');
      else {
        for (let j = 0; j <= 3; j++) a.line(L, Y(j / 3), R, Y(j / 3));
        a.text(L - 5, T + 4, t('Peak'), 'ink-2', 'end');
        a.text(L - 5, B + 3, '0', 'ink-2', 'end');
      }
      if(cumulative){
        for (const [key,g] of groups) {
          if (!shown(key)) continue;
          const path=g.steps.map(([x,k])=>[X(x), Y(k/g.points.length)]);
          a.draw(path,g.color,key!=='other',null,key==='other'?'4 4':'');
        }
      } else {
        const path=density.map((y,i)=>[L+(X(upper)-L)*i/(density.length-1), Y(y/peak)]);
        const left=speed?'mint':compare?'aw-orange':'aw-blue';
        const split=compare ? {at:norm(speed?limit:0),color:speed?'aw-orange':'mint'} : null;
        a.draw(path,left,true,null,'',split);
      }
      const rug=a.make('g',{opacity:.48});
      for (const {row,x} of points) {
        const c = cumulative ? groups.get(row.group).color :
          row.group==='over'?'aw-orange':speed||compare?'mint':'aw-blue';
        a.line(X(x),B+2,X(x),B+8,c,'',rug);
      }
      if (speed || compare) {
        a.line(edge, T, edge, B + 8, 'accent', '4 4');
        a.text(edge, B + 24, speed ? t('Limit') + ' ' + pc(limit) : '0', 'accent', 'middle', 600);
      }
      const ticks = speed
        ? compare
          ? [0, 15, 55, 75, 100, 125]
          : [0, 5, 10, 15, 20, 25]
        : compare
          ? [-4000, -1000, -250, -50, 50, 250, 1000, 4000, 16000]
          : [0, 25, 100, 400, 1200, 4000, 12000, 32000];
      let prev = -Infinity;
      for (const x of ticks) {
        if (
          x < low ||
          x > high ||
          (speed && Math.abs(edge - X(x)) < 48) ||
          (!speed && compare && Math.abs(edge - X(x)) < 24)
        )
          continue;
        if (X(x) - prev < (speed ? 33 : compare ? 36 : x < 100 ? 24 : 34)) continue;
        a.text(X(x), B + 24, (compare && !speed && x > 0 ? '+' : '') + x + (speed ? '%' : ''));
        prev = X(x);
      }
      function height(g, x) {
        const i = Math.max(0, Math.min(800, Math.round(fraction(x) * 800)));
        return Y(cumulative ? g.counts.get(x) / g.points.length : density[i] / peak);
      }
      let mark;
      function show(row, commit = false) {
        if (commit) current = row;
        mark?.remove();
        const x = read(row),
          g = groups.get(row.group);
        const tag = compare && cumulative
          ? '<span class="aw-key aw-key-' + row.group + '">' + groupLabel(row.group) + '</span>'
          : '';
        if (x == null) {
          info.innerHTML = tag + t('Delay unknown');
          return;
        }
        if (!shown(row.group)) {
          info.textContent = t('Other shots hidden in cumulative view');
          return;
        }
        mark = a.marker(X(x), height(g, x), speed ? pc(x) : (compare && x > 0 ? '+' : '') + fmt(x) + ' ms');
        if (speed && !cumulative) {
          info.innerHTML =
            tag +
            '<b>' +
            pc(x) +
            '</b> ' +
            t('of maximum speed') +
            ' · ' +
            pc(row.ratio * 100) +
            ' ' +
            t('of the limit');
          return;
        }
        const count = cumulative ? g.counts.get(x) : freq.get(x),
          n = cumulative ? g.points.length : obs.length;
        let label = x === limit ? t('At the limit') :
          pc(Math.min(x,limit)) + ' – ' + pc(Math.max(x,limit));
        if (!speed) {
          const ticks = Math.abs(row.ticks);
          const time = ticks + (ticks === 1 ? ' tick' : ' ticks');
          label = !ticks ? t('Same tick') : time + ' ' + (cumulative ? t('or less') : t('exactly'));
          if (compare && ticks)
            label =
              (cumulative ? '≤ ' : '') + time + ' ' + (row.ticks < 0 ? t('before crossing') : t('after crossing'));
        }
        info.innerHTML = tag + '<b>' + count + ' / ' + n + '</b> · ' + pc((100 * count) / n) + ' · ' + label;
      }
      function nearest(f, y) {
        let best,
          distance = Infinity;
        for (const { row, x } of points) {
          const dx = Math.abs(norm(x) - f) * (R - L);
          // Let the pointer distinguish overlapping series without losing
          // nearest-x selection within each curve.
          const dy = cumulative && compare ? Math.abs(height(groups.get(row.group), x) - y) : 0;
          const d = dx + Math.min(12, dy * 0.22);
          if (d < distance) {
            distance = d;
            best = row;
          }
        }
        return best;
      }
      const reset = () => inspect(current);
      const outside = (f) => speed && !compare && f > norm(limit);
      a.observe(
        (f, y) => (outside(f) ? reset() : inspect(nearest(f, y))),
        reset,
        (end, start, y) => {
          if (start == null) {
            if (!outside(end)) select(nearest(end, y));
            return;
          }
          const lo = Math.min(start, end),
            hi = Math.max(start, end);
          const subset = points.filter((o) => norm(o.x) >= lo && norm(o.x) <= hi);
          if (!subset.length) {
            reset();
            return;
          }
          const values = subset.map((o) => o.x);
          const label =
            (speed ? t('Player speed') : t('Time relative to crossing')) +
            ' · ' +
            fmt(Math.min(...values)) +
            '–' +
            fmt(Math.max(...values)) +
            (speed ? ' %' : ' ms');
          select(
            subset[0].row,
            subset.map((o) => o.row),
            label,
          );
        },
      );
      show(current);
      return show;
    };
  }

  function groupLabel(key) {
    return t(
      key === 'ready' ? 'Stabilized shots' : key === 'over' ? 'Above speed limit' : 'Other shots within limit',
    );
  }

  function trace(box, row, rate) {
    const before = Math.max(1, Math.round(rate * 0.5)),
      after = Math.max(1, Math.round(rate * 0.125), row.ticks < 0 ? 2 - row.ticks : 0);
    const samples = new Map((row.d.speedTrace || []).map((s) => [s.tick, s.speed]));
    samples.set(row.tick, row.f.speed);
    const v = Array.from({ length: before + after + 1 }, (_, i) => samples.get(row.tick + i - before));
    const lim = row.f.limit,
      max = Math.ceil(Math.max(lim, ...v.filter(Number.isFinite)) / 40) * 40;
    const a = chart(box, 34, 23, 21, 24),
      { L, R, T, B } = a;
    const X = (i) => L + (i / (before + after)) * (R - L),
      Y = (z) => B - (z / max) * (B - T);
    a.axisY([0, max / 2, max], Y, '');
    a.make('rect', { x: L, y: Y(lim), width: R - L, height: B - Y(lim), fill: col('mint'), opacity: 0.075 });
    a.line(L, Y(lim), R, Y(lim), 'mint', '4 4');
    let p = [];
    for (let i = 0; i < v.length; i++) {
      if (Number.isFinite(v[i])) p.push([X(i), Y(v[i])]);
      else {
        a.draw(p, 'aw-blue', false);
        p = [];
      }
    }
    a.draw(p, 'aw-blue', false);
    const ms = (i) => ((i - before) * 1000) / rate;
    for (const f of X(before) - L < 265 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]) {
      const i = Math.round(before * f);
      a.text(X(i), B + 17, fmt(ms(i), 0));
    }
    a.text(R, B + 17, '+' + fmt(ms(v.length - 1), 0));
    if (row.ticks < 0) {
      const i = before - row.ticks;
      a.line(X(i), T, X(i), B, 'mint', '3 4');
      a.make('circle', { cx: X(i), cy: Y(v[i]), r: 3.5, fill: col('mint') });
    }
    a.marker(X(before), Y(row.f.speed), t('Shot'));
    let cursor;
    function read(i) {
      cursor?.remove();
      if (i !== before && Number.isFinite(v[i])) {
        cursor = a.make('g', {});
        a.line(X(i), T, X(i), B, 'ink-2', '2 3', cursor);
        a.make('circle', { cx: X(i), cy: Y(v[i]), r: 3.6, fill: col('ink') }, cursor);
      }
      box.nextElementSibling.innerHTML =
        '<b>' +
        (ms(i) > 0 ? '+' : '') +
        fmt(ms(i)) +
        ' ms</b> · ' +
        (Number.isFinite(v[i]) ? fmt(v[i], 2) + ' u/s' : t('Not measured')) +
        ' · Tick ' +
        (row.tick + i - before);
    }
    read(before);
    a.observe(
      (f) => read(Math.round(f * (v.length - 1))),
      () => read(before),
    );
  }

  // Local hit probability, weighted by proximity in % of maximum speed.
  // Leave gaps without nearby shots instead of extrapolating across the axis.
  function hitRates(duels) {
    const points = [];
    for (const d of duels)
      for (const f of d.shots) {
        if (Number.isFinite(f.speed) && f.speed >= 0 && Number.isFinite(f.maxSpeed) && f.maxSpeed > 0)
          points.push([(100 * f.speed) / f.maxSpeed, Number(!!f.hit)]);
      }
    const max = 20 * Math.ceil(Math.max(100, ...points.map((p) => p[0])) / 20);
    const threshold = 100 * WeaponLimits.ratio;
    function estimate(x) {
      let k = 0,
        h = 0;
      for (const [v, b] of points) {
        const wt = kernel((v - x) / 5);
        k += wt;
        h += wt * b;
      }
      return k < 0.04 ? null : (100 * h) / k;
    }
    const values = Array.from({ length: 401 }, (_, i) => estimate((i * max) / 400));
    const ceiling = Math.min(100, Math.max(40, Math.ceil(Math.max(...values) / 20) * 20));
    return function drawHits(box) {
      const info = box.nextElementSibling;
      if (!points.length) {
        box.hidden = true;
        info.textContent = t('Not measured');
        return;
      }
      box.hidden = false;
      const a = chart(box, 37, 20, 22, 28),
        { L, R, T, B } = a;
      const X = (v) => L + (v / max) * (R - L),
        Y = (v) => B - (v / ceiling) * (B - T);
      a.axisY(
        [0, 0.25, 0.5, 0.75, 1].map((f) => f * ceiling),
        Y,
        '%',
      );
      let path = [];
      function flush() {
        a.draw(path, 'mint', true, [L - 1, X(threshold)]);
        a.draw(path, 'series-2', true, [X(threshold), R + 1]);
        path = [];
      }
      values.forEach((y, i) => (y === null ? flush() : path.push([X((i * max) / 400), Y(y)])));
      flush();
      a.line(X(threshold), T, X(threshold), B, 'accent', '3 4');
      a.text(Math.max(48, X(threshold)), 13, t('Limit') + ' ' + pc(threshold), 'accent', 'middle', 600);
      const rug = a.make('g', { opacity: 0.4 });
      for (const [v] of points) a.line(X(v), B + 1, X(v), B + 6, v <= threshold ? 'mint' : 'series-2', '', rug);
      const step = 20 * Math.max(1, Math.ceil(((max / 20) * 36) / (R - L)));
      for (let v = 0; v <= max; v += step) a.text(X(v), B + 21, v + '%');
      let point;
      function read(x) {
        point?.remove();
        const p = estimate(x);
        if (p !== null) point = a.make('circle', { cx: X(x), cy: Y(p), r: 4.3, fill: col('accent') });
        info.innerHTML =
          '<b>' +
          pc(x) +
          '</b> ' +
          t('of maximum speed') +
          ' · ' +
          (p === null ? t('Not measured') : pc(p) + ' ' + t('estimated hit rate'));
      }
      const reset = () => read(threshold);
      reset();
      a.observe((f) => read(f * max), reset);
    };
  }
  return { distribution, trace, hitRates, fmt, groupLabel };
})();
