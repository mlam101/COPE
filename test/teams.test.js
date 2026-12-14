'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { groupTeams } = require('../src/main/teams');
const players = ['a','b','c','extra'].map((steamid,i)=>({steamid,team:i===0 ? 2 : 3}));
const header = {players,movementRoster:['a','b','c']};
function row(tick, team_num, steamid, team_clan_name) {
  return { tick, team_num, steamid, team_clan_name, is_alive:true };
}
test('teams stay together through side changes and late joins, excluding inactive spectators',()=>{
  const squads = groupTeams(header,[
    row(40,2,'b','Blue'),row(40,3,'a','Gold'),row(40,2,'c','Blue'),
    row(20,2,'a','Gold'),row(20,3,'b','Blue'),
    row(5,2,'c','Blue'),{...row(20,3,'extra','Blue'),is_alive:false},
  ]);
  assert.deepEqual(squads,[{name:'Gold',ids:['a']},{name:'Blue',ids:['b','c']}]);
});
test('fallback respects the active player list when freeze snapshots are missing',()=>{
  assert.deepEqual(groupTeams(header,[]).map(s=>s.ids),[['a'],['b','c']]);
});
