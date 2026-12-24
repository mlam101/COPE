'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const taskbar = require('../src/main/windows-taskbar');
const { build } = require('../package.json');

test('Windows uses the same app ID and multi-size icon for the window and package', () => {
  assert.equal(taskbar.appId, build.appId);
  assert.equal(taskbar.icon, path.resolve(__dirname, '..', build.win.icon));
  const ico = fs.readFileSync(taskbar.icon);
  assert.equal(ico.readUInt16LE(2), 1);
  const sizes = new Set();
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + 16 * i;
    assert.equal(ico[entry], ico[entry + 1]);
    sizes.add(ico[entry] || 256);
  }
  for (const size of [16, 32, 48, 256]) assert.ok(sizes.has(size));
});

test('a development pin opens DuelLens from any working directory', () => {
  const executable = 'C:\\Dev Apps\\Electron\\electron.exe';
  const appPath = 'C:\\Source Code\\DuelLens';
  const pin = taskbar.details({ packaged: false, executable, appPath, portableFile: 'unrelated.exe' });
  assert.deepEqual(pin, {
    appId: build.appId,
    appIconPath: taskbar.icon,
    relaunchDisplayName: 'DuelLens',
    relaunchCommand: `"${executable}" "${appPath}"`,
  });
});

test('an installed copy relaunches its executable directly', () => {
  const executable = 'C:\\Program Files\\DuelLens\\DuelLens.exe';
  const pin = taskbar.details({ packaged: true, executable });
  assert.equal(pin.appIconPath, executable);
  assert.equal(pin.relaunchCommand, `"${executable}"`);
});

test('portable pins survive removal of the temporary extraction directory', () => {
  const portableFile = 'D:\\Portable Apps\\DuelLens.exe';
  const pin = taskbar.details({ packaged: true, executable: 'C:\\Temp\\extracted.exe', portableFile });
  assert.equal(pin.appIconPath, portableFile);
  assert.equal(pin.relaunchCommand, `"${portableFile}"`);
});
