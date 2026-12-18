'use strict';
require('./overlay-fixture.cjs')(async ({ wc, until, tick, settings }) => {
  const sync = { anchorTime: Date.now(), rate: 0, netcon: true, gsiAge: 0 };
  for (const [language, waiting, paused] of [
    ['fr', 'Attente de la confirmation de CS2', ' · pause'],
    ['en', 'Waiting for CS2 to confirm the seek', ' · paused'],
  ]) {
    wc.send('settings', { ...settings, language });
    wc.send('sync', { ...sync, awaitingSeek: true, anchorTick: null });
    await until("document.getElementById('w-speed').style.visibility === 'hidden' && document.getElementById('w-keys').style.visibility === 'hidden'");
    await until(`document.getElementById('chipText').textContent.includes('${waiting}')`);
    wc.send('sync', { ...sync, awaitingSeek: false, anchorTick: tick });
    await until(`document.getElementById('w-speed').style.visibility !== 'hidden' && document.getElementById('chipText').textContent.endsWith('${paused}')`);
  }
  return ['#chip'];
});
