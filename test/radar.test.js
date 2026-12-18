'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calibration,expandBlock,texture,loadOverview,loadPreview,previewPng}=require('../src/main/radar-assets');
const {RadarService,readPositions}=require('../src/main/radar-service');
const G=require('../src/core/radar');

test('Library previews accept only embedded 360p PNGs and safe map names', () => {
  const resource = Buffer.alloc(80);
  resource.writeUInt32LE(24);
  Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(resource,24);
  resource.writeUInt32BE(640,40);
  resource.writeUInt32BE(360,44);
  assert.equal(previewPng(resource), 'data:image/png;base64,'+resource.subarray(24).toString('base64'));
  resource.writeUInt32BE(65535,40);
  assert.throws(() => previewPng(resource));
  assert.throws(() => previewPng(Buffer.alloc(10)));
  assert.throws(() => loadPreview('', '../de_mirage'));
});
test('Map availability is independent of preview availability', t => {
  const fs = require('node:fs'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cope-availability-'));
  t.after(() => fs.rmSync(root, {force:true, recursive:true}));
  const game = path.join(root,'common','CS2','game','csgo');
  assert.equal(loadPreview(null,'de_any').state, 'no-game');
  assert.equal(loadPreview(game,'de_any').state, 'unknown');
  fs.mkdirSync(path.join(game,'maps'), {recursive:true});
  assert.equal(loadPreview(game,'de_any').state, 'missing');
  fs.writeFileSync(path.join(game,'maps','de_any.vpk'), 'fixture');
  assert.deepEqual(loadPreview(game,'de_any'), {state:'available'});
  assert.equal(loadPreview(game,'workshop/123/de_any').state, 'missing');
});
test('Cache projects world coordinates into the 1024 reference frame, Y up',()=>{
  const map=calibration('"pos_x" "-2000" "pos_y" "3250" "scale" "5.5"');
  assert.deepEqual(G.project(map,-2000,3250),[0,0]);
  assert.deepEqual(G.project(map,-453.2329,1125.765).map(Math.round),[281,386]);
  assert.deepEqual(G.project(map,3632,-2382),[1024,1024]);
  assert.equal(G.floor(map,-800),'upper');
});
test('Nuke changes floors at the lower AltitudeMax, independently of zoom',()=>{
  const map=calibration('"pos_x" "-3453" "pos_y" "2887" "scale" "7" "verticalsections" { "lower" { "AltitudeMax" "-495" } }');
  assert.equal(G.floor(map,-488.89),'upper');
  assert.equal(G.floor(map,-495),'upper');
  assert.equal(G.floor(map,-496.08),'lower');
  assert.deepEqual(G.project(map,-2753,2187),[100,100]);
});
test('radar fits both trails with uniform scale and preserves the zoom anchor',()=>{
  const full=G.fit([],600,300);
  assert.deepEqual(full,{x:512,y:512,scale:300/1024});
  const v=G.fit([[191,404],[428,574]],279,250);
  assert.ok(v.scale>full.scale);
  assert.equal(v.x,309.5);
  assert.ok((428-v.x)*v.scale<=279/2-24+1e-8);
  const z=G.zoom(v,60,-100,2);
  assert.equal(z.x+60/z.scale,v.x+60/v.scale);
  assert.equal(z.y-100/z.scale,v.y-100/v.scale);
});
test('missing ticks and eliminated players have no marker',()=>{
  const t={values:Float32Array.from([0,10,20,90,3, 10,20,30,40,0])};
  assert.deepEqual(G.sample(t,0),{x:0,y:10,z:20,yaw:90,team:3});
  for(const i of [-1,1,2]) assert.equal(G.sample(t,i),null);
  assert.equal(G.sample(undefined,0),null);
});
test('LZ4 overlap and truncated or unsupported overview resources',()=>{
  assert.equal(expandBlock(Buffer.from([0x11,65,1,0]),6).toString(),'AAAAAA');
  assert.throws(()=>expandBlock(Buffer.from([0x10,65,0,0]),5));
  assert.throws(()=>expandBlock(Buffer.from([0x10,65,1,0]),4));
  assert.throws(()=>texture(Buffer.alloc(100)));
  assert.throws(()=>calibration('"pos_x" "25" "pos_y" "24" "scale" "0"'));
  assert.throws(()=>loadOverview('','../cache'));
});
test('work queue skips superseded positions and closes cleanly',async()=>{
  const radar=new RadarService();
  const first=radar.request({file:'',start:0,end:999999});
  const second=radar.request({file:'',start:0,end:999999});
  const third=radar.request({file:'',start:0,end:999999});
  assert.equal(await second,null);
  assert.equal(radar.queue.size,1);
  radar.close();
  assert.deepEqual(await Promise.all([first,third]),[null,null]);
});
const donk={name:'donk',steamid:'76561198386265483'};
const demo=process.env.COPE_CACHE_DEMO;
test('donk Cache duel 17 at contact, direct demo read',{skip:!demo?.endsWith('spirit-vs-nemiga-m1-cache.dem')},()=>{
  const data=readPositions({file:demo,players:[donk],start:55794,end:55796});
  const p=G.sample(data.tracks[0],1);
  assert.ok(Math.abs(p.x+453.233)<0.01 && Math.abs(p.y-1125.765)<0.01);
});
const nuke=process.env.NUKE_DEMO;
test('donk Nuke duel 40 ramp crossing in consecutive ticks',{skip:!nuke?.endsWith('spirit-vs-nemiga-m2-nuke.dem')},()=>{
  const data=readPositions({file:nuke,players:[donk],start:153767,end:153768});
  const t=data.tracks[0];
  assert.equal(G.floor({split:-495},G.sample(t,0).z),'upper');
  assert.equal(G.floor({split:-495},G.sample(t,1).z),'lower');
});
