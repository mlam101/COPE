'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { threadBudget, readerEnv } = require('../src/main/reader-budget');
const { groupColumns, primePositions, grid } = require('../src/core/native-columns');

test('reader thread budgets leave room for interactive work and preserve explicit overrides', () => {
  const size = 1024 ** 3;
  assert.equal(threadBudget('analysis-worker', 1, 0), 1);
  assert.equal(threadBudget('analysis-worker', 32, size), 2);
  assert.ok(threadBudget('analysis-worker', 32, size*16) > threadBudget('review-worker', 32, size*16));
  assert.ok(threadBudget('review-worker', 32, size*16) > threadBudget('pool-worker', 32, size*16));
  assert.equal(readerEnv('analysis-worker', { RAYON_NUM_THREADS: '3' }).RAYON_NUM_THREADS, '3');
});

const field = (prop, values, extra = {}) => ({ prop, player:'123', values:Float64Array.from(values), ...extra });
test('reader rejects incomplete or duplicate columns', () => {
  const ticks = field('tick', [8, 9]);
  assert.throws(() => groupColumns([ticks, field('X', [10])]), /Unaligned/);
  assert.throws(() => groupColumns([ticks, ticks]), /Unexpected/);
  assert.throws(() => groupColumns([field('Y', [1])]), /Unaligned/);
});

test('one query feeds the grid, movement at shots, and team snapshots without rounding or filling gaps', () => {
  let queries = 0, missing = [];
  const reader = { parseColumns(buf, props, ticks) {
    queries++;
    assert.deepEqual(ticks.sort((a,b)=>a-b), [0,7,8,9,10,16]);
    return [field('tick',[7,8,9,10,16]), field('X',[1,2,4,5,NaN]), field('Y',[2,2,2,2,4]),
      field('Z',[3,3,3,3,3]), field('yaw',[0,0,45,46,46]), field('team_num',[3,3,3,3,3]),
      field('is_alive',[1,1,1,1,1],{boolean:true}), field('health',[100,100,100,90,90]),
      field('active_weapon_name',[0,0,1,1,1],{dictionary:['ak47','deagle']})];
  }};
  const fallback = ticks => { missing.push(...ticks); return new Map([[17,new Map()]]); };
  const shared = primePositions([{tick:10}], fallback, {lastTick:16, rounds:[{freezeEndTick:8}],count:1}, reader);
  assert.equal(queries, 1);
  assert.equal(shared.lineup[0].steamid,'123');
  assert.equal(shared.positions([10],null).get(10).get('123').weapon, 'deagle');
  assert.equal(shared.positions([10],null).get(10).get('123').vx, 64);
  assert.deepEqual([...shared.board.tracks['123'].slice(6,12)],[2,2,3,0,3,100]);
  assert.equal(shared.board.tracks['123'][12],0);
  shared.positions([8,10,17],null);
  shared.positions([17],null);
  assert.deepEqual(missing,[17]);
  assert.equal(grid(400005).step,11);
});

test('older readers, oversized requests and unavailable properties keep independent reads', () => {
  for (const [reader,count] of [[{},10],[{parseColumns:()=>{throw Error('missing')}},10],[{parseColumns:()=>assert.fail()},40000]]) {
    let calls=0;
    const shared = primePositions([{tick:8}], ticks => { calls++; return new Map(ticks.map(t=>[t,new Map()])); },
      {lastTick:64000,rounds:[],count},reader);
    assert.equal(shared.board,undefined);
    assert.ok(shared.positions([8],null).has(8));
    assert.equal(calls,1);
  }
});

test('background groups respect RAM and CPU budgets and never exceed the larger sample cap', () => {
  const { backgroundGroup } = require('../src/main/reader-budget');
  assert.equal(backgroundGroup(200000, 3, 1024**3, 32), 3);
  assert.equal(backgroundGroup(200000, 3, 16*1024**3, 4), 3);
  for (const end of [160000,200000,276800]) {
    const size = backgroundGroup(end, 2, 16*1024**3, 12);
    assert.ok(size > 2 && size*(end+1) <= 1650000);
  }
});

test('lazy duel reads use the last duplicate, exact button masks and consecutive positions', () => {
  const { duelSamples } = require('../src/core/native-columns');
  const data = [field('tick',[15,16,16,18]), field('X',[1,6,2,3]), field('Y',[1,2,1,1]), field('Z',[2,2,2,2]),
    field('is_alive',[1,1,0,1],{boolean:true}), field('buttons',[NaN,0,0,NaN],{dictionary:['18446744073709551615']})];
  const source = duelSamples(null, {buttonsProp:'buttons'}, [16,18], ['123'], assert.fail,
    {parseColumns: () => data});
  const sample = source.get(16).get('123');
  assert.equal(sample.vx, 64);
  assert.equal(sample.alive, false);
  assert.equal(sample.buttons, '18446744073709551615');
  assert.equal(source.get(18).get('123').buttons, null);
  assert.equal(source.get(18).get('123').vx, null);
  assert.equal(source.get(18).get('999'), undefined);
});

test('native transfer matches general tick reads on real movement and duel samples', {
  skip: !(process.env.COPE_CACHE_DEMO || process.env.COPE_DUST_DEMO) || process.platform !== 'win32' || process.arch !== 'x64',
}, () => {
  const { movement, duelSamples } = require('../src/core/native-columns');
  const { makeTickSource, movementColumns } = require('../src/core/demo-loader');
  const { packMovement } = require('../src/core/movement-samples');
  const { parseColumns } = require('../src/native/demoparser2.win32-x64-msvc.node');
  assert.equal(typeof parseColumns,'function');
  const meta = {buttonsProp:'usercmd_buttonstate_1',tickrate:64};
  const ids = ['76561198386265483'];
  const ticks = Array.from({length:64}, (_,i) => 5000+i*5);
  for (const file of [process.env.COPE_CACHE_DEMO,process.env.COPE_DUST_DEMO].filter(Boolean)) {
    const a = movementColumns(file,ids,ticks,meta.buttonsProp,true);
    const b = movement(file,ids,ticks,meta.buttonsProp);
    assert.ok(b[ids[0]].tick instanceof Float64Array);
    assert.deepEqual(packMovement(b[ids[0]],meta.buttonsProp),packMovement(a[ids[0]],meta.buttonsProp));
    const states = makeTickSource(file,meta.buttonsProp)(ticks,ids);
    const compact = duelSamples(file,meta,ticks,ids,() => assert.fail('unexpected fallback'));
    for (const tick of ticks) assert.deepEqual(compact.get(tick).get(ids[0]),states.get(tick)?.get(ids[0]));
  }
});
