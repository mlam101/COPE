'use strict';
const versions = require('../core/weapon-versions');
const { parentPort, workerData } = require('node:worker_threads');
const { loadDemo, movementColumns } = require('../core/demo-loader');
const { packMovement, movementReader } = require('../core/movement-samples');
const { analyzePlayer } = require('../core/analyze');
const { withSharedPositions } = require('../core/batch');
const { compact } = require('../core/review');
const dp =
  process.platform === 'win32' && process.arch === 'x64'
    ? require('../native/demoparser2.win32-x64-msvc.node')
    : require('@laihoe/demoparser2');

function build(file, prepared, loaded) {
  const { raw, buffer, tickSource } = prepared
    ? { buffer: require('node:fs').readFileSync(file) }
    : loaded ?? loadDemo(file);
  const rounds = prepared?.rounds ?? raw.rounds;
  const key = require('node:crypto').createHash('sha256').update(buffer).digest('hex');
  if (!rounds.length) throw Error('Missing rounds');
  const ticks = rounds.map((r) => r.freezeEndTick + 8);
  const roundAt = new Map(ticks.map((tick, i) => [tick, rounds[i].index + 1]));
  const sides = new Map();
  for (const p of dp.parseTicks(buffer, ['team_num', 'is_alive'], ticks)) {
    if (!p.is_alive || !p.steamid || ![2, 3].includes(p.team_num)) continue;
    if (!sides.has(p.steamid)) sides.set(p.steamid, new Map());
    sides.get(p.steamid).set(roundAt.get(p.tick), p.team_num);
  }
  if (prepared) {
    for (const player of prepared.players)
      for (const duel of player.duels) duel.side = sides.get(player.steamid)?.get(duel.r);
    return { key, weaponData: prepared.weaponData, map: prepared.map, rounds: rounds.length, players: prepared.players };
  }
  const { meta } = raw;
  const live = (e) =>
    rounds.some((r) => r.freezeEndTick <= e.tick && e.tick <= (r.endTick ?? r.nextStartTick ?? meta.lastTick));
  const active = new Set([
    ...sides.keys(),
    ...raw.fires.filter(live).map((e) => e.steamid),
    ...raw.deaths.filter(live).flatMap((e) => [e.attacker, e.victim]),
  ]);
  const roster = raw.players.filter((p) => active.has(p.steamid));
  if (!roster.length) throw Error('Missing roster');
  const ids = roster.map((p) => p.steamid);
  const sparse = withSharedPositions(raw, tickSource),
    samples = new Map();
  const length = meta.lastTick + 1,
    group = Math.min(4, Math.floor(720000 / length));
  if (group > 0 && length * ids.length <= 3600000) {
    const all = Array.from({ length }, (_, i) => i);
    for (let i = 0; i < ids.length; i += group) {
      const part = ids.slice(i, i + group);
      const columns = movementColumns(file, part, all, meta.buttonsProp, true);
      for (const id of part)
        if (columns[id]?.tick?.length)
          samples.set(id, movementReader(packMovement(columns[id], meta.buttonsProp), meta.tickrate));
    }
  }
  const source = (wanted, players) =>
    !players || wanted.at(-1) >= length || !players.every((id) => samples.has(id))
      ? sparse(wanted, players)
      : { get: (tick) => ({ get: (id) => samples.get(id)?.at(tick) }) };
  const players = roster.map(({ steamid, name }) => {
    const analysis = analyzePlayer(raw, steamid, source);
    return { steamid, name, duels: analysis.duels.map((d) => compact(d, sides.get(steamid)?.get(d.round))) };
  });
  return { key, weaponData: versions.identity(meta.weaponData), map: meta.map, rounds: rounds.length, players };
}
if (parentPort && require.main === module) parentPort.postMessage(build(workerData.file, workerData.prepared));
module.exports = { build };
