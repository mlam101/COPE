'use strict';

// Shares refer to the space left after subtracting both handles. A short
// window may constrain them temporarily without changing the saved layout.
const SequenceLayout = (() => {
  const key = 'cope.sequence.shares.v1';
  const defaults = [0.27, 0.44, 0.29];
  const minimum = [102, 152, 82];

  function read() {
    try {
      const values = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(values) && values.length === 3 &&
          values.every(v => Number.isFinite(v) && v > 0) &&
          Math.abs(values.reduce((a, b) => a + b) - 1) < 0.001) return values;
    } catch { /* Use defaults if this profile cannot store preferences. */ }
    return defaults;
  }

  function fit(total, shares) {
    // Pin undersized panes, distributing the remainder in the requested ratio.
    const sizes = shares.map(share => total * share);
    const free = new Set([0, 1, 2]);
    while (free.size) {
      const i = [...free].find(j => sizes[j] < minimum[j]);
      if (i === undefined) break;
      free.delete(i);
      total -= minimum[i];
      sizes[i] = minimum[i];
      const weight = [...free].reduce((sum, j) => sum + shares[j], 0);
      for (const j of free) sizes[j] = total * shares[j] / weight;
    }
    return sizes;
  }

  function mount(grid, signal, reveal) {
    const handles = [...grid.querySelectorAll('.rvSplitGrip')];
    let shares = read(), sizes, total;
    const percent = px => Math.round(px * 100 / total);
    function paint() {
      grid.style.gridTemplateRows = sizes.map(n => n + 'px').join(' var(--grip-height) ');
      handles.forEach((el, i) => {
        const value = i === 0 ? sizes[0] : total - sizes[2];
        el.setAttribute('aria-valuenow', percent(value));
        el.setAttribute('aria-valuemin', percent(value - sizes[i] + minimum[i]));
        el.setAttribute('aria-valuemax', percent(value + sizes[i + 1] - minimum[i + 1]));
      });
    }
    function layout() {
      const height = handles[0].offsetHeight;
      grid.style.minHeight = minimum.reduce((a, b) => a + b) + 2 * height + 'px';
      const next = grid.clientHeight - 2 * height;
      if (next <= 0) return;
      total = next;
      sizes = fit(total, shares);
      paint();
    }
    function save() {
      try { localStorage.setItem(key, JSON.stringify(shares)); } catch { /* Storage is optional. */ }
    }
    function reset() {
      shares = defaults;
      layout();
      save();
      reveal();
    }
    function move(i, target) {
      const sum = sizes[i] + sizes[i + 1];
      sizes[i] = Math.max(minimum[i], Math.min(target, sum - minimum[i + 1]));
      sizes[i + 1] = sum - sizes[i];
      shares = sizes.map(n => n / total);
      paint();
    }
    handles.forEach((el, i) => {
      let start;
      el.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary) return;
        el.setPointerCapture(e.pointerId);
        start = { y: e.clientY, size: sizes[i] };
        el.classList.add('dragging');
      };
      el.onpointermove = e => {
        if (!start || !el.hasPointerCapture(e.pointerId)) return;
        const scale = grid.getBoundingClientRect().height / grid.clientHeight;
        move(i, start.size + (e.clientY - start.y) / scale);
      };
      el.onlostpointercapture = () => {
        start = null;
        el.classList.remove('dragging');
        save();
        reveal();
      };
      el.ondblclick = reset;
      el.onkeydown = e => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter') return reset();
        const step = e.shiftKey ? 30 : 8;
        move(i, e.key === 'Home' ? 0 : e.key === 'End' ? total :
          sizes[i] + (e.key === 'ArrowUp' ? -step : step));
        save();
        reveal();
      };
    });
    grid.querySelector('.rvResetLayout').onclick = reset;
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(grid);
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
  return { mount, fit };
})();
if (typeof module !== 'undefined') module.exports = SequenceLayout;
