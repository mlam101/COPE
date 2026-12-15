'use strict';
/* global $, api, S, node, drawRecent, setOpening, reportOpen, showStatus, renderRecent, openSettings, opening */
window.Experience = (() => {
  const local = (fr,en) => S.settings?.language === 'en' ? en : fr;
  let previousLanguage, updateInfo;
  function apply(settings) {
    const {language = 'fr', theme = 'midnight', accent = 'gold', fontScale = 1, animate = true, expert = false, autoUpdate = true} = settings;
    for (const [key,value] of Object.entries({theme,accent,fontScale,lang:language})) $(key).value = String(value);
    for (const [key,value] of Object.entries({animate,expert,autoUpdate})) $(key).checked = value;
    document.body.dataset.theme = theme;
    document.body.dataset.accent = accent;
    document.body.classList.toggle('basic',!expert);
    document.body.classList.toggle('still',!animate);
    document.documentElement.style.zoom = [1,1.1,1.25].includes(+fontScale) ? fontScale : 1;
    $('mode').setAttribute('aria-pressed',String(expert));
    $('mode').textContent = expert ? local('Vue simplifiée','Simple view') : local('Mode expert','Expert mode');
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
      showStatus(local(n + ' fichier(s) détecté(s) en plus de ton historique.', n + ' files found outside your history.'));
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
    catch { showStatus(local('Téléchargement interrompu.','Download interrupted.'),{error:true}); }
    finally { setOpening(false); }
  };
  let choosing = false;
  $('entries').onclose = () => { if (choosing) api.chooseEntry(-1); choosing = false; };
  api.on('import:choices', choices => {
    choosing = true;
    $('entryList').replaceChildren(...choices.map((item,index) => {
      const button = node('button', item.name + ' · ' + (item.size/1048576).toFixed(1) + ' Mo','btn');
      button.onclick = () => { choosing = false; api.chooseEntry(index); $('entries').close(); };
      return button;
    }));
    $('entries').showModal();
  });
  // Estimate the current stage from observed throughput only. Parsing has no measurable total.
  let progress, started, first, warm;
  function work(value) {
    if (value?.stage !== progress?.stage || value?.done < progress?.done) {
      started = Date.now(); first = value?.done || 0;
      warm = null;
    }
    progress = value;
    $('workBar').hidden = !value;
    if (!value) return;
    const {stage,done,total} = value;
    $('cancelTransfer').hidden = !['extract','download'].includes(stage);
    const text = {extract:local('Extraction','Extracting'),download:local('Téléchargement','Downloading'),
      parse:local('Lecture du match','Reading match'),curves:local('Courbes des joueurs','Player timelines')}[stage];
    const elapsed = (Date.now()-started)/1000;
    const suffix = stage === 'curves' ? done + '/' + total : total ? Math.floor(100*done/total) + ' %' :
      done ? (done/1048576).toFixed(1) + local(' Mo',' MB') : '';
    $('workStage').textContent = text + '  ' + suffix;
    const bar = $('workProgress');
    bar.setAttribute('aria-label',text);
    if (total) { bar.max = total; bar.value = done; } else bar.removeAttribute('value');
    // The first player pays for shared decoding. Sample subsequent players only.
    if (stage === 'curves' && done && !warm) warm = {time:Date.now(),done};
    const measured = warm ? done-warm.done : done-first;
    const seconds = warm ? (Date.now()-warm.time)/1000 : elapsed;
    const eta = total > done && measured > 0 && seconds > .7 && (!warm || measured >= 2)
      ? Math.ceil(seconds*(total-done)/measured) : 0;
    $('workEta').textContent = eta ? local('Encore ≈ ','About ') + eta + ' s' : Math.floor(elapsed) + ' s';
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
    target.textContent = local('Vérification en cours…','Running checks…');
    try {
      const c = await api.diagnostics();
      target.replaceChildren();
      const check = (ok,label,hint) => {
        const row = node('div',null,'check');
        row.append(node('b',ok?'✓':'•',ok?'pass':'warn'),node('strong',label),node('span',ok?local('Prêt','Ready'):hint));
        target.append(row);
      };
      check(c.gameFound,'CS2',local('Vérifie ton installation Steam.','Check your Steam installation.'));
      check(c.steam,'Steam', c.steam == null ? local('État inconnu','Unknown') : local('Ouvre Steam.','Open Steam.'));
      check(c.configured,local('Configuration GSI','GSI configuration'),local('Réinstalle la configuration dans Réglages, puis relance CS2.','Reinstall GSI in Settings, then restart CS2.'));
      check(c.receiver,local('Réception locale','Local receiver'),local('Ferme les autres instances de COPE.','Close any other COPE windows.'));
      check(c.loaded,local('Analyse','Analysis'),local('Ouvre une démo sur l’accueil.','Open a demo from Home.'));
      check(c.connected,local('Mode replay','Replay mode'),c.phase !== 'idle' && c.phase ? local('Connexion en cours…','Connecting…') :
        c.running ? local('Ferme CS2 puis lance le replay depuis COPE.','Close CS2 and launch the replay from COPE.') :
        local('Dans Duels, lance le mode replay.','Launch replay mode in Duels.'));
      check(c.live,local('Données du jeu','Game data'),local('Attends que la carte soit chargée.','Wait for the map to load.'));
      check(c.synced,local('Synchronisation','Sync'),local('Vérifie que la même démo est ouverte dans CS2.','Check that CS2 is playing the same demo.'));
      check(c.overlay,local('Overlay activé','Overlay enabled'),local('Active l’overlay puis remets CS2 au premier plan.','Enable the overlay and focus CS2.'));
    } catch { target.textContent = local('Diagnostic indisponible. Réessaie.','Diagnostics unavailable. Try again.'); }
    finally { $('again').disabled = false; }
  }
  $('checkGame').onclick = () => { $('health').showModal(); diagnose(); };
  $('again').onclick = diagnose;
  $('fix').onclick = () => { $('health').close(); openSettings(); };
  function release(info) {
    updateInfo = info;
    const phase = info.phase;
    const text = {disabled:local('Vérification indisponible pour cette version locale ou portable.','Checks unavailable in this local or portable build.'),
      checking:local('Vérification en cours…','Checking…'),idle:local('Vérification disponible.','Checks available.'),
      current:local('À jour.','Up to date.'),error:local('Serveur inaccessible ou signature invalide.','Server unavailable or invalid signature.'),
      ready:local('Mise à jour vérifiée.','Verified update ready.')};
    $('releaseState').textContent = 'COPE ' + info.version + ' · ' + text[phase];
    $('checkRelease').disabled = $('autoUpdate').disabled = ['disabled','checking'].includes(phase);
    $('updateAvailable').hidden = $('applyRelease').hidden = phase !== 'ready';
  }
  $('checkRelease').onclick = async () => {
    release({...updateInfo,phase:'checking'});
    release(await api.checkUpdates());
  };
  $('viewUpdate').onclick = () => { openSettings(); $('releases').open = true; };
  $('applyRelease').onclick = async () => {
    if (!await api.applyUpdate()) $('releaseState').textContent = local('Installation annulée ou replay en cours.','Installation canceled or replay active.');
  };
  api.on('updates:status',release);
  api.updateState?.().then(release);
  const tips = [
    ['Part des duels décidés que le joueur a gagnés. Un échange vaut une demi-victoire.','Share of decided duels won. Trades count as half a win.'],
    ['Tirs touchant cet adversaire divisés par les tirs du duel.','Shots that hit this opponent divided by duel shots.'],
    ['Part des impacts à la tête parmi les impacts réussis.','Head impacts as a share of all hits.'],
    ['Part des tirs au-dessus de 34 % de la vitesse maximale. Les vitesses inconnues sont exclues.','Shots above 34% of maximum speed. Unknown speeds are excluded.'],
    ['Duels dont le premier tir dépasse le seuil de mouvement.','Duels whose first shot was above the movement threshold.'],
    ['Fréquence de la touche de direction opposée avant le tir.','How often the opposite movement key was detected before firing.'],
    ['Durée médiane sous le seuil avant le premier tir. La précision dépend aussi du recul et de la dispersion.','Median time under the threshold before the first shot. Recoil and spread also affect accuracy.'],
    ['Part des duels comportant au moins deux inversions gauche-droite.','Duels with at least two left-right direction changes.'],
    ['Temps médian entre le premier tir et l’élimination.','Median time from first shot to elimination.'],
    ['Part des duels où ce joueur a tiré avant son adversaire.','Share of duels where this player fired first.'],
    ['Duels pour la première élimination de la manche, gagnés et disputés.','Opening duels won and played for the first elimination of a round.'],
    ['Écart angulaire médian entre le viseur et la tête adverse au premier tir.','Median angular gap from crosshair to opponent’s head at the first shot.']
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
        hint.textContent = local(...tips[i]);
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
  document.addEventListener('scroll',()=>{hint.hidden = true;},true);
  function thumbnail(el, label) {
    const maps = ['cache','nuke','mirage','dust2','inferno','train','ancient','overpass','anubis','vertigo'];
    const key = label.toLowerCase();
    el.dataset.map = maps.includes(key) ? key : 'default';
  }
  return {apply,thumbnail,local};
})();
if (S.settings) window.Experience.apply(S.settings);
