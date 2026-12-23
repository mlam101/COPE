'use strict';
const fs = require('node:fs');
const path = require('node:path');

module.exports = function seedMatchCache(profile, file, raw, players) {
  // The dashboard also opens the match view. Supply the same synthetic match
  // there so the parser never tries to decode the placeholder file as a demo.
  const stat = fs.statSync(file);
  const key = require('node:crypto').createHash('sha256')
    .update(JSON.stringify([file, stat.size, stat.mtimeMs])).digest('hex');
  const match = {
    ...raw, key, file, tr: raw.meta.tickrate, tracks: {}, step: 8,
    smokeShots: [], effects: [], plants: [], thrown: [], purchases: [], blind: [],
  };
  match.rounds = raw.rounds.map(r => {
    const round = {
      n: r.index + 1, start: r.freezeEndTick, end: r.endTick ?? raw.meta.lastTick,
      roster: players.map(p => ({id: p.steamid, team: p.team})), buys: [], unused: [],
    };
    return { ...round, ...require('../../src/core/review').roundState(match, round) };
  });
  require('../../src/main/review-cache').save(path.join(profile, 'match-v1'), key, match);
};
