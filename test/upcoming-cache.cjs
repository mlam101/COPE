'use strict';
// Optional, recording-specific renderer check. See docs/upcoming-duels.md.
const { loadDemo } = require('../src/core/demo-loader');
const { analyzePlayer } = require('../src/core/analyze');

require('./overlay-fixture.cjs')(async ({ read, wc, until, calls, assert }) => {
  const { raw, tickSource } = loadDemo(process.env.COPE_CACHE_DEMO);
  const player = raw.players.find(p => p.name === 'donk');
  assert.ok(player && raw.meta.map === 'de_cache', 'Expected Spirit–Nemiga on Cache');
  const analysis = analyzePlayer(raw, player.steamid, tickSource);
  assert.equal(analysis.duels.length, 71);
  // Only duel data is needed here. Skip the background movement worker.
  await read(`O.header.rounds = ${JSON.stringify(raw.rounds)};
    O.analysis = { ...${JSON.stringify(analysis)}, timeline: [] }; void 0`);
  wc.send('sync', { anchorTick: 18413, anchorTime: Date.now(), rate: 0, netcon: true });
  await until("lastFrameTick === 18413 && $('upCount').textContent === '64'");
  const click = selector => read('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const pick = key => click('#upMovement [data-value="' + key + '"]');
  await click('#upFilter');
  for (const [key, count] of Object.entries({ firstIn: 36, firstOut: 12, perfect: 26, low: 6, air: 4, tagged: 5 })) {
    await pick(key);
    assert.equal(await read("Number($('upCount').textContent)"), count, key);
    await click('#upClear');
  }
  async function check(id, sequence) {
    const selector = '.up-row[aria-label*="#' + id + ' "] .up-ratio';
    const point = await read(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + 8), y: Math.round(r.y + r.height / 2) };
    })()`);
    wc.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
    wc.sendInputEvent({ type: 'mouseMove', ...point });
    await until(`!$('upTip').hidden && $('upTip').innerText.includes('#${id} ·')`);
    assert.equal(await read("document.querySelector('.up-sequence').textContent"), sequence);
  }
  await click('#upEnemies [title="robo"]');
  await click('#upResults [data-value="won"]');
  await pick('firstOut');
  await check(27, '◆' + '●'.repeat(16));
  await click('#upClear');
  await click('#upEnemies [title="SYPH0"]');
  await click('#upResults [data-value="lost"]');
  await pick('perfect');
  await pick('tagged');
  await check(37, '●●●');
  assert.ok(await read("$('upTip').innerText.includes('0/3')"));
  await click('#upClear');
  await click('#upEnemies [title="robo"]');
  await click('#upResults [data-value="lost"]');
  await pick('air');
  assert.equal(await read("$('upCount').textContent"), '1');
  await check(17, '●●●▲');
  await click('.up-ratio');
  await until("!document.querySelector('.up-row').disabled");
  assert.deepEqual(calls.filter(([key]) => key === 'demo:watchDuel'),
    [['demo:watchDuel', player.steamid, 17, 55795]]);
  return ['#w-duel'];
});
