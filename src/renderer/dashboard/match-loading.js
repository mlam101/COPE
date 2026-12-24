'use strict';
// A preview is never a demo header. No partial data enters player stats,
// history, the overlay or the replay controller.
const MatchLoading = (() => {
  const t = Messages.local;
  const bars = n => '<i></i>'.repeat(n);
  const placeholder = (n, kind) => '<div aria-hidden="true" class="dlBars '+kind+'">'+bars(n)+'</div>';
  function map(title) {
    return '<div class="dlMap dlSkeleton" aria-busy="true">' +
      placeholder(3,'dlTop')+'<section><div class="dlRadar" aria-hidden="true"></div>'+
      '<strong></strong><div role="status">'+title+'</div></section>'+placeholder(9,'dlSteps')+'</div>';
  }
  let timer, stage, info;
  function clear() {
    clearTimeout(timer);
    stage?.remove();
    stage = info = null;
  }
  function show() {
    if (stage) return;
    stage = document.createElement('div');
    stage.id = 'dlOpening';
    stage.className = 'dlWorkspace';
    stage.innerHTML = map('<span id="dlStage"></span>') +
      '<section class="dlPending"><strong></strong><div id="dlChoices"></div>'+
      '<div class="dlSkeleton dlMock" aria-hidden="true">'+placeholder(3,'dlTabs')+
      '<h3>'+t('Duels')+'</h3>'+Array.from({length:5},()=>placeholder(6,'dlRow')).join('')+
      '<h3>'+t('Movement speed and shots')+'</h3><div class="dlGrid"></div></div></section>';
    document.body.append(stage);
    update();
  }
  function update() {
    if (!stage) return;
    const player = S.loading;
    stage.querySelector('.dlMap strong').textContent = info?.map || (player && S.header?.meta.map) || '';
    $('dlStage').textContent = player && !info ? t('Preparing duels')+' · '+player.name :
      info ? t('Analyzing shots…') : t('Reading demo…');
    stage.querySelector('.dlPending strong').textContent = info ? t('Choose a player to analyze first') :
      player ? player.name : t('Preparing match');
    const choices = $('dlChoices');
    choices.replaceChildren();
    for (const p of info?.players || []) {
      const pick = document.createElement('button');
      pick.className = 'btn';
      pick.dataset.previewPlayer = p.steamid;
      pick.textContent = p.name || p.steamid;
      pick.setAttribute('aria-pressed','false');
      pick.onclick = () => {
        for (const b of choices.children) b.setAttribute('aria-pressed',String(b===pick));
        $('dlStage').textContent = t('Analyzing shots…')+' · '+pick.textContent;
        api.prioritizePlayer(info.loadId, p.steamid);
      };
      choices.append(pick);
    }
  }
  function start(delay=180) {
    clearTimeout(timer);
    if (stage) update();
    else timer = setTimeout(show, delay);
  }
  api.on('demo:preview', data => {
    if (!opening) return;
    if (data.saved) { start(2000); return; }
    info = data;
    if (stage) update();
    else show();
  });
  return {start,clear,map};
})();
