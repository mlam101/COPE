'use strict';

// Rates use opportunity counts, not averages of per-demo percentages.
const GoalMetrics = (() => {
  const groups = ['Movement', 'Aim', 'Duels', 'Team play', 'Utility'];
  const decided = d => ['won', 'lost'].includes(d.outcome) ? d.outcome === 'won' : null;
  const metrics = {
    first: [0, 'First shot within limit', 'Check your speed just before the first shot.', d => d.speed],
    brake: [0, 'Braking before firing', 'From movement, slow down before shooting. Standing starts are excluded.',
      d => ['moving','braked','counter-strafed','braked-mixed'].includes(d.move) ? d.move !== 'moving' : null],
    counter: [0, 'Counter-strafing', 'Check opposite inputs when braking. Only measurable stops count.',
      d => ['braked','counter-strafed','braked-mixed'].includes(d.move) ? d.move !== 'braked' : null],
    accuracy: [1, 'Duel accuracy', 'Compare your bursts. Each shot that hits counts once.', d => [d.hits, d.shots]],
    angle: [1, 'Median aim error', 'Check your crosshair placement at the first shot.', d => d.angle, '°'],
    head: [1, 'Head hits', 'Keep the crosshair at head height. Measured as a share of hits.', d => [d.heads, d.hits]],
    win: [2, 'Duels won', 'Review the losses. Only wins and losses count.', decided],
    opening: [2, 'Opening duels won', 'Check cover before first contact. Only decided openings count.', d => d.opening ? decided(d) : null],
    delay: [2, 'Median time to first damage', 'Measured from contact, only when damage was dealt.', d => d.delay, 'ms'],
    trade: [3, 'Nearby teammates traded', 'After an ally dies within 800 units, eliminate their killer within 5 seconds.', e => e.trade],
    isolated: [3, 'Isolated deaths', 'Stay within 800 units of a teammate. Last-player situations are excluded.', e => e.isolated, '%', true],
    convert: [3, 'Team advantage converted', 'Win the round after your team first gains a numerical advantage.', e => e.convert],
    flash: [4, 'Flashes blinding an enemy', 'Aim for at least one opponent per measurable flash. Some effects are estimated.', e => e.flashHit],
    damage: [4, 'Damage per HE or fire grenade', 'Average enemy HP removed per observed explosion or fire, including zero damage.', e => e.grenade, 'HP'],
    use: [4, 'Used utility before dying', 'Avoid dying with unused grenades. Count only deaths with a throw or a grenade left.', e => e.used],
  };
  const ids = Object.keys(metrics);
  function spec(id) {
    const [group, title, tip, measure, unit = '%', lower = unit === 'ms' || unit === '°'] = metrics[id];
    return { group, title, tip, measure, unit, lower, digits: unit === '°' || unit === 'HP' ? 1 : 0 };
  }

  // Keep the replay tick and round so a goal can lead back to its evidence.
  function events(m, review) {
    const out = {};
    for (const r of m.rounds) {
      const throws = r.utilityThrows ?? review.throwsFor(m, r, false);
      const teams = new Map(r.roster.map(p => [p.id, p.team]));
      for (const { id, team: side } of r.roster) {
        const list = out[id] ??= [];
        const add = (t, fields) => list.push({ r: r.n, t, side, ...fields });
        for (const e of r.trades) {
          if (e.near.includes(id)) add(e.tick, { trade: e.trader === id, victim: e.victim });
          if (e.victim === id) {
            const remaining = r.steps.findLast(s => s.tick <= e.tick);
            if (e.known && (side === 2 ? remaining?.t : remaining?.ct) > 0)
              add(e.tick, { isolated: !e.near.length, victim: id });
            const unused = r.unused?.find(p => p.id === id)?.items;
            if (unused && (unused.length || throws.some(u => u.id === id && u.start <= e.tick)))
              add(e.tick, { used: !unused.length, victim: id });
          }
        }
        const lead = r.advantage.find(a => side === 2 ? a.t > a.ct : a.ct > a.t);
        if (lead) add(lead.tick, { convert: r.result === side });
        throws.forEach((u, index) => {
          if (u.id !== id || !u.effect) return;
          const enemy = id => teams.has(id) && teams.get(id) !== side;
          if (u.kind === 'flashbang' && u.blinds && u.blinds.every(b => teams.has(b.id)))
            add(u.tick, { flashHit: u.blinds.some(b => enemy(b.id)), index });
          if (['inferno','hegrenade'].includes(u.kind) && !u.ambiguous) {
            const hits = u.hits ?? [];
            if (hits.every(h => teams.has(h.victim)))
              add(u.tick, { grenade: hits.reduce((n,h) => n + (enemy(h.victim) ? h.hpDamage ?? h.dmg : 0), 0), index });
          }
        });
      }
    }
    return out;
  }

  const round = (n, digits) => Number(n.toFixed(digits));
  function summarize(history, config) {
    const { metric, map, side, weapon } = config;
    const { group, measure, unit, digits } = spec(metric);
    const demos = [];
    for (const h of history) {
      if (map && map !== h.map) continue;
      const items = [];
      for (const d of (group < 3 ? h.duels : h.events) ?? []) {
        if ((side && +side !== d.side) || (weapon && d.weapon !== weapon)) continue;
        const value = measure(d);
        const [score, count] = Array.isArray(value) ? value : [typeof value === 'boolean' ? +value : value, 1];
        if (!Number.isFinite(score) || !(count > 0)) continue;
        items.push({ h, d, score, count });
      }
      if (items.length) demos.push({ key: h.key, items });
    }
    function aggregate(rows) {
      const items = rows.flatMap(r => r.items);
      const count = items.reduce((a,b) => a + b.count, 0);
      const score = items.reduce((a,b) => a + b.score, 0);
      let value = count ? score / count * (unit === '%' ? 100 : 1) : null;
      if (count && ['ms','°'].includes(unit)) {
        const values = items.map(i => i.score).sort((a,b) => a-b);
        const mid = Math.floor(values.length / 2);
        value = (values[mid] + values[(values.length - 1) >> 1]) / 2;
      }
      return { value: value == null ? null : round(value, digits), score, count, items, keys: rows.map(r => r.key) };
    }
    const recentDemos = demos.slice(-5);
    const recent = aggregate(recentDemos);
    recent.byDemo = recentDemos.map(d => {
      const { count, value } = aggregate([d]);
      return { count, value };
    });
    const previous = aggregate(demos.slice(-10, -5));
    const seen = new Set(config.seen);
    if (config.pendingFiles?.length) {
      for (const h of history) if (config.pendingFiles.includes(h.file)) seen.add(h.key);
    }
    const tracked = aggregate(config.seen ? demos.filter(h => !seen.has(h.key)).slice(0, config.n) : demos.slice(-config.n));
    return { recent, previous, tracked };
  }

  // Target a small part of the player's own remaining margin. Sparse samples
  // get a smaller step. A recent drop only increases it within a fixed cap.
  function suggest(metric, recent, previous) {
    const { unit, lower, digits } = spec(metric);
    const v = recent.value;
    if (v == null) return null;
    const limited = recent.keys.length < 3 || recent.count < 30;
    const gap = previous.count >= 30 && previous.keys.length >= 3
      ? Math.max(0, (previous.value - v) * (lower ? -1 : 1)) : 0;
    const margin = unit === '%' ? (lower ? v : 100 - v) : v;
    const step = digits ? 0.1 : 1;
    if ((lower || unit === '%') && margin <= step) return v;
    // Do not turn a single tick or a tenth of a degree into a huge relative gain.
    if (unit === 'ms' && v <= 16 || unit === '°' && v < .8 || unit === 'HP' && v < .8) return v;
    let change;
    if (unit === '%') {
      change = Math.min(limited ? 1 : 3, margin / 4, Math.max(Math.min(2, margin * .06), gap / 2));
      if (!lower) change = Math.min(change, Math.max(1, v * .1));
    } else {
      const cap = unit === 'ms' ? 25 : unit === '°' ? 0.4 : 2;
      change = Math.min(cap, v * (limited ? .025 : .07), Math.max(v * .04, gap / 2));
    }
    return round(v + (lower ? -1 : 1) * Math.max(step, change), digits);
  }
  function evaluate(history, config) {
    const { recent, previous, tracked } = summarize(history, config);
    const { lower, unit } = spec(config.metric);
    const target = config.target ?? suggest(config.metric, recent, previous);
    const basis = config.seen && !tracked.count && config.baseline
      ? summarize(history.filter(h => config.baseline.includes(h.key)), config).recent
      : config.seen || config.legacy ? tracked : recent;
    const misses = basis.items.filter(({ score, count }) => {
      const v = score / count * (unit === '%' ? 100 : 1);
      return lower ? v > target : v < target;
    });
    const achieved = tracked.value != null && (lower ? tracked.value <= target : tracked.value >= target);
    return { ...config, recent, previous, tracked, target, misses, achieved };
  }
  function recommend(history, active) {
    const candidates = [];
    const sides = ['', '3', '2'];
    for (const metric of ids) {
      const { group, lower, unit } = spec(metric);
      if (active.some(g => g.metric === metric)) continue;
      for (const side of sides) {
        const g = evaluate(history, { metric, side, n: 5 });
        const { recent, previous, target } = g;
        if (recent.count < (side ? 30 : 8) || target === recent.value || !g.misses.length) continue;
        const reliable = recent.count >= 30 && recent.keys.length >= 3;
        const comparable = reliable && previous.count >= 30 && previous.keys.length >= 3;
        const drop = comparable ? (previous.value - recent.value) * (lower ? -1 : 1) : 0;
        if (side && drop <= 0) continue;
        const relative = drop / (unit === '%' ? 100 : Math.max(1, recent.value, previous.value) * 3);
        // Weight a player's own repeatable range. Discount outliers from small
        // samples and cap the effect of any single exceptionally good demo.
        const usable = recent.byDemo.filter(d => d.count >= 5);
        const scale = unit === '%' ? 100 : Math.max(1, recent.value) * 3;
        const spread = usable.reduce((sum,d) => {
          const improvement = (d.value - recent.value) * (lower ? -1 : 1);
          return sum + Math.max(0, Math.min(.25, improvement/scale)) * d.count / (d.count + 12);
        }, 0) / Math.max(1,usable.length);
        const reliability = Math.min(1, recent.count / 30) * Math.min(1, recent.keys.length / 3);
        const score = reliability * (.08 + spread) + Math.max(0, relative) * .6 - (side ? .04 : 0);
        candidates.push({ ...g, score, group });
      }
    }
    const selected = [];
    for (const g of candidates.sort((a,b) => b.score - a.score)) {
      if (!selected.some(s => s.group === g.group)) selected.push(g);
      if (selected.length === 3) break;
    }
    // A short first recording can still support one provisional process goal.
    if (!selected.length && !active.length) {
      for (const metric of ['first', 'angle', 'win']) {
        const g = evaluate(history, { metric, n: 5 });
        if (g.recent.count && g.target !== g.recent.value && g.misses.length) return [g];
      }
    }
    return selected;
  }
  return { groups, ids, spec, events, evaluate, recommend, suggest };
})();
if (typeof module !== 'undefined') module.exports = GoalMetrics;
