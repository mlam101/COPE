'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/core/goals');
const review = require('../src/core/review');
const { text } = require('../src/i18n/messages');
const demo = (key, rate) => ({ key, map: 'de_cache', duels: Array.from({length:100},(_,i) =>
  ({id:i+1,speed:i<rate,side:3,weapon:'ak47',angle:1.6,delay:201,outcome:i<rate?'won':'lost'})) });
const block = (rate, start=0) => Array.from({length:5}, (_,i)=>demo(i+start,rate));

test('personal targets make small improvements across the entire range without demanding perfection',()=>{
  for (let rate=0;rate<=100;rate++) {
    const {target}=G.evaluate([...block(100),...block(rate,5)],{metric:'first'});
    assert(target >= rate && target <= rate + 3);
    if(rate<99) assert(target>rate && target<100);
    if(rate<10) assert(target<=rate+1);
  }
  assert.equal(G.evaluate(block(20),{metric:'first'}).target,22);
  assert.equal(G.evaluate(block(95),{metric:'first'}).target,96);
  assert.equal(G.evaluate(block(80).slice(0,1),{metric:'first'}).target,81);
  assert.equal(G.evaluate([],{metric:'delay'}).target,null);
  assert.deepEqual(G.recommend([],[]),[]);
});
test('recommendations diversify practice, exclude active metrics and skip saturated measurements',()=>{
  const results=G.recommend(block(50),[]);
  assert.equal(results.length,3);
  assert.equal(new Set(results.map(r=>r.group)).size,3);
  const rest=G.recommend(block(100),[{metric:'angle'}]);
  assert(rest.every(x=>!['first','win','angle'].includes(x.metric)));
  assert(G.recommend([demo('a',100)],[]).every(x=>x.target!==x.recent.value));
});
test('future tracking uses first eligible new recordings and respects side, map, weapon and time bounds',()=>{
  const config={metric:'delay',target:190,n:3,seen:[0,1,2,3,4],side:'3',weapon:'ak47',map:'de_cache'};
  const list=block(50);
  assert.equal(G.evaluate(list,config).tracked.value,null);
  const more=block(80,5);
  more[0].map='de_nuke';
  more[1].duels[0].side=2;
  more[1].duels[1].weapon='awp';
  for(const d of more[1].duels) d.delay=169;
  const g=G.evaluate([...list,...more],config);
  assert.deepEqual(g.tracked.keys,[6,7,8]);
  assert.equal(g.tracked.count,298);
  assert.equal(g.tracked.value,201);
  assert.equal(g.achieved,false);
  assert.equal(g.misses.length,200);
  assert(G.evaluate([...list,...more],{...config,target:202}).achieved);
});
test('fractional angles, weighted accuracy, absent measurements and legacy windows',()=>{
  const history=[{key:'a',duels:[{shots:10,hits:2,angle:0.6},{shots:2,hits:1,angle:0.8},{shots:0,hits:0,angle:null}]}];
  assert.equal(G.evaluate(history,{metric:'angle'}).recent.value,0.7);
  assert.equal(G.evaluate(history,{metric:'accuracy'}).recent.value,25);
  assert.equal(G.evaluate(history,{metric:'accuracy'}).recent.count,12);
  assert.equal(G.evaluate(history,{metric:'counter'}).recent.value,null);
  assert.equal(G.evaluate(block(54),{metric:'win',n:3,legacy:true,target:60}).tracked.keys.length,3);
});
test('team and utility evidence excludes allies, unknown effects, ambiguous damage and last-player deaths',()=>{
  const roster=[{id:'me',team:3},{id:'ally',team:3},{id:'enemy',team:2}];
  const r={n:1,roster,result:3,advantage:[{t:1,ct:2,tick:2},{t:1,ct:3,tick:3}],
    trades:[{victim:'ally',near:['me'],trader:'me',known:true,tick:7},{victim:'me',near:[],known:true,tick:9}],
    steps:[{tick:7,t:1,ct:1},{tick:9,t:1,ct:0}],unused:[{id:'me',items:['smokegrenade']}],
    utilityThrows:[{kind:'flashbang',blinds:[{id:'ally'}]},{kind:'flashbang'},{kind:'flashbang',blinds:[{id:'enemy'}]},
      {kind:'hegrenade',hits:[{victim:'enemy',hpDamage:20},{victim:'me',hpDamage:10}]},
      {kind:'inferno',ambiguous:true}].map((e,i)=>({...e,id:'me',effect:{},tick:i+2,start:i+1}))};
  const events=G.events({rounds:[r]},review).me;
  const read=metric=>G.evaluate([{events,key:'a'}],{metric}).recent;
  assert.equal(read('trade').value,100);
  assert.equal(read('convert').count,1);
  assert.equal(read('isolated').count,0);
  assert.equal(read('flash').value,50);
  assert.equal(read('damage').value,20);
  assert.equal(read('use').value,0);
});
test('all five categories expose three localized goal types and explanations',()=>{
  assert.equal(G.groups.length,5);
  for(const [i] of G.groups.entries())assert.equal(G.ids.filter(k=>G.spec(k).group===i).length,3);
  for(const k of G.ids){
    const {title,tip}=G.spec(k);
    for(const s of [title,tip]){
      assert.equal(text(s,'en'),s);
      assert.notEqual(text(s,'fr'),s);
    }
  }
});

test('same demos can highlight different practice areas for different players',()=>{
  const results = variant => {
    const rows = block(60);
    rows[0].duels.forEach((d,i) => {
      if (variant === 'aim') d.angle = .5;
      if (variant === 'movement') d.speed = i < 95;
    });
    return G.recommend(rows,[])[0].metric;
  };
  assert.equal(results('aim'),'angle');
  assert.equal(results('movement'),'first');
});
test('a short recording gets a provisional first step and keeps its examples after adoption',()=>{
  const h = demo('one', 2);
  h.duels.length=6;
  const [g] = G.recommend([h],[]);
  assert.equal(g.metric,'first');
  assert.equal(g.target,34);
  const active = G.evaluate([h],{metric:'first',target:g.target,n:5,baseline:['one'],seen:['one']});
  assert.equal(active.tracked.count,0);
  assert.equal(active.misses.length,4);
});
