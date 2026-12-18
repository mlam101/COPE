'use strict';
// Drawing coordinates are stored in the 1024-unit radar frame, independent of CSS and map zoom.
window.MarkEditor = (() => {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const maxSamples = 4096;
  function validGeometry(n) {
    const validPoint = p => Array.isArray(p) && p.length === 2 &&
      p.every(v => Number.isFinite(v) && v >= 0 && v <= 1024);
    if (n.tool === 'freehand')
      return Array.isArray(n.points) && n.points.length > 0 &&
        n.points.length <= maxSamples && n.points.every(validPoint);
    return ['arrow', 'circle', 'note'].includes(n.tool) && validPoint(n.a) && validPoint(n.b) &&
      (n.tool !== 'note' || !n.box || (n.b[0] > n.a[0] && n.b[1] > n.a[1]));
  }
  function bounds(n) {
    if (n.tool === 'freehand') {
      const a = [1024, 1024], b = [0, 0];
      for (const p of n.points) {
        for (let i = 0; i < 2; i++) {
          a[i] = Math.min(a[i], p[i]);
          b[i] = Math.max(b[i], p[i]);
        }
      }
      return { a, b };
    }
    // Legacy text labels had a single anchor.
    if (n.tool === 'note' && !n.box)
      return rectangle([n.a[0] - 100, n.a[1] - 36], [n.a[0] + 100, n.a[1] + 12]);
    return { a: n.a, b: n.b };
  }
  function rectangle(a, b) {
    const lo = a.map((v, i) => clamp(Math.min(v, b[i]), 0, 1024 - (i ? 40 : 76)));
    return { a: lo, b: a.map((v, i) => clamp(Math.max(v, b[i]), lo[i] + (i ? 40 : 76), 1024)) };
  }
  function corners(n) {
    if (n.tool === 'freehand') return [];
    const { a, b } = bounds(n);
    return n.tool === 'note' ? [a, b, [b[0], a[1]], [a[0], b[1]]] : [a, b];
  }
  function segmentDistance(a, b, p) {
    const dx = b[0] - a[0], dy = b[1] - a[1], x = p[0] - a[0], y = p[1] - a[1];
    const f = clamp((x * dx + y * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(x - f * dx, y - f * dy);
  }
  function hit(n, p, tol) {
    if (n.tool === 'freehand') {
      return n.points.some((q, i, points) => segmentDistance(points[i - 1] ?? q, q, p) <= tol)
        ? 'move' : null;
    }
    const { a, b } = bounds(n);
    const handle = corners(n).findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol);
    if (handle >= 0) return n.tool === 'circle' && handle === 0 ? 'move' : handle;
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      x = p[0] - a[0],
      y = p[1] - a[1];
    if (n.tool === 'note') return x >= 0 && y >= 0 && x <= dx && y <= dy ? 'move' : null;
    const dist =
      n.tool === 'circle'
        ? Math.abs(Math.hypot(x, y) - Math.hypot(dx, dy))
        : segmentDistance(a, b, p);
    return dist <= tol ? 'move' : null;
  }
  function transform(n, mode, start, p) {
    const { a, b } = bounds(n);
    if (mode === 'move') {
      const d = p.map((v, i) => clamp(v - start[i], -Math.min(a[i], b[i]), 1024 - Math.max(a[i], b[i])));
      const shift = (q) => q.map((v, i) => v + d[i]);
      if (n.tool === 'freehand') return { ...n, points: n.points.map(shift) };
      return { ...n, a: shift(n.a), b: shift(n.b) };
    }
    if (n.tool === 'note') return { ...n, ...rectangle(corners(n)[mode ^ 1], p), box: true };
    return { ...n, [mode === 0 ? 'a' : 'b']: p };
  }
  function layout(c, n) {
    const { a, b } = bounds(n),
      w = b[0] - a[0],
      h = b[1] - a[1];
    const measure = (size) => {
      c.font = '700 ' + size + 'px Segoe UI';
      const lines = [];
      for (const row of n.text.split('\n')) {
        let line = '';
        for (const word of row.split(/(\s+)/)) {
          if (line && c.measureText(line + word).width > w - 12) {
            lines.push(line.trimEnd());
            line = '';
          }
          for (const ch of word) {
            if (line && c.measureText(line + ch).width > w - 12) {
              lines.push(line);
              line = '';
            }
            line += ch;
          }
        }
        lines.push(line);
      }
      return lines;
    };
    let size = Math.max(9, Math.min(96, Math.floor((h - 8) / 1.2)));
    let lines = measure(size);
    while (size > 6 && size * 1.2 * lines.length > h - 6) lines = measure(--size);
    return { a, b, w, h, size, lines };
  }
  function mount({ canvas, point, draw, stop, signal, read, save, select, translate }) {
    let drag,
      eraseTarget,
      editor,
      editingIndex = -1,
      hover = -1,
      consumed = false;
    const host = canvas.parentElement;
    const listen = (target, type, fn) => target.addEventListener(type, fn, { signal });
    const visible = (n) => n && read().visible(n);
    const scale = () => (canvas.getBoundingClientRect().width * read().zoom) / 1024;
    const target = (p) => {
      const { notes, selected } = read();
      const tol = Math.max(11, 9 / scale());
      let index =
        visible(notes[selected]) && hit(notes[selected], p, tol) !== null
          ? selected
          : notes.findLastIndex((n) => visible(n) && hit(n, p, tol) !== null);
      return index < 0 ? null : { index, n: notes[index], mode: hit(notes[index], p, tol) };
    };
    const screen = (q, i) => (((q - read().center[i]) * read().zoom + 512) * 100) / 1024;
    function erase(i) {
      hover = -1;
      save(
        read().notes.filter((_, k) => k !== i),
        -1,
      );
    }
    const update = (n, i) => {
      const a = read().notes.slice();
      a[i] = n;
      return a;
    };
    function edit(n, index) {
      const el = document.createElement('textarea');
      editingIndex = index;
      editor = el;
      el.id = 'rvText';
      el.maxLength = 160;
      el.value = n.text;
      el.placeholder = translate("Text");
      el.setAttribute('aria-label', translate("Map text"));
      el.spellcheck = false;
      host.append(el);
      const fit = () => {
        const { a, w, h, size, lines } = layout(canvas.getContext('2d'), { ...n, text: el.value });
        const ratio = read().zoom * host.clientWidth / 1024;
        Object.assign(el.style, {
          left: screen(a[0], 0) + '%',
          top: screen(a[1], 1) + '%',
          width: w + 'px',
          height: h + 'px',
          padding: Math.max(0, (h - lines.length * size * 1.2) / 2) + 'px 5px 0',
          transformOrigin: 'top left',
          transform: 'scale(' + ratio + ')',
          color: n.color,
          fontSize: size + 'px',
        });
      };
      const observer = new ResizeObserver(fit);
      observer.observe(host);
      signal.addEventListener('abort', () => observer.disconnect(), { once: true });
      let cancelled = false;
      el.oninput = fit;
      el.onkeydown = (e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault();
          cancelled = e.key === 'Escape';
          el.blur();
        }
      };
      el.onblur = () => {
        if (editor !== el) return;
        editor = null;
        observer.disconnect();
        el.remove();
        if (signal.aborted) return;
        const text = el.value.trim();
        if (!cancelled && text && text !== n.text) {
          save(update({ ...n, text }, index), index, true);
        }
        draw();
      };
      fit();
      el.focus({ preventScroll: true });
      el.select();
    }
    listen(canvas, 'contextmenu', (e) => {
      e.preventDefault();
      if (canvas.classList.contains('recording') || drag || eraseTarget) return;
      const obj = target(point(e));
      if (obj) erase(obj.index);
    });
    listen(canvas, 'pointerdown', (e) => {
      if (!e.isPrimary) return;
      consumed = false;
      if (e.button !== 0 || e.shiftKey || canvas.classList.contains('recording')) return;
      editor?.blur();
      stop();
      hover = -1;
      const start = point(e),
        { tool, color, layer, tick } = read(),
        // Letters often start on top of a previous stroke.
        obj = tool === 'freehand' ? null : target(start);
      if (tool === 'erase') {
        consumed = true;
        if (obj) {
          eraseTarget = obj.n;
          canvas.setPointerCapture(e.pointerId);
        }
        return;
      }
      if (!obj && tool === 'pointer') {
        select(-1);
        return;
      }
      const n = obj?.n ?? {
        tool,
        color,
        ...(tool === 'freehand' ? { points: [start] } : { a: start, b: start }),
        layer,
        tick: Math.round(tick),
        text: '',
        box: tool === 'note',
      };
      drag = { start, obj, n, draft: n, minStep: 1.25 / scale() };
      if (n.tool === 'freehand' && !obj) draw();
      canvas.setPointerCapture(e.pointerId);
    });
    function updateDraft(p) {
      const { n, start, obj } = drag;
      if (!obj && n.tool === 'freehand') {
        // Only the unsaved stroke is mutable. Keep long gestures bounded.
        const last = n.points.at(-1);
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) < drag.minStep) return;
        if (n.points.length === maxSamples) {
          n.points = n.points.filter((_, i) => i % 2 === 0);
          drag.minStep *= 1.5;
        }
        n.points.push(p.map(v => Math.round(v * 10) / 10));
        return;
      }
      drag.draft = obj
        ? transform(n, obj.mode, start, p)
        : n.tool === 'note'
          ? { ...n, ...rectangle(start, p) }
          : { ...n, b: p };
    }
    function refreshCursor(p) {
      const { tool } = read();
      const obj = p && tool !== 'pan' && tool !== 'freehand' ? target(p) : null;
      const next = obj?.index ?? -1;
      if (tool === 'pan') canvas.style.cursor = 'grab';
      else if (tool === 'erase') canvas.style.cursor = obj ? 'pointer' : 'default';
      else if (obj) canvas.style.cursor = obj.mode === 'move' ? 'move' : 'nwse-resize';
      else canvas.style.cursor = tool === 'pointer' ? 'grab' : 'crosshair';
      if (next !== hover) {
        hover = next;
        draw();
      }
    }
    refreshCursor();
    listen(canvas, 'toolchange', () => refreshCursor());
    listen(canvas, 'pointermove', (e) => {
      if (!e.isPrimary || canvas.classList.contains('recording')) return;
      const p = point(e);
      if (drag) {
        if (!drag.obj && drag.n.tool === 'freehand') {
          for (const sample of e.getCoalescedEvents?.() ?? []) updateDraft(point(sample));
        }
        updateDraft(p);
        draw();
        return;
      }
      refreshCursor(p);
    });
    listen(host, 'pointerleave', () => {
      if (hover < 0 || canvas.classList.contains('recording')) return;
      hover = -1;
      draw();
    });
    listen(canvas, 'lostpointercapture', () => {
      eraseTarget = null;
      if (!drag) return;
      drag = null;
      draw();
    });
    listen(canvas, 'pointerup', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      if (eraseTarget) {
        const obj = target(point(e));
        if (obj?.n === eraseTarget && read().tool === 'erase') erase(obj.index);
        eraseTarget = null;
        refreshCursor(point(e));
        return;
      }
      if (!drag) return;
      const p = point(e);
      updateDraft(p);
      const { obj, start, draft } = drag;
      drag = null;
      // A closed loop can end at its starting point. A tap draws a dot.
      const click = (obj || draft.tool !== 'freehand') && Math.hypot(p[0] - start[0], p[1] - start[1]) * scale() < 4;
      consumed = !!obj || !click || draft.tool === 'note';
      if (click && obj) {
        select(obj.index);
        if (obj.n.tool === 'note' && obj.mode === 'move') edit(obj.n, obj.index);
        return;
      }
      if (!obj && draft.tool === 'note') {
        if (click)
          Object.assign(
            draft,
            rectangle(
              [Math.min(start[0], 774), Math.min(start[1], 948)],
              [Math.min(1024, start[0] + 250), Math.min(1024, start[1] + 76)],
            ),
          );
        edit(draft, read().notes.length);
        draw();
        return;
      }
      if (click) {
        select(-1);
        return;
      }
      const index = obj?.index ?? read().notes.length;
      save(update(draft, index), index);
    });
    signal.addEventListener(
      'abort',
      () => {
        canvas.style.cursor = '';
        editor?.remove();
      },
      { once: true },
    );
    return {
      refreshCursor,
      over: (p) => !!target(p),
      get consumed() {
        return consumed;
      },
      preview() {
        const { notes, selected } = read(),
          items = notes.filter(visible);
        const active = notes[hover >= 0 ? hover : selected];
        if (!drag) return { marks: editor ? items.filter(n => n !== notes[editingIndex]) : items, selected: active };
        return { marks: [...items.filter((n) => n !== drag.obj?.n), drag.draft], selected: drag.draft };
      },
    };
  }
  return { mount, layout, corners, bounds, validGeometry };
})();
