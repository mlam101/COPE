'use strict';
require('./overlay-fixture.cjs')(async ({ read, until, wc, settings, assert }) => {
  await read("document.querySelector('#optionsButton').click(); document.querySelector('[data-panel=speed]').click()");
  await until("document.querySelector('#chip #optionsButton') !== null");
  assert.equal(settings.widgets.speed.visible, false);
  await wc.reload();
  await until("document.querySelector('#chip #optionsButton') !== null");
  await read("document.querySelector('#optionsButton').click(); document.querySelector('[data-panel=speed]').click()");
  await until("document.querySelector('#graphMenuSlot #optionsButton') !== null");
  await read("document.querySelector('#optionsButton').click()");
  assert.equal(await read("document.querySelector('[data-panel=speed]').getAttribute('aria-checked')"), 'true');
  assert.ok(await read("document.querySelector('#hudOptions').getBoundingClientRect().width < 80"));
  return ['#hudOptions', '#optionsPanel'];
});
