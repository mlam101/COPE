'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, scripts } = require('../package.json');

test('installer and portable builds use distinct names and per-user shortcuts', () => {
  assert.match(scripts.dist,/--win nsis portable --x64 --publish never/);
  assert.equal(build.nsis.perMachine,false);
  assert.equal(build.nsis.createDesktopShortcut,true);
  assert.equal(build.nsis.createStartMenuShortcut,true);
  assert.notEqual(build.nsis.artifactName,build.portable.artifactName);
  assert.equal(build.productName,'DuelLens');
  assert.equal(build.nsis.shortcutName,build.productName);
  assert.equal(build.nsis.artifactName,'DuelLens-Installation-${version}-x64.exe');
  assert.equal(build.portable.artifactName,'DuelLens-Portable-${version}-x64.exe');
  for (const key of ['installerIcon','installerHeaderIcon','uninstallerIcon'])
    assert.equal(build.nsis[key],build.win.icon);
});
