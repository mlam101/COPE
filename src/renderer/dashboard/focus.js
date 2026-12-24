'use strict';
window.FocusPanel=(()=>{
  const dialog=$('focusDialog'), launch=$('focusOpen');
  const t=(fr,en)=>S.settings?.language==='fr'?fr:en;
  let kind='errors', index=0, current, previous=[], summary=false;
  const labels=()=>({
    errors:t('À revoir','Review'),moving:t('Mouvement','Moving'),counter:t('Freinage tardif','Late braking'),
    recovering:t('Récupération','Recovery'),in_air:t('En l’air','In air'),punch:t('Déviation','Aim punch'),
    aim:t('Viseur ≥ 3°','Aim ≥ 3°'),death:t('Morts','Deaths')
  });
  const advice=k=>({
    moving:t('Le tir part-il avant la fin du freinage ?','Does the shot come before the stop?'),
    counter:t('Quand la touche opposée a-t-elle été pressée ?','When was the opposite key pressed?'),
    recovering:t('Quelle attente aurait réduit la dispersion ?','How long would it take to reduce spread?'),
    in_air:t('Pouvais-tu tirer après la réception ?','Could you shoot after landing?'),
    punch:t('Le viseur a-t-il dévié après un impact ?','Did a hit disturb the aim?'),
    aim:t('Où était le viseur au premier contact ?','Where was the crosshair at first contact?'),
    death:t('Que voyait ton adversaire avant le duel ?','What did the opponent see before the duel?')
  })[k];
  const type=row=>kind==='errors'?row.kinds[0]:kind;
  const rows=()=>Coach.queue(current,kind);
  function changed(){
    if (dialog.open) dialog.close();
    current=S.analysis; index=0;kind='errors';summary=false;previous=[];
    launch.hidden=!current;
    if (!current) return;
    const shots=Coach.inspect(current).openers;
    const file=S.header?.resumeKey;
    if (shots.length && file) {
      const key='cope.openers.v20.'+current.player.steamid;
      try {
        previous=JSON.parse(localStorage.getItem(key)||'[]').filter(x=>x.file!==file).slice(0,5);
        localStorage.setItem(key,JSON.stringify([{file,n:shots.length,ready:shots.filter(x=>x.shotAccurate).length},...previous]));
      } catch {previous=[];}
    }
    caption();
  }
  function caption(){
    if (!current) return;
    launch.textContent=t('Tirs à revoir','Shot review')+' · '+Coach.queue(current).length;
  }
  function open(ended=false){
    if (!S.analysis || S.loading || (ended && document.querySelector('dialog[open]'))) return;
    if (current!==S.analysis) changed();
    summary=ended;
    render();
    if (!dialog.open) dialog.showModal();
  }
  function details(row){
    if (!row) return '';
    if (row.f) {
      const lead=Coach.lead(current,row.tick);
      return [F.weapon(row.f.weapon),F.verdict(row.f),F.shotNotes(row.f),
        row.s?.aimErrorDeg!=null && t('Écart à la tête','Head angle')+' '+row.s.aimErrorDeg+'°',
        lead && t('Avance client','Client lead')+' '+F.ms(lead*1000/current.tickrate)].filter(Boolean).join(' · ');
    }
    const v=row.d.deathView;
    return v ? t('Vitesse adverse au tir','Opponent at shot')+' '+v.fired+' u/s · '+t('Vue estimée','Estimated view')+' '+v.seen+' u/s · '+v.leadMs+' ms'
      : t('Vitesse adverse à l’écran indisponible','Screen speed unavailable');
  }
  function render(){
    const items=rows(), row=items[index], text=labels(), a=Coach.inspect(current);
    const total=a.openers.length, ready=a.openers.filter(x=>x.shotAccurate).length;
    const prev=previous.reduce((s,x)=>s+x.n,0), first=previous.reduce((s,x)=>s+x.ready,0);
    const counts=Object.fromEntries(Object.keys(text).map(k=>[k,Coach.queue(current,k).length]));
    const main=['moving','recovering','in_air'].sort((x,y)=>counts[y]-counts[x])[0];
    const question=counts[main]>=3 ? advice(main) : t('Pas de tendance répétée sur trois tirs.','No pattern across three shots.');
    const esc=F.esc;
    const help=kind==='aim'?t('Premiers tirs manqués à au moins 3° de la tête estimée. La cible peut être déduite.','Missed first shots at least 3° from the estimated head. Targets can be inferred.'):
      kind==='counter'?t('Tirs en mouvement après une touche latérale opposée dans les 150 ms.','Moving shots with an opposing lateral press within 150 ms.'):
      kind==='punch'?t('Tous les tirs avec déviation estimée au-delà du cône de dispersion.','All shots with estimated punch exceeding spread.'):
      kind==='death'?t('CS2 rejoue la mort depuis la caméra adverse, puis revient sur ton joueur en pause.','CS2 replays the death from the killer’s view and returns to your player paused.'):
      t('Premières balles de rafale en duel officiel, toutes armes. Une pénalité ne prouve pas une erreur.','Burst openers in official duels, all guns. A penalty does not establish a mistake.');
    dialog.innerHTML=`
      <div class="fc-head"><div><small>${esc(S.header.meta.map)} · ${esc(current.player.name)}</small>
        <h2 id="focusTitle">${summary?t('Bilan de la démo','Demo summary'):t('Tirs à revoir','Shot review')}</h2></div>
        <button id="fcClose" class="btn" aria-label="${t('Fermer','Close')}">✕</button></div>
      <div class="fc-overview"><div><b>${total?F.pct(ready/total):'—'}</b><span>${ready} / ${total} ${t('premières balles stabilisées','ready openers')}</span>
        ${prev?'<span>'+t('Autres démos','Other demos')+' ('+previous.length+') · '+F.pct(first/prev)+'</span>':''}</div>
        <div><small>${t('À travailler','Practice')} · ${text[main]} · ${counts[main]}</small><strong>${question}</strong></div></div>
      <div class="fc-tags">${Object.entries(text).map(([k,v])=>'<button class="btn small" data-kind="'+k+'" aria-pressed="'+(k===kind)+'">'+v+' · '+counts[k]+'</button>').join('')}</div>
      <p>${help}</p>
      <div id="fcList">${items.map((r,i)=>`<button data-index="${i}" aria-pressed="${index===i}"><span>${r.d?'R'+r.d.round:'—'} · ${r.tick}</span><b>${esc(r.d?.enemyName||'—')}</b><span>${esc(F.weapon(r.f?.weapon||r.d?.enemyWeapon))}</span><span>${text[type(r)]}</span><span>${r.f?.recovery?.ticks?F.ms(r.f.recovery.remainingMs):r.f?.tooEarlyMs!=null?F.ms(r.f.tooEarlyMs):r.f?.punchRemainingMs?F.ms(r.f.punchRemainingMs):''}</span></button>`).join('')||'<p>'+t('Aucun cas pour ce filtre.','No cases for this filter.')+'</p>'}</div>
      <div id="fcInfo">${esc(details(row))}</div>
      <div class="fc-actions"><button class="btn" id="fcPrev" ${index?'':'disabled'}>←</button><span>${row?index+1:0} / ${items.length}</span>
      <button class="btn" id="fcNext" ${items[index+1]?'':'disabled'}>→</button>
      <button class="btn" id="fcMap" ${row?'':'disabled'}>▶ 2D</button>
      <button class="btn" id="fcGame" ${row?'':'disabled'}>${kind==='death'?t('Vue du tueur','Killer POV'):'▶ CS2'}</button>
      <button class="btn primary" id="fcQueue" ${items.some(r=>r.d)?'':'disabled'}>${t('Ajouter à ma séance','Add to my session')} · ${new Set(items.map(r=>r.d?.id).filter(Boolean)).size}</button></div>
      <p>${t('Un extrait par duel, sans remplacer tes notes. Les tirs sans duel local restent consultables.','One clip per duel, keeping your notes. Shots without a local duel remain available.')}</p>
      <div class="fc-options"><label><input id="fcTv" type="checkbox" ${S.settings?.trueView?'checked':''}> TrueView · ${t('prochain lancement CS2','next CS2 launch')}</label>
      <label><input id="fcClean" type="checkbox" ${S.settings?.captureMode?'checked':''}> ${t('Mode enregistrement','Recording mode')}</label>
      <label><input id="fcKeys" type="checkbox" ${S.settings?.keyHistory!==false?'checked':''}> ${t('Historique des touches','Key history')}</label></div>
      <p id="fcNotice" role="status">${t('TrueView estime le décalage quand les commandes sont enregistrées. Le mode enregistrement masque les contrôles du HUD.','TrueView estimates the offset when commands are available. Recording mode hides HUD controls.')}</p>`;
    $('fcClose').onclick=()=>dialog.close();
    const move=i=>{index=i;render();};
    for(const b of dialog.querySelectorAll('[data-kind]')) b.onclick=()=>{kind=b.dataset.kind;move(0);};
    for(const b of dialog.querySelectorAll('[data-index]')) b.onclick=()=>move(+b.dataset.index);
    $('fcList').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
    $('fcNext').onclick=()=>move(index+1);
    $('fcPrev').onclick=()=>move(index-1);
    for(const [id,key] of [['fcTv','trueView'],['fcKeys','keyHistory'],['fcClean','captureMode']])
      $(id).onchange=e=>api.setSettings({[key]:e.target.checked});
    const local=fn=>{
      if(!Review.focusReady()){
        $('fcNotice').textContent=t('Préparation de la carte. Réessaie dans un instant.','Preparing map. Try again shortly.');
        Review.open('match');return;
      }
      dialog.close();fn();
    };
    $('fcMap').onclick=()=>local(()=>Review.focusShot(row,Coach.clip(current,kind,row.tick,S.header.rounds,S.header.meta.lastTick)));
    $('fcQueue').onclick=()=>local(()=>Review.focusSession(items,r=>advice(type(r))));
    $('fcGame').onclick=async()=>{
      if (!S.sync?.netcon){$('fcNotice').textContent=t('Lance la démo dans CS2 depuis DuelLens.','Launch the demo in CS2 from DuelLens.');return;}
      dialog.close();
      if(!await api.focusReplay(S.header.resumeKey,current.player.steamid,kind,row.tick))
        showStatus(t('Lecture interrompue ou caméra non confirmée.','Playback interrupted or camera not confirmed.'));
    };
  }
  launch.onclick=()=>open();
  dialog.addEventListener('keydown',e=>{
    if (e.target.matches('input')) return;
    if (e.key==='ArrowRight' || e.key==='ArrowLeft') {e.preventDefault();$(e.key==='ArrowRight'?'fcNext':'fcPrev').click();}
  });
  api.on('demo:loaded',()=>{launch.hidden=true;dialog.close();current=null;});
  api.on('settings',()=>{caption();if(dialog.open)render();});
  if (S.analysis) changed();
  return {open,changed};
})();
