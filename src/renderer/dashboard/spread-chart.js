'use strict';
/* global svgEl, Spread */
// The steady view plots first-shot inaccuracy. For recorded shots we can
// compare only the movement component, independent of burst recovery.
function spreadChart(container, w, { mode, pct, error, phase, start, release, rows, selected, pick, bounds }) {
  const demo = mode === 'demo', transition = mode === 'transition';
  const W = container.clientWidth, H = container.clientHeight;
  if (!W || !H) return;
  container.replaceChildren();
  const svg = svgEl('svg', { width: W, height: H, class: 'chart', role: 'img', 'aria-labelledby': 'labGraphTitle' }, container);
  const left = 46, right = W - (transition ? 48 : 16), bottom = H - 27, top = 21;
  const min = demo ? rows.reduce((v,r) => Math.min(v, r.move), 0) : 0;
  const from = bounds ? bounds[0] : 0;
  const end = bounds ? bounds[1] : demo ? rows.reduce((v,r) => Math.max(v, Math.ceil(r.pct)),100) : 100;
  const peak = w.move * Spread.penaltyFraction(end);
  const max = 1.06 * Math.max(1, demo ? rows.reduce((v,r) => Math.max(v,r.move),peak) : Math.max(w.base+peak,w.crouch));
  const x = p => left + (p-from) / (end-from) * (right - left);
  const y = v => bottom - (v - min) / (max - min) * (bottom - top);
  const label = (cx, cy, text, anchor = 'middle') => {
    svgEl('text', { x:cx, y:cy, 'text-anchor':anchor, class:'axis-label' }, svg).textContent = text;
  };
  const path = (d, stroke, dashed = false) => svgEl('path', {
    d, fill:'none', stroke, 'stroke-width':2, 'stroke-dasharray':dashed ? '5 3' : 'none'
  }, svg);
  const point = (p, value, fill, r) => svgEl('circle', {
    cx:x(p), cy:y(value), r, fill, stroke:'var(--surface)', 'stroke-width':1
  }, svg);
  const shift = 'var(--zone-edge)', neutral = 'var(--ink)', duck = 'var(--lab-duck)';
  if (!transition) svgEl('rect', { x:left, y:top, width:x(Spread.THRESHOLD)-left, height:bottom-top, fill:'var(--zone)' }, svg);
  label(left-6, 12, 'mrad', 'end');
  for (let i = 0; i <= 4; i++) {
    const v = min + (max - min) * i / 4;
    svgEl('line', { x1:left, x2:right, y1:y(v), y2:y(v), stroke:'var(--grid)' }, svg);
    label(left-6, y(v)+4, +v.toFixed(max < 10 ? 2 : 1), 'end');
    if (transition) label(right+6, y(v)+4, (i*25)+'%', 'start');
  }
  const ticks = bounds ? [from,34,34.25,34.5,34.75,35,end] :
    transition ? [0,25,50,75,100] : [0,Spread.THRESHOLD,Spread.WALK,...(W>960 ? [Spread.FULL] : []),end];
  for (const p of ticks) label(x(p), H-8, p+'%', p===from ? 'start' : p===end ? 'end' : 'middle');
  if (transition) {
    let curve = '';
    for (let i = 0; i <= 100; i++) {
      const t = Spread.transition(w, start, i, release);
      curve += (i ? 'L' : 'M') + x(i) + ',' + y(t.error);
    }
    path(curve, neutral);
    const speedY = p => bottom - p / 100 * (bottom-top);
    path('M'+left+','+speedY(start)+'L'+right+','+speedY(Spread.THRESHOLD), shift, true);
    svgEl('circle', {cx:x(phase),cy:speedY(pct),r:4,fill:shift},svg);
  } else {
    label(left+6, top+14, 'no penalty', 'start');
    const base = demo ? 0 : w.base;
    const value = (p, walking) => base + w.move * Spread.penaltyFraction(p, walking);
    // Sample the onset in penalty space so the steep rise at 34% is visible.
    let curve = 'M'+left+','+y(base)+'H'+x(Spread.THRESHOLD);
    for (let i = 1; i <= 100; i++) {
      const p = Spread.THRESHOLD + (Math.min(end,Spread.FULL)-Spread.THRESHOLD)*(i/100)**4;
      curve += 'L'+x(p)+','+y(value(p,false));
    }
    path(curve+'H'+right, neutral);
    const walkLimit = Math.min(end,Spread.WALK), walkEnd = value(walkLimit,true);
    path('M'+left+','+y(base)+'H'+x(Spread.THRESHOLD)+'L'+x(walkLimit)+','+y(walkEnd),shift);
    if (!bounds) point(Spread.WALK,walkEnd,shift,4);
    if (!demo) {
      path('M'+left+','+y(w.crouch)+'H'+x(Spread.THRESHOLD),duck,true);
      point(Spread.THRESHOLD,w.crouch,duck,4);
    }
  }
  if (demo) {
    for (const [i,r] of rows.entries()) {
      const dot = point(r.pct,r.move,r.direct ? 'var(--hit)' : duck,3.5);
      dot.setAttribute('class','lab-dot');
      svgEl('title',{},dot).textContent = 'Tick '+r.tick+' · '+ +r.speed.toFixed(4)+' u/s · '+r.move.toFixed(2)+' mrad';
      dot.onclick = () => pick(i);
    }
    if (!rows[selected]) return;
    pct = rows[selected].pct;
    error = rows[selected].move;
  }
  const cursor = transition ? phase : pct;
  svgEl('line', { x1:x(cursor), x2:x(cursor), y1:top, y2:bottom, stroke:'var(--accent)', 'stroke-dasharray':'3 3', 'pointer-events':'none' }, svg);
  point(cursor,error,'var(--accent)',5).setAttribute('pointer-events','none');
}
