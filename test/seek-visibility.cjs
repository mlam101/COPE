'use strict';
require('./overlay-fixture.cjs')(async ({ wc, until, tick }) => {
  const sync = { anchorTime: Date.now(), rate: 0, netcon: true, gsiAge: 0 };
  wc.send('sync', { ...sync, awaitingSeek: true, anchorTick: null });
  await until("document.getElementById('w-speed').style.visibility === 'hidden' && document.getElementById('w-keys').style.visibility === 'hidden'");
  await until("document.getElementById('chipText').textContent.includes('confirm')");
  wc.send('sync', { ...sync, awaitingSeek: false, anchorTick: tick });
  await until("document.getElementById('w-speed').style.visibility !== 'hidden' && document.getElementById('chipText').textContent.includes('paused')");
  return ['#chip'];
});
