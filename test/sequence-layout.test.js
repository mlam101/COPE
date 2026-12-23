'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fit } = require('../src/renderer/dashboard/sequence-layout');

test('roomy layouts preserve the three user-defined shares', () => {
  const preferred = [0.35, 0.4, 0.25];
  assert.deepEqual(fit(800, preferred), [280, 320, 200]);
  assert.deepEqual(fit(336, preferred), [102, 152, 82]);
  assert.deepEqual(fit(1200, preferred), [420, 480, 300]);
});

test('a constrained pane takes only the space needed, leaving the other panes proportional', () => {
  const [table, plot, details] = fit(700, [0.45, 0.1, 0.45]);
  assert.equal(plot, 152);
  assert.equal(table, details);
  assert.equal(table + plot + details, 700);
  for (const shares of [[0.95, 0.02, 0.03], [0.03, 0.95, 0.02], [0.01, 0.01, 0.98]]) {
    for (const total of [336, 350, 370, 600, 900]) {
      const result = fit(total, shares);
      assert(result.every((n, i) => n >= [102, 152, 82][i]));
      assert(Math.abs(result.reduce((a,b) => a+b) - total) < 0.01);
    }
  }
});
