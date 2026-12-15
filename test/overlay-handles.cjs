'use strict';
require('./overlay-fixture.cjs')(async ({ read, wc, until, assert, settings }) => {
  const keys = ['chip','duel','summary','keys','playback','speed'];
  for (const key of keys) {
    const handle = 'document.querySelector(\'[data-key="' + key + '"] > .w-handle\')';
    const [x,y,left,top,reachable,aligned] = await read(`(() => {
      const h = ${handle}, box = h.getBoundingClientRect();
      const x = Math.round(box.x + box.width/2), y = Math.round(box.y + box.height/2);
      const panel = h.parentElement.getBoundingClientRect();
      const menu = $('optionsButton').getBoundingClientRect();
      const aligned = box.top-panel.top <= 10 && panel.right-box.right <= 14 &&
        (!h.parentElement.contains($('optionsButton')) || menu.right <= box.left);
      return [x,y,h.parentElement.offsetLeft,h.parentElement.offsetTop,document.elementFromPoint(x,y) === h,aligned];
    })()`);
    assert.ok(aligned, key + ' grip is at the top right and clear of the menu');
    assert.ok(reachable, key + ' grip is reachable');
    const send = (type, x, y) => wc.sendInputEvent({type,x,y,button:'left',clickCount:1,
      modifiers:type === 'mouseMove' ? ['leftButtonDown'] : []});
    send('mouseMove',x,y);
    send('mouseDown',x,y);
    send('mouseMove',x+9,y+8);
    send('mouseUp',x+9,y+8);
    await until(`O.settings.widgets.${key}.x === ${left+9} && drag === null`);
    assert.deepEqual([settings.widgets[key].x,settings.widgets[key].y],[left+9,top+8],key);
  }
  assert.ok(await read("$('w-playback').offsetLeft + $('w-playback').offsetWidth === $('w-speed').offsetLeft + $('w-speed').offsetWidth"));
  return ['#root'];
});
