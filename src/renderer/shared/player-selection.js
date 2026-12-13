'use strict';

function onPlayerSelection(apply) {
  let staged = null;
  api.on('demo:loaded', () => { staged = null; });
  api.on('player:loading', () => { staged = null; });
  api.on('player:stage', payload => {
    staged = payload;
    api.playerReady(staged.generation);
  });
  api.on('player:commit', ({ generation, sync }) => {
    const analysis = staged?.generation === generation && staged.analysis;
    if (!analysis) return;
    staged = null;
    apply(analysis, sync);
  });
}
