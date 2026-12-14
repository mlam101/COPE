'use strict';

// Freeze-end snapshots are ordered by round. CT/T changes sides at half-time,
// so anchor each squad to its members, not to the last team number in the file.
function groupTeams(header, rows) {
  const known = new Set(header.players.map(p => p.steamid));
  const rounds = new Map();
  for (const row of rows) {
    const id = String(row.steamid);
    if (!known.has(id) || !row.is_alive || ![2,3].includes(row.team_num)) continue;
    if (!rounds.has(row.tick)) rounds.set(row.tick, []);
    rounds.get(row.tick).push({...row,id});
  }
  const squads = [{name:'',ids:[]},{name:'',ids:[]}];
  const assigned = new Map();
  for (const [,lineup] of [...rounds].sort(([a],[b]) => a-b)) {
    if (!assigned.size && ![2,3].every(side=>lineup.some(p=>p.team_num===side))) continue;
    let votes=0;
    for (const p of lineup) {
      if (assigned.has(p.id)) votes += assigned.get(p.id) === p.team_num-2 ? 1 : -1;
    }
    if (assigned.size && !votes) continue;
    for (const p of lineup) {
      const index = votes<0 ? 3-p.team_num : p.team_num-2;
      if (assigned.has(p.id) && assigned.get(p.id)!==index) continue;
      const team = squads[index];
      const name = p.team_clan_name?.trim();
      if (!team.name && name && !/^(?:CT|T|Terrorists|Counter-Terrorists)$/i.test(name)) team.name=name;
      if (!assigned.has(p.id)) team.ids.push(p.id);
      assigned.set(p.id,index);
    }
    if (assigned.size===known.size) break;
  }
  if (!assigned.size) {
    const active = new Set(header.movementRoster || known);
    for (const p of header.players)
      if (active.has(p.steamid) && [2,3].includes(p.team)) squads[p.team-2].ids.push(p.steamid);
  }
  if (squads[0].name === squads[1].name) for (const s of squads) s.name='';
  return squads;
}

function readTeams(demo) {
  const ticks=demo.header.rounds.map(r=>r.freezeEndTick).filter(Number.isSafeInteger);
  let rows=[];
  if (ticks.length && require('node:fs').statSync(demo.file).size > 1024) {
    try {
      const dp=process.platform==='win32' && process.arch==='x64'
        ? require('../native/demoparser2.win32-x64-msvc.node') : require('@laihoe/demoparser2');
      rows=dp.parseTicks(demo.buffer || demo.file,['team_num','team_clan_name','is_alive'],ticks,null) || [];
    } catch { /* Older recordings can lack team properties. */ }
  }
  return groupTeams(demo.header,rows);
}
module.exports={groupTeams,readTeams};
