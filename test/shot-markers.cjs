'use strict';
require('./overlay-fixture.cjs')(async ({ wc, read, until, calls, tick, assert }) => {
  const pos = await read(`(() => {
    const box = spark.getBoundingClientRect(), shot = visibleShots.at(-1);
    return { x: box.left + shot.x, y: box.top + shot.y };
  })()`);
  wc.debugger.attach();
  const mouse = (type, options = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...pos, ...options });
  await mouse('mouseMoved');
  await until("!document.getElementById('shotHover').hidden");
  assert.ok((await read("document.getElementById('shotTitle').textContent")).includes(String(tick)));
  await mouse('mousePressed', { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { button: 'left', clickCount: 1 });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(calls.filter(([channel]) => channel === 'demo:goto'), [['demo:goto', tick, false, true]]);
  await mouse('mousePressed', { x: pos.x - 100, y: pos.y - 20, button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { x: pos.x - 100, y: pos.y - 20, button: 'left', clickCount: 1 });
  await mouse('mouseMoved');
  await until("!document.getElementById('shotHover').hidden");
  assert.equal(calls.filter(([channel]) => channel === 'demo:goto').length, 1);
  return ['.hud-graph'];
});
