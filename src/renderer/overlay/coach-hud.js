'use strict';
const CoachHud=(()=>{
  const id=k=>document.getElementById(k);
  const t=(fr,en)=>O.settings?.language==='fr'?fr:en;
  let seconds=4, lastKey='', notice='',until=0,lastClip=null;
  const zooms=[.25,.5,1,2,4,6,8,10];
  const set=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
  const bar=id('focusBar'), canvas=id('keyHistory');
  function configure(settings){
    document.body.classList.toggle('cleanHud',!!settings.captureMode);
    document.body.classList.toggle('withKeys',settings.keyHistory!==false);
    seconds=zooms.includes(settings.graphSeconds)?settings.graphSeconds:4;
    set(id('zoomReadout'),seconds+' s');
    id('captureToggle').title=t('Mode enregistrement · rétablir dans Tirs à revoir','Recording mode · restore in Shot review');
    id('focusPrev').title=t('Tir précédent','Previous shot');
    id('focusNext').title=t('Tir suivant','Next shot');
    id('focusCount').title=t('Revoir la première balle la plus proche','Replay nearest flagged opener');
    id('zoomReadout').title=t('Revenir à 4 secondes','Reset to 4 seconds');
    lastKey='';
  }
  function zoom(direction){
    if(O.edit || O.settings?.captureMode) return;
    seconds=direction ? zooms[Math.max(0,Math.min(zooms.length-1,zooms.indexOf(seconds)+direction))] : 4;
    api.setSettings({graphSeconds:seconds});
  }
  id('spark').addEventListener('wheel',e=>{
    if(O.edit || O.settings?.captureMode) return;
    e.preventDefault();zoom(Math.sign(e.deltaY));
  },{passive:false});
  id('lessZoom').onclick=()=>zoom(1);
  id('moreZoom').onclick=()=>zoom(-1);
  id('zoomReadout').onclick=()=>zoom(0);
  bar.onmouseenter=()=>api.setInteractive(true);
  bar.onmouseleave=()=>api.setInteractive(false);
  id('captureToggle').onclick=()=>{api.setInteractive(false);api.setSettings({captureMode:true});};
  function candidates(tick){
    const list=Coach.queue(O.analysis), deaths=Coach.queue(O.analysis,'death');
    const active=O.sync?.focus;
    const at=active?.tick??(lastClip?.a===O.analysis && O.sync?.rate===0 &&
      Math.abs((O.sync?.anchorTick??-1)-lastClip.end)<=1 ? lastClip.tick : tick);
    const prev=list.findLastIndex(r=>r.tick<at),next=list.findIndex(r=>r.tick>at);
    const nearest=list.findIndex(r=>r.tick===at);
    const i=nearest>=0?nearest:prev<0?next:next<0||at-list[prev].tick<=list[next].tick-at?prev:next;
    const death=deaths.findLast(r=>r.tick<=tick && roundAt(r.tick)===roundAt(tick));
    return {list,i,prev,next,death};
  }
  async function run(key){
    if(!O.analysis||O.edit)return;
    const c=candidates(nowTick());
    const row=key==='death'?c.death:c.list[c[key]];
    if(!row && key!=='back' && key!=='cancel') return;
    const kind=['death','back','cancel'].includes(key)?key:'errors';
    const a=O.analysis;
    const ok=await api.focusReplay(O.header.resumeKey,a.player.steamid,kind,row?.tick);
    if(ok && kind==='errors')lastClip={a,...Coach.clip(a,kind,row.tick,O.header.rounds,O.header.meta.lastTick)};
    if(!ok && !O.sync?.focus) {notice=t('Lecture interrompue · vérifier CS2','Replay interrupted · check CS2');until=performance.now()+2400;lastKey='';}
  }
  id('focusPrev').onclick=()=>run('prev');
  id('focusNext').onclick=()=>run('next');
  id('focusCount').onclick=()=>run('i');
  id('focusDeath').onclick=()=>run('death');
  id('focusBack').onclick=()=>run(O.sync?.focus?.pov?'back':'cancel');
  function update(tick){
    const job=O.sync?.focus;
    const key=[O.analysis?.player?.steamid,Math.floor(tick??-1),job?.phase,job?.tick,performance.now()<until,O.sync?.netcon].join('|');
    if(key===lastKey)return;
    lastKey=key;
    document.body.classList.toggle('killerView',!!job?.pov);
    if(!O.analysis)return;
    const {list,i,prev,next,death}=candidates(tick);
    const busy=!!job||!O.sync?.netcon;
    set(id('focusCount'),t('Tirs ','Shots ')+(i+1)+'/'+list.length);
    set(id('focusDeath'),performance.now()<until?notice:t('Vue du tueur','Killer POV'));
    set(id('focusBack'),job?.pov?t('Retour','Back'):t('Annuler','Cancel'));
    id('focusBack').hidden=!job;
    id('focusBack').disabled=job?.phase!=='play';
    id('focusDeath').disabled=busy||!death;
    id('focusPrev').disabled=busy||prev<0;
    id('focusCount').disabled=busy||i<0;
    id('focusNext').disabled=busy||next<0;
  }
  function clear(){
    canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
    set(id('coachLead'),'');set(id('coachHint'),'');
  }
  function draw(from,to,left,right){
    const rate=tr(),a=O.analysis, dpr=window.devicePixelRatio||1;
    const lanes=O.settings?.keyHistory!==false;
    const height=lanes?78:18,width=canvas.clientWidth;
    if(!width)return;
    if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    }
    const ctx=canvas.getContext('2d'),x=t=>left+(t-from)/(to-from)*(width-left-right);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
    ctx.font='bold 9px Segoe UI';ctx.textAlign='right';
    const names=['W','A','S','D','⇧','Ctrl'], masks=[8,512,16,1024,65536,4];
    if(lanes){
      for(let j=0;j<6;j++){
        ctx.fillStyle='#beccd7';ctx.fillText(names[j],left-5,j*10+9);
        ctx.fillStyle='#ffffff0b';ctx.fillRect(left,j*10+1,width-left-right,8);
      }
      for(let k=Math.floor(from);k<=to;k++){
        const point=speedNow(k)?.point,mask=point?.buttons;
        const x1=Math.max(left,x(k)),w=Math.max(1,Math.min(width-right,x(k+1))-x1);
        for(let j=0;j<6;j++){
          if(mask==null || !(Number(mask)&masks[j]))continue;
          ctx.fillStyle=j<4?'#a6d9fc':'#c3d897';ctx.fillRect(x1,j*10+1,w+.3,8);
        }
      }
      if(!a.hasButtons){ctx.textAlign='left';ctx.fillStyle='#cbd3dd';ctx.fillText(t('Touches indisponibles','Keys unavailable'),left+5,35);}
    }
    const y=lanes?61:1;
    ctx.textAlign='right';ctx.fillStyle='#efb04e';ctx.fillText('REC',left-5,y+7);
    ctx.fillStyle='#ff91c9';ctx.fillText('HIT',left-5,y+16);
    let last=null;
    for(const f of a.fireMarks||[]){
      if(f.tick>to) break;
      if(f.tick>=from && (f.burstShot===1||f.punchRemainingMs>0))last=f;
      const wait=f.recovery?.remainingMs||0,punch=f.punchRemainingMs||0;
      for(const [ms,dy,col] of [[wait,0,'#efb04e'],[punch,9,'#ff91c9']]){
        if(!ms || f.tick+ms*rate/1000<from)continue;
        const start=Math.max(left,x(f.tick)),end=Math.min(width-right,x(f.tick+ms*rate/1000));
        ctx.fillStyle=col;ctx.fillRect(start,y+dy,Math.max(2,end-start),6);
      }
    }
    const offset=Coach.lead(a,to);
    const aligned=offset && O.sync?.trueView && O.sync?.spectating===a.player.steamid && O.sync.gsiAge!=null && O.sync.gsiAge<=3000;
    set(id('coachLead'),seconds+' s · '+(offset?(aligned?'TrueView ≈ ':t('Avance ','Lead '))+F.ms(offset*1000/rate):t('Avance inconnue','Lead unavailable')));
    const hint=last?[F.weapon(last.weapon),F.verdict(last),F.shotNotes(last)].filter(Boolean).join(' · '):'';
    set(id('coachHint'),hint||t('REC · Attente estimée     HIT · Déviation après impact','REC · Estimated wait     HIT · Aim punch'));
  }
  return {draw,clear,configure,update,span:()=>seconds};
})();
