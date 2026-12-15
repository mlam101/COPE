'use strict';
require('./overlay-fixture.cjs')(async ({ read, wc, until, calls, tick, assert }) => {
  const count = () => read("Number($('upCount').textContent)");
  const click = selector => read("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const seek = async pos => {
    wc.send('sync', { anchorTick: pos, anchorTime: Date.now(), rate: 0, netcon: true, gsiAge: 0 });
    await until('lastFrameTick === ' + pos);
  };
  await read(`(() => {
    const d = O.analysis.duels[0];
    const rows = [
      ['2', 'Alpha', 'won'], ['3', 'Bravo', 'lost'], ['2', 'Alpha', 'lost'],
      ['4', '<Charlie>', 'lost'], ['3', 'Bravo', 'traded'], ['4', '<Charlie>', 'unresolved'],
      ['5', 'Delta', 'died_to_other'], ['6', 'Echo', 'enemy_killed_by_other']
    ].map(([enemy, enemyName, outcome], i) => {
      const t = ${tick} + (i + 1) * 640;
      return { ...d, id: i+1, enemy, enemyName, outcome, startTick:t-120, firstContactTick:t,
        lastContactTick:t+20, endTick:t+80, shots:[] };
    });
    O.analysis = { ...O.analysis, duels: rows.reverse() };
    renderFrame();
  })()`);
  assert.equal(await count(), 8);
  assert.equal(await read("document.querySelector('.up-row b').textContent"), 'Alpha');
  assert.equal(await read("$('upList').scrollHeight > $('upList').clientHeight"), true);
  assert.equal(await read("$('upList').querySelector('charlie')"), null);
  await click('#upFilter');
  await click('#upEnemies [data-value="3"]');
  assert.equal(await count(), 2);
  await click('#upEnemies [data-value="2"]');
  assert.equal(await count(), 4);
  await click('#upResults [data-value="lost"]');
  assert.deepEqual(await read("Array.from(document.querySelectorAll('.up-row b'), el => el.textContent)"), ['Bravo', 'Alpha']);
  assert.ok(await read("$('duelBody').textContent.includes('Bravo')"));
  await read("document.querySelector('.up-row').click(); document.querySelector('.up-row').click()");
  await until("!document.querySelector('.up-row').disabled");
  assert.deepEqual(calls.filter(([key]) => key === 'demo:watchDuel'), [['demo:watchDuel', '1', 2, tick + 1280]]);
  await seek(tick + 1280);
  assert.equal(await count(), 1);
  await seek(tick + 1921);
  assert.equal(await count(), 0);
  assert.ok(await read("!!document.querySelector('.up-empty')"));
  await seek(tick);
  assert.equal(await count(), 2);
  const switchCamera = async id => read(`O.analysis = { ...O.analysis, player: {steamid:'${id}',name:'Player ${id}'} }; renderFrame();`);
  await switchCamera('2');
  assert.equal(await count(), 8);
  await switchCamera('1');
  assert.equal(await count(), 2);
  await click('#upToggle');
  assert.ok(await read("$('upList').hidden && $('upChoices').hidden"));
  await click('#upFilter');
  assert.ok(await read("!$('upList').hidden && !$('upChoices').hidden"));
  await click('#upClear');
  assert.equal(await count(), 8);
  await read(`(() => {
    const inside = { speed: 30, limit: 73, accurateForMs: 0 };
    const over = { speed: 102, limit: 73 };
    const shots = [
      [inside, inside, inside, { ...inside, airborne: true }],
      [over, inside, inside], [{ ...inside, taggedSlowdown: true }],
      [{ ...inside, speed: null }, inside], [over, over, inside]
    ];
    O.analysis = { ...O.analysis, duels: O.analysis.duels.map(d => ({ ...d, shots: shots[d.id-1] || [] })) };
    renderFrame();
  })()`);
  assert.deepEqual(await read("Array.from(document.querySelectorAll('.up-ratio'), el => el.textContent)"),
    ['●3/4', '◆2/3', '●1/1', '?1/1', '◆1/3', '—', '—', '—']);
  const hover = () => read("document.querySelector('.up-row b').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
  await hover();
  assert.ok(await read("!$('upTip').hidden && $('upTip').innerText.includes('≈0 ms')"));
  assert.equal(await read("document.querySelector('.up-sequence').textContent"), '●●●▲');
  const point = await read(`(() => {
    const r = document.querySelector('.up-ratio').getBoundingClientRect();
    return { x: Math.round(r.x + 8), y: Math.round(r.y + r.height / 2) };
  })()`);
  wc.sendInputEvent({ type: 'mouseMove', ...point });
  await until("document.querySelector('.up-row:hover')?.dataset.index === '0'");
  await read("$('upList').scrollTop = 32");
  await until("!$('upTip').hidden && $('upTip').innerText.includes('#2 · Bravo')");
  assert.ok(await read("$('upTip').getBoundingClientRect().left > $('w-duel').getBoundingClientRect().right"));
  wc.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
  await until("$('upTip').hidden");
  await click('#upMovement [data-value="air"]');
  assert.ok(await read("$('upTip').hidden"));
  assert.equal(await count(), 1);
  await click('#upClear');
  await click('#upMovement [data-value="firstIn"]');
  assert.equal(await count(), 2);
  await click('#upMovement [data-value="firstOut"]');
  assert.equal(await count(), 2);
  assert.equal(await read("document.querySelector('#upMovement [data-value=firstIn]').getAttribute('aria-pressed')"), 'false');
  await hover();
  assert.ok(await read("$('upTip').innerText.includes('+29.0 u/s')"));
  await click('#upMovement [data-value="low"]');
  assert.equal(await count(), 1);
  await click('#upClear');
  await click('#upMovement [data-value="perfect"]');
  assert.equal(await count(), 1);
  await click('#upMovement [data-value="tagged"]');
  await click('#upEnemies [data-value="2"]');
  await click('#upResults [data-value="lost"]');
  assert.equal(await count(), 1);
  await switchCamera('2');
  assert.equal(await count(), 8);
  await switchCamera('1');
  assert.equal(await count(), 1);
  await click('.up-ratio');
  await until("!document.querySelector('.up-row').disabled");
  assert.deepEqual(calls.filter(([key]) => key === 'demo:watchDuel').at(-1), ['demo:watchDuel', '1', 3, tick + 1920]);
  await click('#upClear');
  wc.send('overlay:edit', true);
  await until("document.querySelector('.up-row').disabled");
  wc.send('overlay:edit', false);
  await until("!document.querySelector('.up-row').disabled");
  wc.send('sync', {anchorTick:tick, anchorTime:Date.now(), rate:0, netcon:false, gsiAge:0});
  await until("document.querySelector('.up-row').disabled");
  wc.send('sync', {anchorTick:null, awaitingSeek:true, rate:0, netcon:true});
  await until("$('upcoming').hidden");
  await seek(tick);
  await until("!document.querySelector('.up-row').disabled");
  await click('#upResults [data-value="lost"]');
  assert.equal(await count(), 3);
  await read("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))");
  return ['#w-duel'];
});
