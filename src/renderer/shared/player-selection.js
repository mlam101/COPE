'use strict';

function onPlayerSelection(apply) {
  const prepared = new Map();
  let staged = null;
  api.on('demo:loaded', () => { prepared.clear(); staged = null; });
  api.on('player:prepare', ({ loadId, analysis }) => {
    const id = analysis.player.steamid;
    prepared.set(id, analysis);
    api.playerCached(loadId, id);
  });
  api.on('player:loading', () => { staged = null; });
  api.on('player:stage', payload => {
    staged = payload;
    api.playerReady(staged.generation);
  });
  api.on('player:commit', ({ generation, steamid, sync }) => {
    const analysis = steamid ? prepared.get(steamid) : staged?.generation === generation && staged.analysis;
    if (!analysis) return;
    staged = null;
    apply(analysis, sync);
  });
  return (id) => prepared.get(id);
}
