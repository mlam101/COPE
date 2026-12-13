'use strict';
require('./overlay-fixture.cjs')(async ({ read, calls, until, assert }) => {
  assert.equal(await read("getComputedStyle(document.getElementById('pb')).display"), 'grid');
  const positions = await read("Array.from(document.querySelectorAll('#pb [data-seek]'), b => { const r = b.getBoundingClientRect(); return [r.left, r.top]; })");
  for (let i = 0; i < 6; i += 2) {
    assert.equal(positions[i][1], positions[i + 1][1]);
    assert.ok(positions[i][0] < positions[i + 1][0]);
    if (i) assert.ok(positions[i][1] > positions[i - 2][1]);
  }
  assert.deepEqual(await read("Array.from(document.querySelectorAll('#pb [data-seek]'), b => +b.dataset.seek)"), [-10, 10, -5, 5, -2, 2]);
  assert.ok(await read("document.querySelector('[data-k=M1]').classList.contains('on')"));
  const labels = await read("layoutImpacts([{x:100,damage:12,drop:40},{x:108,damage:8,drop:0}],30,800)");
  assert.equal(labels.length, 2);
  assert.notEqual(labels[0].row, labels[1].row);
  await read("document.querySelector('[data-seek=\"-5\"]').click(); document.querySelector('[data-step=\"1\"]').click()");
  await until("document.querySelector('#spark').width > 0");
  assert.ok(calls.some(([channel, delta]) => channel === 'demo:seek' && delta === -5));
  assert.ok(calls.some(([channel, delta]) => channel === 'demo:step' && delta === 1));
  return ['#w-speed', '#w-keys', '#pb'];
});
