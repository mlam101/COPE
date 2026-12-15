'use strict';
/* global RadarGeometry, Charts, api, currentTick, followingPlayback, S */
window.DuelRadar = (() => {
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
  const G=RadarGeometry;
  let mapPromise, demoKey, current;
  const cache = new Map();
  let others = false, expanded = false;
  try { others = localStorage.getItem('cope.radar.others')==='1'; } catch {}

  function clear() {
    current?.destroy();
    current=null;
  }
  function reset() {
    clear();
    mapPromise=null;
    cache.clear();
  }
  function loadMap(key) {
    if (!mapPromise) mapPromise=api.radarOverview(key).then(map=>{
      if (!map) return null;
      for (const layer of ['upper','lower']) {
        const image=map[layer];
        if (!image) continue;
        const surface=document.createElement('canvas');
        surface.width=image.width;
        surface.height=image.height;
        surface.getContext('2d').putImageData(new ImageData(
          new Uint8ClampedArray(image.pixels),image.width,image.height),0,0);
        map[layer]=surface;
      }
      return map;
    }).catch(()=>null);
    return mapPromise;
  }
  function positions(key,player,id) {
    const k=player+':'+id;
    const pending=cache.get(k) || api.radarPositions(key,player,id).catch(()=>null);
    cache.delete(k);
    cache.set(k,pending);
    if (cache.size>16) cache.delete(cache.keys().next().value);
    pending.then(data=>{ if (!data && cache.get(k)===pending) cache.delete(k); });
    return pending;
  }
  function mount(host,duel,player,key) {
    if (demoKey!==key) { reset(); demoKey=key; }
    else clear();
    const box=host.querySelector('.radar-box'), toggle=host.querySelector('input');
    const status=host.querySelector('.radar-status');
    toggle.checked=others;
    toggle.disabled=true;
    host.classList.toggle('radar-wide',expanded);
    let disposed=false, hover=null, radar;
    const view=current={
      preview(tick) { hover=tick; radar?.refresh(); },
      destroy() { disposed=true; radar?.destroy(); }
    };
    Promise.all([loadMap(key),positions(key,player.steamid,duel.id)]).then(([map,data])=>{
      if (disposed || !host.isConnected || current!==view) return;
      if (!map || !data) {
        host.classList.remove('radar-wide');
        Charts.trails(box,duel,{height:230,meName:player.name});
        status.textContent='Radar unavailable · relative view';
        host.querySelector('label').hidden=true;
        box.removeAttribute('title');
        return;
      }
      radar=render(host,duel,player,map,data,()=>hover);
      toggle.disabled=false;
      status.hidden=true;
    });
    return view;
  }

  function render(host,d,player,map,data,preview) {
    const box=host.querySelector('.radar-box'), toggle=host.querySelector('input');
    const controls=host.querySelector('.radar-controls'), floor=host.querySelector('select');
    const canvas=node('canvas'), ctx=canvas.getContext('2d');
    canvas.tabIndex=0;
    canvas.setAttribute('aria-label','Player positions on the map');
    const stamp=node('span',null,'radar-time');
    const hint=node('span',null,'radar-hover nm');
    hint.hidden=true;
    const level=node('span',null,'radar-level');
    level.hidden=!map.lower;
    box.replaceChildren(canvas,stamp,level,hint);
    floor.hidden=!map.lower;
    controls.hidden=false;
    const tracks=data.tracks;
    const me=tracks.find(t=>t.steamid===player.steamid);
    const enemy=tracks.find(t=>t.steamid===d.enemy);
    const focus=[me,enemy].filter(Boolean);
    const points=[];
    const autoFloors=[];
    let layer='upper';
    for (let i=0;i<=data.end-data.start;i++) {
      const p=G.sample(me,i);
      if (p) layer=G.floor(map,p.z);
      else if (!i) layer=G.floor(map,G.sample(enemy,i)?.z);
      autoFloors.push(layer);
    }
    for (const track of focus) {
      track.route=[];
      for (let i=0;i<=data.end-data.start;i++) {
        const p=G.sample(track,i);
        if (!p) { track.route.push(null); continue; }
        const xy=G.project(map,p.x,p.y);
        points.push(xy);
        track.route.push([...xy,G.floor(map,p.z)]);
      }
    }
    const colors=getComputedStyle(host);
    const blue=colors.getPropertyValue('--series-1').trim(),orange=colors.getPropertyValue('--series-2').trim();
    let w,h,view,mode=others?'map':'duel',drag,markers=[],lastTick,frame;
    const coord=(x,y)=>[w/2+(x-view.x)*view.scale,h/2+(y-view.y)*view.scale];
    const fullScale=()=>Math.min(w,h)/1024;
    const btn=name=>controls.querySelector('[data-action="'+name+'"]');
    function fit(which) {
      mode=which;
      view=G.fit(which==='duel'?points:[],w,h);
      updateButtons();
      draw();
    }
    function updateButtons() {
      for (const name of ['duel','map']) btn(name).setAttribute('aria-pressed',String(mode===name));
    }
    function resize() {
      const ratio=window.devicePixelRatio || 1;
      w=box.clientWidth; h=box.clientHeight;
      if (!w || !h) return;
      canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
      if (view && mode==='manual') draw(); else fit(mode);
    }
    function constrain() {
      view.x=Math.max(0,Math.min(1024,view.x));
      view.y=Math.max(0,Math.min(1024,view.y));
      mode='manual'; updateButtons(); draw();
    }
    function zoom(factor,x=0,y=0) {
      const scale=Math.min(fullScale()*32,Math.max(fullScale(),view.scale*factor));
      if (scale<=fullScale()) return fit('map');
      view=G.zoom(view,x,y,scale);
      constrain();
    }
    function local(e) {
      const r=canvas.getBoundingClientRect();
      return [(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*h/r.height];
    }
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();
      const [x,y]=local(e);
      zoom(Math.exp(-Math.max(-240,Math.min(240,e.deltaY*(e.deltaMode?16:1)))*0.0025),x-w/2,y-h/2);
    },{passive:false});
    canvas.ondblclick=()=>fit('map');
    canvas.onpointerdown=e=>{
      if (e.button!==0) return;
      const [x,y]=local(e);
      drag={x,y,origin:view};
      canvas.setPointerCapture(e.pointerId);
      hint.hidden=true;
    };
    canvas.onlostpointercapture=()=>{ drag=null; };
    canvas.onpointerleave=()=>{ hint.hidden=true; };
    canvas.onpointermove=e=>{
      const [x,y]=local(e);
      if (drag) {
        view={scale:view.scale,x:drag.origin.x-(x-drag.x)/view.scale,y:drag.origin.y-(y-drag.y)/view.scale};
        constrain();
        return;
      }
      let hit,dist=13;
      for (const m of markers) {
        const delta=Math.hypot(m.x-x,m.y-y);
        if (delta<dist) { hit=m;dist=delta; }
      }
      hint.hidden=!hit;
      if (hit) {
        hint.textContent=hit.name;
        hint.style.left=Math.max(3,Math.min(w-hint.offsetWidth-3,x+10))+'px';
        hint.style.top=Math.max(3,y-28)+'px';
      }
    };
    canvas.onkeydown=e=>{
      if (e.key==='+' || e.key==='=') zoom(1.35);
      else if (e.key==='-') zoom(1/1.35);
      else if (e.key==='Home') fit('map');
      else if (e.key==='0') fit('duel');
      else return;
      e.preventDefault();
    };
    btn('in').onclick=()=>zoom(1.35);
    btn('out').onclick=()=>zoom(1/1.35);
    btn('duel').onclick=()=>fit('duel');
    btn('map').onclick=()=>fit('map');
    btn('expand').setAttribute('aria-pressed',String(expanded));
    btn('expand').onclick=()=>{
      expanded=host.classList.toggle('radar-wide');
      btn('expand').setAttribute('aria-pressed',String(expanded));
      if (expanded) host.scrollIntoView({block:'nearest'});
    };
    floor.onchange=()=>draw();
    toggle.onchange=()=>{
      others=toggle.checked;
      try { localStorage.setItem('cope.radar.others',others?'1':'0'); } catch {}
      fit(others?'map':'duel');
    };
    function trail(track,index,layer,color) {
      ctx.lineCap='round';ctx.lineJoin='round';
      ctx.beginPath();
      let pen=false;
      for (let i=0;i<track.route.length;i++) {
        const p=track.route[i];
        if (p && p[2]===layer) {
          const [x,y]=coord(p[0],p[1]);
          if (pen) ctx.lineTo(x,y); else ctx.moveTo(x,y);
          pen=true;
        } else pen=false;
        if (i===index) {
          ctx.strokeStyle='#0009';ctx.lineWidth=4;ctx.stroke();
          ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
          ctx.beginPath();
          if (pen) ctx.moveTo(...coord(p[0],p[1]));
        }
      }
      ctx.strokeStyle=color;ctx.lineWidth=1.6;
      ctx.globalAlpha=.48;ctx.setLineDash([3,4]);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
    }
    function marker(track,p,layer,color,primary) {
      const [x,y]=coord(...G.project(map,p.x,p.y));
      if (x<0 || y<0 || x>w || y>h) return;
      const which=G.floor(map,p.z), otherFloor=which!==layer;
      const r=primary?6:4;
      markers.push({x,y,name:track.name,primary,color,otherFloor,which});
      ctx.save();ctx.translate(x,y);
      ctx.globalAlpha=(primary?1:.72)*(otherFloor ? .68 : 1);
      ctx.lineWidth=1.5;ctx.strokeStyle='#081019';ctx.fillStyle=color;
      if (Number.isFinite(p.yaw)) {
        ctx.save();ctx.rotate(-p.yaw*Math.PI/180);
        ctx.beginPath();ctx.moveTo(r*2.35,0);ctx.lineTo(r*.5,-r*.78);ctx.lineTo(r*.5,r*.78);ctx.closePath();
        ctx.stroke();ctx.fill();ctx.restore();
      }
      ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);
      if (otherFloor) {
        ctx.fillStyle='#121721';ctx.fill();ctx.strokeStyle=color;ctx.stroke();
        ctx.fillStyle='#fff';ctx.font='bold '+(primary?12:9)+'px Segoe UI';ctx.textAlign='center';
        ctx.fillText(which==='lower'?'↓':'↑',0,r*.65);
      } else {
        ctx.fill();ctx.stroke();
        if (primary) {ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.stroke();}
      }
      ctx.restore();
    }
    function labels() {
      const used=[{x:0,y:h-22,width:100}];
      if (map.lower) used.push({x:0,y:5,width:82});
      ctx.font='bold 11px Segoe UI, sans-serif';
      for (const m of markers.filter(m=>m.primary)) {
        const name=m.name || '?',width=Math.min(w-8,ctx.measureText(name).width+10);
        const x=Math.max(3,Math.min(w-width-3,m.x-width/2));
        const y=[m.y+12,m.y-29,m.y+32,m.y-49].find(y=>y>1 && y+17<h &&
          !used.some(b=>Math.abs(y-b.y)<18 && x<b.x+b.width && x+width>b.x) &&
          !markers.some(p=>p.x>x-6 && p.x<x+width+6 && p.y>y-7 && p.y<y+24));
        if (y==null) continue;
        used.push({x,y,width});
        ctx.fillStyle='#080d17ed';ctx.beginPath();ctx.roundRect(x,y,width,17,4);ctx.fill();
        ctx.fillStyle=m.color;ctx.fillText(name,x+5,y+12,width-9);
      }
    }
    function getTick() {
      const tick=currentTick();
      if (preview()!=null) return preview();
      if (tick!=null && tick>=data.start && tick<=data.end) return tick;
      if (followingPlayback() && tick>data.end) return data.end;
      return d.firstContactTick;
    }
    function draw() {
      if (!view || !w || !h) return;
      lastTick=getTick();
      const tick=Math.min(data.end,Math.max(data.start,Math.round(lastTick)));
      const index=tick-data.start;
      const mine=G.sample(me,index),theirs=G.sample(enemy,index);
      const layer=floor.value==='auto' ? autoFloors[index] : floor.value;
      if (map.lower && level.dataset.floor!==layer) {
        level.dataset.floor=layer;
        level.textContent=layer==='lower'?'Lower level':'Upper level';
      }
      if (canvas.dataset.tick!==String(tick) && !hint.hidden) hint.hidden=true;
      canvas.dataset.tick=tick;
      canvas.dataset.floor=layer;
      stamp.textContent=F.clock(tick/S.analysis.tickrate)+' · '+tick;
      ctx.fillStyle='#0a0f18';ctx.fillRect(0,0,w,h);
      const [left,top]=coord(0,0);
      ctx.globalAlpha=.84;
      ctx.drawImage(map[layer],left,top,1024*view.scale,1024*view.scale);
      ctx.globalAlpha=1;
      if (me) trail(me,index,layer,blue);
      if (enemy) trail(enemy,index,layer,orange);
      markers=[];
      if (others) {
        const team=mine?.team ?? G.sample(me,d.firstContactTick-data.start)?.team;
        for (const track of tracks) {
          if (focus.includes(track)) continue;
          const p=G.sample(track,index);
          if (p) marker(track,p,layer,p.team===team?blue:orange,false);
        }
      }
      if (theirs) marker(enemy,theirs,layer,orange,true);
      if (mine) marker(me,mine,layer,blue,true);
      labels();
      canvas.dataset.players=markers.length;
    }
    function refresh() { if (lastTick!==getTick()) draw(); }
    function animate() {
      if (!document.hidden && canvas.offsetWidth) refresh();
      frame=requestAnimationFrame(animate);
    }
    const observer=new ResizeObserver(resize);
    observer.observe(box);
    resize();
    animate();
    return { refresh, destroy(){ observer.disconnect();cancelAnimationFrame(frame); } };
  }
  return {mount,clear,reset};
})();
