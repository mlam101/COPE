'use strict';
/* global $, api, S, node, drawRecent, setOpening, reportOpen, showStatus, renderRecent, openSettings, opening */
window.Experience = (() => {
  const local = english => Messages.text(english, S.settings?.language || 'en');
  function ask(title, message, action) {
    const dialog = $('actionDialog');
    if (dialog.open) return Promise.resolve(false);
    $('actionTitle').textContent = local(title);
    $('actionMessage').textContent = local(message);
    $('actionCancel').textContent = local(action ? 'Cancel' : 'Close');
    $('actionAccept').hidden = !action;
    $('actionAccept').textContent = action ? local(action) : '';
    // Escape retains the last return value unless we reset it on every open.
    dialog.returnValue = 'cancel';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'accept'), {once:true});
    });
  }
  let previousLanguage, updateInfo;
  function apply(settings) {
    const {language = 'en', theme = 'midnight', accent = 'gold', fontScale = 1, animate = true, expert = false, autoUpdate = true} = settings;
    for (const [key,value] of Object.entries({theme,accent,fontScale,lang:language})) $(key).value = String(value);
    for (const [key,value] of Object.entries({animate,expert,autoUpdate})) $(key).checked = value;
    document.body.dataset.theme = theme;
    document.body.dataset.accent = accent;
    document.body.classList.toggle('basic',!expert);
    document.body.classList.toggle('still',!animate);
    document.documentElement.style.zoom = [1,1.1,1.25].includes(+fontScale) ? fontScale : 1;
    $('mode').setAttribute('aria-pressed',String(expert));
    $('mode').textContent = expert ? local("Simple view") : local("Expert mode");
    window.Locale?.use(language);
    if (previousLanguage !== language) {
      previousLanguage = language;
      drawRecent();
      hint.hidden = true;
      hint.textContent = '';
      if (progress) work(progress);
      else {
        $('workProgress').removeAttribute('aria-label');
        $('workStage').textContent = $('workEta').textContent = '';
      }
      if ($('health').open) diagnose();
      explain();
      if (updateInfo) release(updateInfo);
    }
  }
  for (const id of ['lang','theme','accent','fontScale','animate','expert','autoUpdate']) {
    $(id).onchange = e => api.setSettings({[id === 'lang' ? 'language' : id]:
      e.target.type === 'checkbox' ? e.target.checked : id === 'fontScale' ? +e.target.value : e.target.value});
  }
  $('mode').onclick = () => api.setSettings({expert:!S.settings?.expert});
  $('rescan').onclick = async () => {
    $('rescan').disabled = true;
    try {
      await renderRecent();
      $('resetSearch').click();
      const n = libraryRows.filter(x => x.discovered).length;
      showStatus(n + local(" files found outside your history."));
    } finally { $('rescan').disabled = false; }
  };
  document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());
  $('fromLink').onclick = () => { if (!opening) $('linkDialog').showModal(); };
  $('linkForm').onsubmit = async e => {
    e.preventDefault();
    if (opening) return;
    const url = $('address').value.trim();
    $('address').value = '';
    $('linkDialog').close();
    setOpening(true);
    try { reportOpen(await api.downloadDemo(url)); }
    catch { showStatus(local("Download interrupted."),{error:true}); }
    finally { setOpening(false); }
  };
  let choosing = false;
  $('entries').onclose = () => { if (choosing) api.chooseEntry(-1); choosing = false; };
  api.on('import:choices', choices => {
    choosing = true;
    $('entryList').replaceChildren(...choices.map((item,index) => {
      const button = node('button', item.name + ' · ' + (item.size/1048576).toFixed(1) + local(" MB"),'btn');
      button.onclick = () => { choosing = false; api.chooseEntry(index); $('entries').close(); };
      return button;
    }));
    $('entries').showModal();
  });
  function setMeter(bar, done, total) {
    if (total > 0) {
      bar.max = total;
      bar.value = done;
    } else bar.removeAttribute('value');
    bar.parentElement.style.setProperty('--fraction', Math.max(0, bar.position));
  }
  // Estimate the current stage from observed throughput only. Parsing has no measurable total.
  let progress, started, first, warm;
  const workBar = $('workBar');
  const workAnchor = document.createComment('import progress');
  workBar.before(workAnchor);
  function work(value) {
    if (value?.stage !== progress?.stage || value?.done < progress?.done) {
      started = Date.now(); first = value?.done || 0;
      warm = null;
    }
    // Keep the map and the selected row stationary when background work ends.
    if (value?.stage !== progress?.stage) {
      if (value?.stage === 'curves') $('timelineProgress').before(workBar);
      else if (progress?.stage === 'curves') workAnchor.after(workBar);
    }
    progress = value;
    workBar.hidden = !value;
    if (!value) return;
    const {stage,done,total} = value;
    $('cancelTransfer').hidden = !['extract','download'].includes(stage);
    const text = {extract:local("Extracting"),download:local("Downloading"),
      parse:local("Reading match"),curves:local("Player timelines")}[stage];
    const elapsed = (Date.now()-started)/1000;
    const suffix = stage === 'curves' ? done + '/' + total : total ? Math.floor(100*done/total) + ' %' :
      done ? (done/1048576).toFixed(1) + local(" MB") : '';
    $('workStage').textContent = text + '  ' + suffix;
    const bar = $('workProgress');
    bar.setAttribute('aria-label',text);
    setMeter(bar, done, total);
    // The first player pays for shared decoding. Sample subsequent players only.
    if (stage === 'curves' && done && !warm) warm = {time:Date.now(),done};
    const measured = warm ? done-warm.done : done-first;
    const seconds = warm ? (Date.now()-warm.time)/1000 : elapsed;
    const eta = total > done && measured > 0 && seconds > .7 && (!warm || measured >= 2)
      ? Math.ceil(seconds*(total-done)/measured) : 0;
    $('workEta').textContent = eta ? local("About ") + eta + ' s' : Math.floor(elapsed) + ' s';
  }
  setInterval(()=>{ if (progress) work(progress); },1000);
  $('cancelTransfer').onclick = () => api.cancelImport();
  api.on('import:progress',e => {
    if (!e && progress?.stage === 'parse') return;
    work(e);
  });
  api.on('status',e => {
    if (e.opening) work({stage:'parse',done:0,total:0});
    if (e.opening === false) work(null);
  });
  api.on('demo:loaded',()=>work(null));
  api.on('timeline:progress',p => {
    if (opening || progress && progress.stage !== 'curves') return;
    work(p && p.total && p.ready+p.failed < p.total && !p.error ?
      {stage:'curves',done:p.ready+p.failed,total:p.total} : null);
  });

  async function diagnose() {
    $('again').disabled = true;
    const target = $('checks');
    target.textContent = local("Running checks…");
    try {
      const c = await api.diagnostics();
      target.replaceChildren();
      const check = (ok,label,hint) => {
        const row = node('div',null,'check');
        row.append(node('b',ok?'✓':'•',ok?'pass':'warn'),node('strong',label),node('span',ok?local("Ready"):hint));
        target.append(row);
      };
      check(c.gameFound,'CS2',local("Check your Steam installation."));
      check(c.steam,'Steam', c.steam == null ? local("Unknown") : local("Open Steam."));
      check(c.configured,local("GSI configuration"),local("Reinstall GSI in Settings, then restart CS2."));
      check(c.receiver,local("Local receiver"),local("Close any other DuelLens windows."));
      check(c.loaded,local("Analysis"),local("Open a demo from Home."));
      check(c.connected,local("Replay mode"),c.phase !== 'idle' && c.phase ? local("Connecting…") :
        c.running ? local("Close CS2 and launch the replay from DuelLens.") :
        local("Launch replay mode in Duels."));
      check(c.live,local("Game data"),local("Wait for the map to load."));
      check(c.synced,local("Sync"),local("Check that CS2 is playing the same demo."));
      check(c.overlay,local("Overlay enabled"),local("Enable the overlay and focus CS2."));
    } catch { target.textContent = local("Diagnostics unavailable. Try again."); }
    finally { $('again').disabled = false; }
  }
  $('checkGame').onclick = () => { $('gameMenu').hidePopover(); $('health').showModal(); diagnose(); };
  $('again').onclick = diagnose;
  $('fix').onclick = () => { $('health').close(); openSettings(); };
  function release(info) {
    updateInfo = info;
    const { phase, portable, scheduled, next, notes } = info;
    const loading = phase === 'downloading';
    const locked = loading || phase === 'checking' || phase === 'disabled' || !!scheduled;
    const percent = loading ? Math.floor(info.bytes * 100 / info.total) : 0;
    const text = {
      disabled: local('No update channel configured for this build.'),
      checking: local('Checking…'),
      idle: local('Checks available.'),
      current: local('Up to date.'),
      error: local('Could not verify the update. Try again later.'),
      available: local('Portable update available.'),
      downloading: local('Downloading') + ' · ' + percent + '%',
      ready: scheduled ? local('Will install on exit if idle.')
        : local('Download verified.'),
    };
    $('releaseState').textContent = 'DuelLens ' + info.version + ' · ' + text[phase];
    $('updateAutoLabel').textContent = portable ? local('Check automatically')
      : local('Check and download automatically');
    $('betaChoice').hidden = !info.tracks;
    $('betaLabel').textContent = local('Include beta versions · never downgrade');
    $('betaUpdates').checked = !!info.beta;
    $('checkRelease').disabled = $('autoUpdate').disabled = $('betaUpdates').disabled = locked;
    $('releaseDetail').hidden = !next;
    $('releaseTitle').textContent = next ? local('What’s new in DuelLens ') + next : '';
    $('releaseNotes').textContent = notes || '';
    $('releaseNotes').hidden = !notes;
    $('releaseProgress').hidden = !loading;
    $('releaseProgress').value = percent;
    $('releaseProgress').setAttribute('aria-label', text[phase]);
    $('updateAvailable').hidden = !['available','ready'].includes(phase);
    $('viewUpdate').textContent = 'DuelLens ' + (next || info.version) + ' · ' + text[phase];
    $('scheduleRelease').hidden = portable || phase !== 'ready';
    $('scheduleRelease').textContent = scheduled ? local('Cancel scheduled update')
      : local('Install on exit');
    $('applyRelease').hidden = !['available','ready'].includes(phase);
    $('applyRelease').textContent = !portable ? local('Install now')
      : phase === 'available' ? local('Download portable')
      : local('Show in folder');
  }
  $('checkRelease').onclick = async () => release(await api.checkUpdates());
  $('betaUpdates').onchange = async e => release(await api.betaUpdates(e.target.checked));
  $('viewUpdate').onclick = () => { openSettings(); $('releases').open = true; $('releases').scrollIntoView({block:'nearest'}); };
  async function applyRelease(action) {
    if (!await api.applyUpdate(action)) $('releaseState').textContent = local('Canceled or unavailable. Finish any replay or analysis and try again.');
  }
  $('scheduleRelease').onclick = () => applyRelease(updateInfo.scheduled ? 'cancel' : 'exit');
  $('applyRelease').onclick = async () => {
    if (updateInfo.phase === 'available') release(await api.downloadUpdate());
    else await applyRelease(updateInfo.portable ? 'show' : 'now');
  };
  api.on('updates:status',release);
  api.updateState?.().then(release);
  const tips = [
    "Share of decided duels won. Trades count as half a win.",
    "Shots that hit this opponent divided by duel shots.",
    "Head impacts as a share of all hits.",
    "Shots above 34% of maximum speed. Unknown speeds are excluded.",
    "Duels whose first shot was above the movement threshold.",
    "How often the opposite movement key was detected before firing.",
    "Median time under the threshold before the first shot. Recoil and spread also affect accuracy.",
    "Duels with at least two left-right direction changes.",
    "Median time from first shot to elimination.",
    "Share of duels where this player fired first.",
    "Opening duels won and played for the first elimination of a round.",
    "Median angular gap from crosshair to opponent’s head at the first shot."
  ];
  const hint = node('div',null,'coach-tip');
  hint.hidden = true;
  hint.id = 'coachTip';
  hint.role = 'tooltip';
  document.body.append(hint);
  function explain() {
    $('kpis').querySelectorAll('.kpi').forEach((el,i) => {
      if (!tips[i]) return;
      el.tabIndex = 0;
      el.removeAttribute('title');
      el.onmouseenter = el.onfocus = () => {
        hint.textContent = local(tips[i]);
        hint.hidden = false;
        el.setAttribute('aria-describedby',hint.id);
        const box = el.getBoundingClientRect();
        hint.style.top = Math.min(innerHeight / (+S.settings?.fontScale || 1) - hint.offsetHeight - 8,box.bottom + 5)+'px';
        hint.style.left = Math.max(8,Math.min(box.left,document.body.clientWidth-hint.offsetWidth-8))+'px';
      };
      el.onmouseleave = el.onblur = () => {hint.hidden = true;el.removeAttribute('aria-describedby');};
    });
  }
  new MutationObserver(()=>{ hint.hidden = true; explain(); }).observe($('kpis'),{childList:true});
  document.addEventListener('keydown',e=>{ if (e.key === 'Escape') hint.hidden = true; });
  document.addEventListener('scroll', () => {
    // Keyboard focus can scroll a KPI into view after its focus event.
    if (!hint.hidden && document.activeElement?.matches('.kpi')) {
      const tile = document.activeElement, box = tile.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) return tile.onfocus?.();
    }
    hint.hidden = true;
  }, true);
  // One background per map, shared by every row and retained across library redraws.
  const previewStyle = document.createElement('style');
  document.head.append(previewStyle);
  const previews = new Map();
  const styled = new Set();
  function thumbnail(el, map, label, details) {
    const maps = ['cache','nuke','mirage','dust2','inferno','train','ancient','overpass','anubis','vertigo'];
    const key = label.toLowerCase();
    el.dataset.map = maps.includes(key) ? key : 'default';
    // Discovery infers a short name from the filename before the first analysis.
    const raw = String(map || '').toLowerCase();
    const id = maps.includes(raw) ? 'de_' + raw : raw;
    if (!/^(?:workshop\/\d{1,20}\/)?[a-z0-9_-]{1,64}$/.test(id)) return;
    el.dataset.preview = id;
    if (!previews.has(id) || previews.get(id).until < Date.now()) {
      const result = api.mapThumbnail(id).then(info => {
        if (info?.url && !styled.has(id)) {
          previewStyle.sheet.insertRule('#tab-home .map-name[data-preview="' + id + '"] {' +
            'background-image:linear-gradient(transparent 30%,#060b12d9 95%),url("' + info.url + '");}');
          styled.add(id);
        }
        return info?.state;
      }).catch(() => 'unknown');
      previews.set(id, {result, until:Date.now()+60000});
    }
    previews.get(id).result.then(state => {
      if (!details.isConnected || state === 'available') return;
      const warning = document.createElement('span');
      warning.className = 'map-status';
      warning.textContent = local(state === 'missing' ? 'Map not found in CS2' :
        state === 'no-game' ? 'CS2 not detected' : 'Map availability unknown');
      warning.title = local('Local analysis remains available. CS2 needs the map to play this demo.');
      details.prepend(warning);
    });
  }
  return {apply,thumbnail,local,setMeter,ask};
})();
if (S.settings) window.Experience.apply(S.settings);
