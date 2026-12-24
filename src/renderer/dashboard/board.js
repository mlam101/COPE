'use strict';
/* global RadarGeometry,ReviewMetrics */
window.ReviewBoard = (() => {
  const { sample } = ReviewMetrics,
    G = RadarGeometry;
  const colors = ['', '#FFF', '#ffb54d', '#60c8ff'];
  const logo = document.querySelector('.topbar .brand');
  function create(canvas, m, map, translate) {
    // When the local game has no overview, keep a single uniform world scale.
    if (!map) {
      let x = Infinity,
        y = -Infinity,
        w = -Infinity,
        h = Infinity;
      for (const a of Object.values(m.tracks))
        for (let i = 0; i < a.length; i += 6)
          if (a[i + 4]) {
            x = Math.min(x, a[i]);
            y = Math.max(y, a[i + 1]);
            w = Math.max(w, a[i]);
            h = Math.min(h, a[i + 1]);
          }
      map = { x: x - 128, y: y + 128, scale: (Math.max(w - x, y - h) + 256) / 1024 };
    }
    const c = canvas.getContext('2d'),
      proj = (p) => G.project(map, p.x, p.y);
    function line(a, b, color, width = 4) {
      c.beginPath();
      c.moveTo(...a);
      c.lineTo(...b);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    }
    function circle(x, y, r, color, outline = false) {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = color;
      c.fill();
      if (outline) {
        c.strokeStyle = '#fff';
        c.lineWidth = 3;
        c.stroke();
      }
    }
    function label(text, x, y, color = '#fafcff', size = 19) {
      c.font = '700 ' + size + 'px Segoe UI';
      c.textAlign = 'center';
      c.lineWidth = 6;
      c.strokeStyle = '#091322';
      c.strokeText(text, x, y);
      c.fillStyle = color;
      c.fillText(text, x, y);
    }
    function mark(n, highlighted = false) {
      const { a, b, tool, color, text } = n;
      if (tool === 'note') {
        if (!n.box) {
          label(text, ...a, color, 27);
          return;
        }
        const { w, h, size, lines } = MarkEditor.layout(c, n);
        c.save();
        c.beginPath();
        c.rect(...a, w, h);
        c.clip();
        c.fillStyle = '#06101cb8';
        c.fillRect(...a, w, h);
        lines.forEach((s, i) =>
          label(
            s,
            a[0] + w / 2,
            a[1] + (h - lines.length * size * 1.2) / 2 + (i * 1.2 + 0.92) * size,
            color,
            size,
          ),
        );
        c.restore();
        return;
      }
      if (tool === 'freehand') {
        c.save();
        c.beginPath();
        c.lineCap = c.lineJoin = 'round';
        c.moveTo(...n.points[0]);
        for (let i = 1; i < n.points.length; i++) c.lineTo(...n.points[i]);
        if (n.points.length === 1) c.lineTo(...n.points[0]);
        if (highlighted) {
          c.lineWidth = 9;
          c.strokeStyle = '#ffffff66';
          c.stroke();
        }
        c.lineWidth = 5;
        c.strokeStyle = color;
        c.stroke();
        c.restore();
        return;
      }
      if (tool === 'circle') {
        c.beginPath();
        c.arc(...a, Math.hypot(a[0] - b[0], a[1] - b[1]), 0, Math.PI * 2);
        c.strokeStyle = color;
        c.lineWidth = 6;
        c.stroke();
        c.fillStyle = color + '28';
        c.fill();
        return;
      }
      line(a, b, color, 6);
      const theta = Math.atan2(a[1] - b[1], a[0] - b[0]);
      for (const k of [-0.5, 0.5])
        line(b, [b[0] + 24 * Math.cos(theta + k), b[1] + 24 * Math.sin(theta + k)], color, 6);
    }
    function draw({
      tick,
      round,
      me,
      layer,
      points,
      marks = [],
      focus,
      trade,
      duel,
      showOthers,
      precise,
      mask = false,
      isolate,
      effects = [],
      pulse = 0,
      path = [],
      selected,
    }) {
      c.fillStyle = '#0c131d';
      c.fillRect(0, 0, 1024, 1024);
      if (map[layer]) {
        c.globalAlpha = 0.77;
        c.drawImage(map[layer], 0, 0, 1024, 1024);
        c.globalAlpha = 1;
      } else label(translate("Relative view"), 512, 100);
      for (let j = 0; j <= 1024; j += 64) {
        line([j, 0], [j, 1024], '#acd2ef12', 1);
        line([0, j], [1024, j], '#acd2ef12', 1);
      }
      const on = (p) => p && G.floor(map, p.z) === layer;
      let hits = [];
      if (points) {
        for (const pt of points) {
          if (!on(pt)) continue;
          const [x, y] = proj(pt),
            color = pt.color;
          const g = c.createRadialGradient(x, y, 0, x, y, pt.soft ? 26 : 44);
          g.addColorStop(0, color + (pt.soft ? '24' : '99'));
          g.addColorStop(1, color + '00');
          c.fillStyle = g;
          c.fillRect(x - 44, y - 44, 88, 88);
          if (!pt.soft) circle(x, y, 6, color, true);
          hits.push({ x, y, pt });
        }
      } else {
        if (isolate) {
          const start = sample(m, isolate.id, isolate.start);
          if (on(start)) circle(...proj(start), 10, '#ffc34a', true);
          if (path.length > 1) {
            c.save();
            c.lineJoin = c.lineCap = 'round';
            c.beginPath();
            let visible = false;
            for (const p of path) {
              if (on(p)) {
                if (visible) c.lineTo(...proj(p));
                else c.moveTo(...proj(p));
                visible = true;
              } else visible = false;
            }
            c.lineWidth = 11;
            c.strokeStyle = '#181307';
            c.stroke();
            c.lineWidth = 6;
            c.strokeStyle = '#ffda54';
            c.stroke();
            c.restore();
            const current = path.findLast((p) => p.time <= tick);
            if (on(current) && tick <= isolate.tick) circle(...proj(current), 8, '#ffb438', true);
          }
          if (on(isolate.effect)) {
            const p = proj(isolate.effect);
            const radius = { smokegrenade: 144, inferno: 160, hegrenade: 175 }[isolate.kind];
            circle(...p, radius ? radius / map.scale : 21, '#ffd76845', true);
            circle(...p, 6, '#ffe273');
          }
        }
        for (const e of isolate ? [] : m.effects) {
          if (
            !on(e) ||
            e.tick < round.start ||
            tick < e.tick ||
            tick - e.tick > m.tr * (e.kind === 'smokegrenade' ? 16 : 2)
          )
            continue;
          circle(
            ...proj(e),
            e.kind === 'smokegrenade' ? 36 : 18,
            e.kind === 'smokegrenade' ? '#dce4ef88' : '#ffb354bb',
          );
        }
        if (round.plant && tick >= round.plant) {
          const e = m.plants.find((e) => e.tick === round.plant),
            p = sample(m, e?.user_steamid, round.plant);
          if (on(p)) label('C4', ...proj(p), '#ff655b', 26);
        }
        // Keep labels and player markers legible independently of the map zoom.
        const factor = Math.max(1, c.getTransform().a ** 0.8);
        const markerPoint = p => proj(p).map(v => v * factor);
        c.save();
        c.scale(1 / factor, 1 / factor);
        for (const e of m.deaths) {
          if (duel && !showOthers && e.victim !== me && e.victim !== duel.enemy) continue;
          if (e.tick < round.start || tick < e.tick || tick - e.tick > 2 * m.tr) continue;
          const p = sample(m, e.victim, e.tick - 1);
          if (on(p)) {
            const [x,y] = markerPoint(p);
            label('×', x, y, '#ff7979', 36);
            if (trade && [trade.victim, trade.killer].includes(e.victim))
              label(m.players.find(p => p.steamid === e.victim)?.name ?? '', x, y + 20, '#ffd2cd', 19);
          }
        }
        const tags = [],
          blinded = new Map(),
          damage = [];
        for (const u of effects) {
          if (tick < u.tick || u.ambiguous) continue;
          for (const blind of u.blinds || []) {
            const remaining = blind.duration - (tick - u.tick) / m.tr;
            if (remaining > (blinded.get(blind.id)?.remaining ?? 0))
              blinded.set(blind.id, { remaining, total: blind.duration });
          }
          if (u.kind === 'hegrenade' && tick - u.tick <= 1.5 * m.tr) {
            for (const h of u.hits || []) {
              const pos = sample(m, h.victim, u.tick - 1) ?? sample(m, h.victim, u.tick - m.step);
              if (h.hpDamage > 0 && on(pos))
                damage.push({
                  p: markerPoint(pos),
                  hp: h.hpDamage,
                  rise: Math.max(pulse, Math.min(1, (tick - u.tick) / (0.65 * m.tr))),
                });
            }
          }
        }
        for (const p of m.players) {
          if (duel && !showOthers && p.steamid !== me && p.steamid !== duel.enemy) continue;
          const track = precise?.tracks.get(p.steamid);
          const exact = track && tick >= precise.start && tick <= precise.end
            ? G.sample(track, Math.round(tick) - precise.start) : null;
          const base = sample(m, p.steamid, tick);
          const a = exact ? { ...base, ...exact } : base;
          if (!a || round.trades.some((e) => e.victim === p.steamid && tick >= e.tick)) continue;
          if (!on(a)) {
            if (duel && (p.steamid === me || p.steamid === duel.enemy)) {
              const [x,y] = markerPoint(a);
              circle(x,y,13,colors[a.team]);
              label(layer === 'upper' ? '↓' : '↑',x,y+6,'#fff',18);
              tags.push({ x, y, id:p.steamid, name:p.name });
            }
            continue;
          }
          const b = sample(m, p.steamid, tick + m.step);
          if (!exact && b && Math.hypot(b.x - a.x, b.y - a.y) < 150)
            for (const k of ['x', 'y']) a[k] += ((b[k] - a[k]) * (tick % m.step)) / m.step;
          const [x, y] = markerPoint(a),
            color = colors[a.team],
            r = (a.yaw * Math.PI) / 180;
          let last = [x, y];
          for (let t = tick - m.step; t >= Math.max(round.start, tick - m.tr * 2); t -= m.step) {
            const s = sample(m, p.steamid, t);
            if (!on(s)) break;
            const prev = markerPoint(s);
            line(prev, last, color + '88', 5);
            last = prev;
          }
          if (duel && (p.steamid === me || p.steamid === duel.enemy)) {
            c.save();
            c.setLineDash([5,4]);
            let next = [x,y];
            for (let time = tick + m.step; time <= duel.endTick; time += m.step) {
              const future = sample(m,p.steamid,time);
              if (!on(future) || round.trades.some(e => e.victim === p.steamid && time >= e.tick)) break;
              const to = markerPoint(future);
              line(next,to,color+'aa',2);
              next = to;
            }
            c.restore();
          }
          if (p.steamid === focus) {
            c.beginPath();
            c.moveTo(x, y);
            c.arc(x, y, 95, -r - 0.48, -r + 0.48);
            c.closePath();
            c.fillStyle = color + '42';
            c.fill();
          }
          line([x, y], [x + 31 * Math.cos(r), y - 31 * Math.sin(r)], color, 6);
          const blind = blinded.get(p.steamid);
          if (trade && Math.abs(tick - trade.tick) <= (2 + (trade.delay || 0) / 1000) * m.tr &&
              [trade.victim, trade.killer, trade.trader].includes(p.steamid)) {
            c.beginPath();
            c.arc(x, y, 21, 0, Math.PI * 2);
            c.lineWidth = 3;
            c.strokeStyle = p.steamid === trade.killer ? '#ff7979' : p.steamid === trade.trader ? '#54eec7' : '#ffe06e';
            c.stroke();
          }
          circle(x, y, 13, color, p.steamid === me || p.steamid === focus);
          if (blind) {
            circle(x, y, 16, '#ffffff');
            c.beginPath();
            c.arc(x, y, 21, -Math.PI / 2, (Math.PI * 2 * blind.remaining) / blind.total - Math.PI / 2);
            c.lineWidth = 6;
            c.strokeStyle = '#ffcc45';
            c.stroke();
            c.fillStyle = '#192334';
            c.beginPath();
            for (const [dx, dy] of [
              [-2, -12],
              [-9, 2],
              [-1, 2],
              [-4, 12],
              [10, -3],
              [2, -3],
              [6, -12],
            ])
              c.lineTo(x + dx, y + dy);
            c.fill();
          }
          tags.push({ x, y, id: p.steamid, name: p.name, blind });
          if (Number.isFinite(a.hp)) {
            line([x - 17, y + 21], [x + 17, y + 21], '#080e16', 6);
            line([x - 17, y + 21], [x - 17 + 0.34 * a.hp, y + 21], color, 4);
          }
        }
        // Keep names readable in stacked positions and at narrow ramps.
        // Reserve the entire rise so labels don't jump or overlap a damage marker.
        const placed = damage.flatMap(({ p: [x, y] }) =>
          [24, 50, 76].map((offset) => ({ x, y: y - offset, w: 46 })),
        );
        c.font = '700 20px Segoe UI';
        for (const tag of tags.sort((a, b) => Number(b.id === me) - Number(a.id === me))) {
          const text =
              tag.name.slice(0, 20) + (tag.blind ? ' · ' + tag.blind.remaining.toFixed(1) + ' s' : ''),
            w = c.measureText(text).width / 2 + 6;
          const x = Math.max(w, Math.min(1024 * factor - w, tag.x));
          const y =
            [-25, 46, -55, 76, -88, 110, -120, 140, -152, 170, -184]
              .map((d) => tag.y + d)
              .find(
                (v) =>
                  v > 24 &&
                  v < 984 * factor &&
                  !placed.some((a) => Math.abs(x - a.x) < a.w + w && Math.abs(v - a.y) < 25) &&
                  !tags.some((a) => Math.abs(x - a.x) < w + 14 && Math.abs(v - 7 - a.y) < 25),
              ) ?? tag.y - 25;
          if (Math.abs(y - tag.y) > 46) line([tag.x, tag.y], [x, y - 6], '#f4faff7a', 2);
          label(text, x, y, tag.blind ? '#ffe376' : tag.id === me ? '#dcff9e' : '#f7faff', 20);
          placed.push({ x, y, w });
        }
        for (const {
          p: [x, y],
          hp,
          rise,
        } of damage)
          label('−' + hp, Math.max(45, Math.min(1024 * factor - 49, x)), Math.max(32, y - 23 - 44 * rise), '#ff9586', 33);
        c.restore();
        canvas.dataset.players = tags.length;
        canvas.dataset.tick = Math.round(tick);
        if (!mask) {
          const s = round.steps.filter((e) => e.tick <= tick).at(-1);
          const team = round.roster.find((p) => p.id === me)?.team;
          if (s)
            label(
              team === 3
                ? 'CT  ' + s.ct + '    /    ' + s.t + '  T'
                : 'T  ' + s.t + '    /    ' + s.ct + '  CT',
              512,
              44,
            );
        }
      }
      marks.forEach(n => mark(n, n === selected));
      if (selected && marks.includes(selected)) {
        if (selected.tool === 'note') {
          const { a, b } = MarkEditor.bounds(selected);
          c.save();
          c.strokeStyle = selected.color;
          c.lineWidth = 3;
          c.setLineDash([8, 5]);
          c.strokeRect(...a, b[0] - a[0], b[1] - a[1]);
          c.restore();
        }
        for (const v of MarkEditor.corners(selected)) circle(...v, 10, selected.color, true);
      }
      const mapName = m.meta.map.replace('de_', '').toUpperCase();
      if (logo?.naturalWidth) {
        c.save();
        c.fillStyle = '#0b0e14e6';
        c.fillRect(12, 961, 206, 50);
        c.drawImage(logo, 25, 973, 180, 26);
        c.restore();
        label(mapName, 295, 994, '#ffcb71', 21);
      } else {
        label('DuelLens    /    ' + mapName, 160, 994, '#ffcb71', 21);
      }
      if (!points) label('R' + round.n + '    +' + ((tick - round.start) / m.tr).toFixed(1) + ' s', 907, 994);
      return hits;
    }
    return { draw, mark, project: proj };
  }
  async function clip(canvas, start, end, tr, frame, signal) {
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!type) throw Error('WebM');
    const stream = canvas.captureStream(30),
      chunks = [];
    try {
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4500000 });
      const done = new Promise((res, rej) => {
        rec.onstop = res;
        rec.onerror = rej;
      });
      rec.ondataavailable = (e) => chunks.push(e.data);
      frame(start);
      rec.start();
      const t = performance.now();
      while (!signal.aborted) {
        const tick = start + ((performance.now() - t) * tr) / 1000;
        frame(Math.min(tick, end));
        if (tick >= end) break;
        await new Promise((resolve) => setTimeout(resolve, 32));
      }
      if (rec.state !== 'inactive') rec.stop();
      await done;
      if (!signal.aborted) return new Uint8Array(await new Blob(chunks, { type }).arrayBuffer());
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }
  return { create, clip };
})();
