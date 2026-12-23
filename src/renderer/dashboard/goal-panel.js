'use strict';
/* global GoalMetrics, Messages, F, Pool, api */
const GoalPanel = (() => {
  const G = GoalMetrics;
  const t = Messages.local;
  const esc = F.esc;
  const keyFor = player => 'coach.goals.' + player;
  const defaultScope = { metric: 'first', n: 5, side: '', weapon: '', map: '' };
  const failed = new Set();
  const preparing = new Map();
  const phases = { read: 'Reading demo', team: 'Teams and utility', shots: 'Shots and movement', combine: 'Updating the index' };
  function showPreparation() {
    const info = document.getElementById('goalPreparation');
    if (!info) return;
    info.textContent = [...preparing.values()].map(({ map, stage }) =>
      map.replace(/^de_/, '') + ' · ' + t(phases[stage])).join('　 /　 ');
  }
  api.on('review:goals', ({key, stage}) => {
    const job = preparing.get(key);
    if (!job || !Object.hasOwn(phases,stage)) return;
    job.stage = stage;
    showPreparation();
  });
  function load(player) {
    try {
      const items = JSON.parse(localStorage.getItem(keyFor(player))) || [];
      return items.map(g => g.metric ? g : {
        ...defaultScope, metric: ['first','win','delay'][g.k], target: g.target, n: g.n, legacy: true,
      }).filter(g => G.ids.includes(g.metric));
    } catch { return []; }
  }
  function fmt(value, unit) {
    if (value == null) return '—';
    return value.toLocaleString(document.documentElement.lang) + (unit === '°' ? unit : ' ' + t(unit));
  }
  const action = (name, text, main = false, extra = '') =>
    `<button type="button" class="btn ${main ? 'primary' : ''}" data-action="${name}" ${extra}>${esc(text)}</button>`;
  function scope(g) {
    return [t(G.groups[G.spec(g.metric).group]), g.side === '3' ? 'CT' : g.side === '2' ? 'T' : '',
      g.map?.replace(/^de_/, ''), g.weapon && F.weapon(g.weapon)].filter(Boolean).map(esc).join(' · ');
  }
  function sample(s, unit) {
    return (unit === '%' ? s.score + ' / ' : '') + s.count + ' ' + t(s.count === 1 ? "observation" : "observations") +
      ' · ' + s.keys.length + t(s.keys.length === 1 ? " demo" : " demos");
  }
  function bars(old, recent, unit, tracked) {
    const max = unit === '%' ? 100 : Math.max(old, recent, 1);
    const bar = (label, v) => `<div class="goalBar">${t(label)}<i><b style="width:${v / max * 100}%"></b></i>${fmt(v,unit)}</div>`;
    return '<div>' + (old != null ? bar(tracked ? 'Starting point' : 'Previous demos', old) : '') +
      bar(tracked ? 'Tracking' : 'Recent demos', recent) + '</div>';
  }
  function card(g, index, active) {
    const { group, title, tip, lower, unit } = G.spec(g.metric);
    const { recent, previous, tracked, target } = g;
    const base = active ? g.legacy ? tracked.value : g.base : recent.value;
    const count = tracked.keys.length;
    const complete = count >= g.n && tracked.count >= 8;
    const state = !count ? 'Waiting for new demos' : count < g.n ? 'In progress' :
      !complete ? 'Small sample' : g.achieved ? 'Goal reached' : 'Goal missed';
    const compare = previous.keys.length === 5 && recent.keys.length === 5;
    const evidence = active ? tracked : recent;
    const warning = evidence.keys.length < 3 || evidence.count < 30;
    return `<article data-group="${group}" data-goal="${index}" data-tracked="${active}">
      <div><small>${scope(g)}</small><h3>${t(title)}</h3></div>
      <div><div class="goalValue">${fmt(base,unit)} <span>→</span> <b>${lower ? '≤' : '≥'} ${fmt(target,unit)}</b></div>
      <p>${active ? t(g.legacy ? 'Rolling goal' : state) + ' · ' + count + ' / ' + g.n + t(" demos") : sample(recent,unit)}</p></div>
      <div class="goalEvidence">${active && !count ? '<p>' + t("Your starting point stays fixed. Only new included demos with measurements count.") + '</p>'
        : bars(active ? g.legacy ? null : base : compare ? previous.value : null, evidence.value, unit, active)}
      ${active && count ? '<p>' + sample(tracked,unit) + '</p>' : ''}
      ${warning && evidence.count ? '<small class="goalCaution">' + t("Limited data · provisional estimate") + '</small>' : ''}
      <p>${t(tip)}</p></div>
      <div class="goalActions">
        ${g.misses.length ? action('review', t("Review examples") + ' · ' + g.misses.length + ' →') : ''}
        ${action('sources', t("Show demos"))}
      </div>
      <div class="goalActions">
        ${active && count >= g.n && !g.legacy ? action('restart',t("New cycle")) : ''}
        ${active ? action('remove', t("Remove")) + action('edit', t("Adjust"),true) :
          action('edit',t("Adjust")) + action('adopt',t("Adopt") + ' · ' + g.n + t(" demos"),true)}
      </div>
    </article>`;
  }
  function layout(history, player) {
    const saved = load(player);
    const active = saved.map(g => G.evaluate(history,g));
    const ideas = G.recommend(history,saved);
    const cards = [...active, ...ideas];
    const pending = history.filter(h => !h.events);
    const missing = pending.filter(h => failed.has(h.key));
    const complete = history.length - pending.length;
    const section = (name,list,offset) => `<section><h3>${t(name)}</h3><div class="goalGrid ${list === active ? 'goalTracking' : ''}">${list.map((g,i) =>
      card(g, i + offset, list === active)).join('')}</div></section>`;
    const html = `<div id="goalPanel">
      <div class="goalActions"><p>${t("Personal suggestions use up to five recent demos in index order.")}</p>
      ${action('new', t("Create a goal"),true,history.length ? '' : 'disabled')}</div>
      ${pending.length ? `<div class="goalActions" role="status">${t("Detailed statistics")} · ${complete} / ${history.length}
        <progress value="${complete}" max="${history.length}"></progress>
        ${missing.length ? action('retry',t("Retry") + ' · ' + missing.length) : t("Preparing in the background…")}<span id="goalPreparation"></span></div>` : ''}
      ${active.length ? section('My goals',active,0) : ''}
      ${ideas.length ? section('Suggested practice',ideas,active.length) : '<p>' + t("No further reliable suggestions. Add demos or create your own goal.") + '</p>'}
      <details><summary>${t("How targets work")}</summary><p>${t("Each step uses your recent results and the remaining room for improvement. With enough data, a drop from the previous five demos can increase the step. Rate targets rise by at most three points, or one with limited data.")}</p>
      <p>${t("New goals track the first matching demos added after adoption. Existing rolling goals still use the latest demos. You can adjust the target and duration.")}</p></details>
      <dialog id="goalDialog" aria-labelledby="goalTitle"></dialog>
    </div>`;
    return { html, saved, cards, pending };
  }
  function mount(panel, history, player, state, refresh, replay) {
    const { saved, cards, pending } = state;
    const modal = panel.querySelector('dialog');
    function write(next) {
      try { localStorage.setItem(keyFor(player), JSON.stringify(next)); }
      catch {
        Experience.ask("Local storage full", "The goal could not be saved. Free some space and try again.");
        return;
      }
      modal.close();
      refresh();
    }
    function commit(draft, index, restart = false) {
      const { metric, n, map = '', side = '', weapon = '', target } = draft;
      if (!restart && index < saved.length) {
        const next = saved.slice();
        next[index] = { ...saved[index], target, n };
        return write(next);
      }
      const { recent } = G.evaluate(history,draft);
      const seen = [...new Set(Pool.sources().map(h => h.key).filter(Boolean))];
      const pendingFiles = Pool.sources().filter(h => !h.key).map(h => h.file);
      const goal = { metric, n, map, side, weapon, target, base: recent.value, seen, pendingFiles, baseline: recent.keys };
      write([goal, ...saved.filter((_,i)=>i!==index)]);
    }
    function show(title, body) {
      modal.innerHTML = `<div class="goalActions"><h2 id="goalTitle">${esc(title)}</h2>${action('close',t("Close"))}</div>` + body;
      if (!modal.open) modal.showModal();
    }
    function editor(draft, index, custom = false) {
      const editing = index < saved.length;
      const { metric } = draft;
      const { group, title, unit, lower, digits, tip } = G.spec(metric);
      const g = G.evaluate(history, draft);
      const pills = (key, options) => '<div class="rvPills">' + options.map(([v,label]) =>
        action('set', label, false, `data-field="${key}" value="${esc(v)}" aria-pressed="${key === 'category' ? group === v : draft[key] === v}"`)).join('') + '</div>';
      const options = custom ? pills('category',G.groups.map((name,i)=>[i,t(name)])) +
        pills('metric',G.ids.filter(k => G.spec(k).group === group).map(k=>[k,t(G.spec(k).title)])) +
        pills('side',[['','CT + T'], ['3','CT'], ['2','T']]) +
        pills('map',[['',t("All maps")], ...[...new Set(history.map(h=>h.map))].filter(Boolean).sort().map(m=>[m,m.replace(/^de_/,'')])]) +
        (group < 3 ? pills('weapon',[['',t("All equipment")], ...[...new Set(history.flatMap(h=>h.duels.map(d=>d.weapon)))].filter(Boolean).sort().map(w=>[w,F.weapon(w)])]) : '') : '';
      const disabled = !editing && g.recent.value == null;
      show(t(custom ? "Create a goal" : "Adjust"), `
        ${options}
        <h3>${t(title)} · ${scope(g)}</h3><p>${t(tip)}</p>
        <p>${disabled ? t("No observations yet for this selection.") :
          t("Recent demos") + ' · ' + fmt(g.recent.value,unit) + ' · ' + sample(g.recent,unit)}</p>
        ${!disabled && !editing && (g.recent.count < 30 || g.recent.keys.length < 3)
          ? '<p class="goalCaution">' + t("Limited data · provisional estimate") + '</p>' : ''}
        <form><label for="rvTarget">${t(lower ? "At most" : "At least")} (${t(unit)})</label>
        <div class="rvPills">${action('minus','−')}<input id="rvTarget" required type="number" step="${digits ? .1 : 1}" min="0"
          max="${unit === '%' ? 100 : unit === '°' ? 180 : unit === 'ms' ? 60000 : 1000}" value="${g.target ?? ''}">${action('plus','＋')}</div>
        <p>${t(draft.legacy ? "Recent demos" : "New demos to track")}</p>
        ${pills('n',[3,5,10,20].map(n=>[n,n+t(" demos")]))}
        <button id="rvGoal" class="btn primary" ${disabled?'disabled':''}>${t(editing ? "Save" : "Adopt")}</button></form>`);
      const input = modal.querySelector('input');
      modal.querySelector('form').onsubmit = e => {
        e.preventDefault();
        commit({ ...draft, target: input.valueAsNumber },index);
      };
      for (const b of modal.querySelectorAll('[data-field]')) b.onclick = () => {
        const field = b.dataset.field;
        if (field === 'n') {
          draft.n = +b.value;
          for (const x of modal.querySelectorAll('[data-field=n]')) x.setAttribute('aria-pressed',String(x === b));
          return;
        }
        const next = { ...draft, [field]:b.value, target: undefined };
        if (field === 'category') {
          next.metric = G.ids.find(k => G.spec(k).group === +b.value);
          next.weapon = '';
        }
        editor(next,index,custom);
      };
    }
    let examples = [], removal, restartIndex;
    function inspect(g) {
      examples = [...g.misses].reverse();
      show(t(G.spec(g.metric).title), `<p>${t(G.spec(g.metric).tip)}</p>
        <div class="goalExamples">${examples.map(({h,d,score,count},i) =>
          action('replay', shortName(h) + ' · R' + d.r + (d.id ? ' · #' + d.id + ' · ' + d.enemy : '') +
            ' · ' + fmt(Math.round(score/count * (G.spec(g.metric).unit === '%' ? 100 : 1)*10)/10,G.spec(g.metric).unit) +
            '  ▶', false, 'value="' + i + '"')).join('')}</div>`);
    }
    const shortName = h => h.file.split(/[\\/]/).pop().replace(/\.dem$/i,'');
    panel.onclick = e => {
      const button = e.target.closest('[data-action]');
      if (!button) return;
      const index = Number(button.closest('[data-goal]')?.dataset.goal);
      const g = cards[index];
      const input = modal.querySelector('input');
      switch (button.dataset.action) {
        case 'new': return editor({...defaultScope}, saved.length, true);
        case 'restart':
          restartIndex = index;
          return show(t("New cycle"), '<p>' + t("Replace this cycle and use your recent results as a new starting point?") + '</p>' +
            action('renew',t("New cycle"),true));
        case 'renew': {
          const prior = cards[restartIndex];
          const target = G.suggest(prior.metric, prior.recent, prior.previous);
          return commit({...prior, target},restartIndex,true);
        }
        case 'adopt': return commit(g, index);
        case 'edit': return editor({ ...g },index);
        case 'minus': return input.stepDown();
        case 'plus': return input.stepUp();
        case 'close': return modal.close();
        case 'review': return inspect(g);
        case 'sources': {
          const keys = new Set([...(g.baseline ?? (g.legacy ? [] : g.recent.keys)), ...(index < saved.length ? g.tracked.keys : [])]);
          return show(t("Show demos"), history.filter(h=>keys.has(h.key)).map(h =>
            '<p>' + esc(shortName(h)) + ' · ' + t(index < saved.length && g.tracked.keys.includes(h.key) ? "Tracking" : "Starting point") + '</p>'
          ).join('') || t("No results"));
        }
        case 'remove':
          removal = index;
          return show(t(G.spec(g.metric).title), '<p>' + t("Remove this goal from tracking?") + '</p>' + action('confirm',t("Remove"),true));
        case 'confirm': return write(saved.filter((_,i)=>i!==removal));
        case 'replay': {
          const {h,d} = examples[+button.value];
          modal.close();
          return replay(h,d);
        }
        case 'retry': failed.clear(); return refresh();
      }
    };
    // Prepare recent demos first. Never interrupt an open editor.
    const slots = Pool.sources().find(h => h.goalSlots)?.goalSlots ?? 1;
    const queue = pending.filter(h => !failed.has(h.key) && !preparing.has(h.key));
    function pump() {
      if (!panel.isConnected || (Pool.counts().todo && !Pool.counts().stopped)) return;
      while (queue.length && preparing.size < slots) {
        const { key } = queue.pop();
        if (preparing.has(key)) continue;
        const row = Pool.sources().find(h => h.key === key);
        if (!row?.enabled || row.state !== 'ready') continue;
        preparing.set(key, { map: row.map || '—', stage: 'read' });
        api.goalDetails(key).then(players => {
          if (!players) failed.add(key);
          else row.players = players;
        }).catch(() => failed.add(key)).finally(() => {
          preparing.delete(key);
          showPreparation();
          const open = document.querySelector('#goalDialog[open]');
          if (open) {
            open.addEventListener('close', refresh, { once:true });
            pump();
          } else refresh();
        });
      }
      showPreparation();
    }
    pump();
  }
  return { layout, mount };
})();
