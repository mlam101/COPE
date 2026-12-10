#!/usr/bin/env node
'use strict';
// Headless analysis:  node scripts/analyze-cli.js match.dem [--player <name|steamid>] [--json out.json]
//                     node scripts/analyze-cli.js --sample
const fs = require('fs');
const { loadDemo } = require('../src/core/demo-loader');
const { sampleMatch } = require('../src/core/synthetic');
const { analyzePlayer } = require('../src/core/analyze');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const file = args.find((a) => !a.startsWith('--') && a !== opt('--player') && a !== opt('--json'));

let src;
if (args.includes('--sample')) src = sampleMatch();
else if (file) { const t = Date.now(); src = loadDemo(file); console.error(`parsed events in ${Date.now() - t} ms`); }
else { console.error('usage: analyze-cli.js <demo.dem> [--player name|steamid] [--json out.json] | --sample'); process.exit(2); }

const { raw, tickSource } = src;
console.log(`${raw.meta.file} · ${raw.meta.map} · ${raw.rounds.length} rounds`);
const want = opt('--player');
const player = want ? raw.players.find((p) => p.steamid === want || p.name.toLowerCase() === want.toLowerCase()) : null;
if (!player) {
  console.log('\nPlayers:');
  for (const p of raw.players) console.log(`  ${p.steamid}  ${p.name}  (team ${p.team})`);
  if (!want) { console.log('\nRe-run with --player <name|steamid>'); process.exit(0); }
  console.error(`player "${want}" not found`); process.exit(1);
}
const t = Date.now();
const res = analyzePlayer(raw, player.steamid, tickSource);
console.error(`analyzed in ${Date.now() - t} ms`);
const s = res.summary, p = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
console.log(`\n${player.name}: ${s.duels} duels  ${s.won}W ${s.lost}L ${s.traded}T  win ${p(s.winRate)}  acc ${p(s.accuracy)}  HS ${p(s.hsRate)}  first-shot ${p(s.firstShotAccuracy)}`);
console.log(`accurate-speed shots ${p(s.accurateShotPct)}  counter-strafed ${p(s.counterStrafeRate)}  acc still/moving ${p(s.accuracyWhenStill)}/${p(s.accuracyWhenMoving)}  median TTK ${s.medianTimeToKillMs ?? '–'}ms\n`);
console.log(' #  rd  opponent          weapon          result      shots  hits  1st-spd  move');
for (const d of res.duels) {
  console.log(`${String(d.id).padStart(2)}  ${String(d.round).padStart(2)}  ${d.enemyName.slice(0, 16).padEnd(16)}  ${String(d.weapon).padEnd(14)}  ${d.outcome.padEnd(10)}  ${String(d.shotsFired).padStart(5)}  ${String(d.hits).padStart(4)}  ${String(d.firstShotSpeed ?? '–').padStart(7)}  ${d.counterStrafe ?? '–'}`);
}
if (opt('--json')) { fs.writeFileSync(opt('--json'), JSON.stringify(res, null, 1)); console.log(`\nwrote ${opt('--json')}`); }
