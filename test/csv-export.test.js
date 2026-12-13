'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Stats = require('../src/core/stats');

test('CSV preserves text fields and protects formula-like player or group names', () => {
  const csv = Stats.toCsv([{ name: ' =example', group: 'A,"B"', metric: -3 }], ['name', 'group', 'metric']);
  assert.ok(csv.split('\n')[1].startsWith("' =example,\"A,\"\"B\"\"\",-3,"));
});
