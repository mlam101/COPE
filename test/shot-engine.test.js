'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/core/shot-engine');
const { buildMatch } = require('./fixtures/match-generator');
const { analyzePlayer, matchShotsToHits, DEFAULTS } = require('../src/core/analyze');
const Stats = require('../src/core/stats');

const awp = { verdict_source:'fb', on_ground:'1', burst_shot:'1', rate:'64',
  base:'0.002', cost:'0.05385', penalty:'0.007828522', plain:'0.34539',
  final:'0.34539', start:'2', end:'5', index:'0' };

test('identical scoped AWP penalties have the same wait independent of history', () => {
  for (const verdict of ['accurate','recovering']) {
    const r = engine.assessRecovery({...awp, verdict});
    assert.equal(r.ticks,1);
    assert.equal(r.remainingMs,15.625);
    assert.equal(engine.assessRecovery({...awp,verdict,penalty:'0.007385'}).ticks,0);
  }
});

test('recovery requires an isolated, credible measurement on a burst opener', () => {
  for (const fields of [{burst_shot:'2'},{verdict:'moving'},{verdict:'in_air'},
    {on_ground:'0'},{recovery_skip:'stance'},{verdict_source:'speed'},
    {cost:'0'},{index:''},{penalty:'0.001'},{rate:0},{plain:'nan'}]) {
    assert.equal(engine.assessRecovery({...awp,verdict:'accurate',...fields}),null);
  }
});

test('a revised opener reaches counters and keeps the original verdict and speed', () => {
  const a=analyze({...awp, verdict:'accurate',base:'0.00641',cost:'0.0078',penalty:'0.039480794',
    plain:'0.368',final:'0.506',recent_event:'landing',event_ms:'281.2'});
  const s=a.duels[0].shots[0];
  assert.equal(s.verdict,'recovering');
  assert.equal(s.officialVerdict,'accurate');
  assert.equal(s.recovery.remainingMs,609.375);
  assert.equal(s.sinceCauseMs,281.2);
  assert.equal(s.withinLimit,true);
  assert.equal(a.summary.counters.all.recovering,1);
  assert.equal(a.summary.cope.all.burstReadyPct,0);
});

test('recoil stays constant during the firing cycle before its decay', () => {
  const params={rate:64, index:7, start:2, end:5, plain:0.368, final:0.506};
  assert.equal(engine.recoveryTicks(0.023362629-0.00641,0.0007801,{...params,hold:6}),36);
  assert.equal(engine.recoveryTicks(0.023362629-0.00641,0.0007801,params),34);
});

function analyze(fields) {
  const match = buildMatch({ players: [{ steamid:'me', name:'Me', team:2 }, { steamid:'a', name:'Enemy', team:3 }],
    me:'me', rounds:1, duels:[{round:0, enemy:'a', at:10, dist:900, weapon:'ak47', enemyWeapon:'ak47',
      move:'counter', shots:[{dt:0,hit:true}], enemyShots:[]}] });
  const {raw, tickSource} = match;
  const fire = raw.fires.find(f => f.steamid === 'me');
  const rows = [{steamid:'me', tick:String(fire.tick), weapon:'weapon_ak47', threshold:'73.10', speed:'73.10',
    max_speed:'215', on_ground:'1', within_limit:'1', burst_shot:'1', verdict_source:'fb', ...fields}];
  engine.annotate(raw.fires,{rows, index:engine.indexRows(rows)},raw.players);
  return analyzePlayer(raw,'me',tickSource);
}

test('a rounded speed at the limit can carry a movement penalty and hit', () => {
  const result = analyze({verdict:'moving',ms_too_early:'46.9'});
  for (const s of [result.fireMarks[0],result.duels[0].shots[0]]) {
    assert.equal(s.speed,73.1);
    assert.equal(s.withinLimit,true);
    assert.equal(s.shotAccurate,false);
    assert.equal(s.tooEarlyMs,46.9);
    assert.equal(s.hit,true);
  }
  assert.equal(result.summary.cope.all.readyPct,0);
  assert.equal(result.summary.cope.all.burstReadyPct,0);
  assert.equal(result.summary.cope.all.inaccuratePct,0);
});
test('recovery and airborne verdicts survive the duel projection and batch aggregation', () => {
  const a = analyze({verdict:'recovering',cause:'landing',ms_since_cause:'281.2',speed:'12.94'});
  const b = analyze({verdict:'in_air',speed:'22.49',on_ground:'0',burst_shot:'7'});
  const c = analyze({verdict:'accurate',speed:'62.31'});
  assert.equal(a.duels[0].shots[0].sinceCauseMs,281.2);
  assert.equal(b.duels[0].shots[0].airborne,true);
  const counters=[a,b,c].map(x=>x.summary.counters.all).reduce(Stats.mergeCounters);
  assert.equal(counters.recovering,1);
  assert.equal(Stats.rates(counters).burstReadyPct,0.5);
  assert.equal(Stats.rates(counters).readyPct,1/3);
});
test('ambiguous and unavailable verdicts are excluded from mechanical rates', () => {
  const a=analyze({verdict:'at_limit',verdict_source:'speed'});
  assert.equal(a.summary.cope.all.readyPct,null);
  assert.equal(a.fireMarks[0].shotAccurate,null);
  const row={steamid:'123',tick:'10',weapon:'awp',verdict:'accurate'};
  assert.equal(engine.indexRows([row,row]).get('123|10|awp'),null);
});
test('shot mode takes precedence over the post-shot unscoped AWP', () => {
  const row={steamid:'123',tick:'96699',weapon:'weapon_awp',scoped:'1',threshold:'34.00',max_speed:'100',
    speed:'30.17',verdict:'recovering',cause:'scoped',ms_since_cause:'125.0'};
  const fires=[{tick:96699,weapon:'awp',steamid:'123'}];
  engine.annotate(fires,{rows:[row],index:engine.indexRows([row])},[]);
  const m=fires[0].measurement;
  assert.equal(m.scoped,true);
  assert.equal(m.limit,34);
  assert.equal(m.recoveryCause,'scoped');
  assert.equal(m.sinceCauseMs,125);
});
test('the MP9 shot on the damage tick wins over the previous bullet, ignoring friendly fire', () => {
  const fires=[21173,21177].map(tick=>({tick,steamid:'me',weapon:'mp9'}));
  const hurt={tick:21177,attacker:'me',attackerTeam:2,victim:'a',victimTeam:3,weapon:'mp9',dmg:14};
  const shots=matchShotsToHits(fires,[hurt,{...hurt,victimTeam:2},{...hurt,dmg:0}],'me',DEFAULTS);
  assert.deepEqual(shots.map(s=>s.hits.length),[0,1]);
});
