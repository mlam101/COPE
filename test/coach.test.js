'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const coach=require('../src/core/coach');
const {FocusReplay}=require('../src/main/focus-replay');

function example(){
  const f={tick:160,burstShot:1,reportDuel:3,verdict:'moving',shotAccurate:false,limit:70};
  const d={id:1,enemy:'other',deathTick:200,shots:[{...f,hit:false,aimErrorDeg:4}],
    speedTrace:[{tick:159,lat:120,speed:130,buttons:0},{tick:160,lat:95,speed:104,buttons:1024}]};
  return {player:{steamid:'own'},tickrate:64,duels:[d],fireMarks:[f,
    {...f,tick:170,burstShot:2,punchRemainingMs:57},{...f,tick:240,reportDuel:null},
    {...f,tick:300,shotAccurate:null,verdict:'unknown'}]};
}
test('review counts unique judged openers and keeps other coaching filters separate',()=>{
  const a=example();
  for(const k of ['errors','moving','counter','aim','death','punch'])assert.equal(coach.queue(a,k).length,1,k);
  assert.equal(coach.inspect(a).openers.length,1);
  assert.equal(coach.queue(a,'punch')[0].tick,170);
  assert.equal(coach.queue(a,'recovering').length,0);
  assert.equal(coach.clip(a,'errors',170),null);
  const c=coach.clip(a,'death',200,[{startTick:30,endTick:230}]);
  assert.deepEqual(c,{start:30,end:230,tick:200,player:'own',target:'other',pov:true});
  assert.equal(coach.clip(a,'errors',160).end,192);
});
test('latency applies only to the followed player within continuous recorded commands',()=>{
  const buf=Buffer.alloc(16);
  for(const [i,t] of [5,13].entries()){
    buf.writeUInt32LE(t,i*8);buf.writeUInt16LE(5,i*8+4);buf.writeUInt16LE(384,i*8+6);
  }
  const a={...example(),prediction:buf.toString('base64')};
  const s={trueView:true,netcon:true,gsiAge:50,spectating:'own'};
  assert.equal(coach.viewTick(a,6.25,s),7.75);
  assert.equal(coach.viewTick(a,9,s),9);
  assert.equal(coach.lead(a,12),null);
  assert.equal(coach.lead(a,13),1.5);
  for(const patch of [{trueView:false},{netcon:false},{gsiAge:3500},{spectating:'other'}])
    assert.equal(coach.viewTick(a,6,{...s,...patch}),6);
});
function mock(){
  const calls=[];let tick=0;
  let sequence=0,player;
  const io={valid:()=>true,seek:async t=>{tick=t;calls.push(t);return true;},aim:id=>{calls.push(id);sequence++;player=id;return true;},
    camera:()=>({sequence,player}),atPause:()=>true,resume:()=>!!calls.push('play'),pause:()=>!!calls.push('pause'),tick:()=>tick,wait:async()=>{tick+=16;}};
  return {io,calls,runner:new FocusReplay(io)};
}
test('killer POV returns paused to original player and opener preview stops on the last tick',async()=>{
  for(const kind of ['errors','death']){
    const {runner,calls}=mock(),death=kind==='death';
    const clip=coach.clip(example(),kind,death?200:160);
    assert(await runner.run(clip));
    assert.deepEqual(calls,death?[0,'other','play','pause',0,'own']:[64,'own','play','pause',192]);
    assert.equal(runner.active,null);
  }
});
test('cancel, manual seek and failed camera confirmation never trigger a stale return',async()=>{
  for(const action of ['cancel','seek','camera']){
    const {runner,io,calls}=mock();
    if(action==='cancel')io.wait=async()=>runner.cancel();
    if(action==='seek')io.tick=()=>2000;
    if(action==='camera')io.camera=()=>({sequence:1,player:'other'});
    assert.equal(await runner.run(coach.clip(example(),'death',200)),false);
    assert(!calls.includes('own'));
    if(action==='camera')assert(!calls.includes('play'));
  }
});
test('a dropped spectator command is retried both on entry and on return',async()=>{
  const {runner,io,calls}=mock();
  const aim=io.aim;
  const missed=new Set();
  io.aim=id=>{
    if(missed.has(id))return aim(id);
    missed.add(id);calls.push('miss '+id);return true;
  };
  let pos=0;
  io.wait=async ms=>{if(ms===25)pos+=16;};
  io.tick=()=>pos;
  assert(await runner.run(coach.clip(example(),'death',200)));
  assert.deepEqual(calls,[0,'miss other','other','play','pause',0,'miss own','own']);
});
test('camera retries stop on cancel or movement and reject a stale matching GSI packet',async()=>{
  for(const action of ['cancel','moved','stale']){
    const {runner,io,calls}=mock();
    io.camera=()=>({sequence:7,player:'other'});
    let waiting=0;
    io.wait=async()=>{waiting++;if(action==='cancel')runner.cancel();};
    io.atPause=()=>action!=='moved'||!waiting;
    assert.equal(await runner.run(coach.clip(example(),'death',200)),false);
    assert.equal(calls.filter(x=>x==='other').length,action==='stale'?4:1);
    assert(!calls.includes('play'));
  }
});
