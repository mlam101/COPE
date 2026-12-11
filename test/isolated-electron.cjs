'use strict';
// Own the temporary Chromium profile in the parent. Windows may keep files
// open until Electron and its renderer processes have completely exited.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = function isolatedElectron(run) {
  if (process.versions.electron) {
    require('electron').app.setPath('userData', process.env.COPE_FIXTURE_PROFILE);
    return run();
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-ui-'));
  const env = { ...process.env, COPE_FIXTURE_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const child = spawnSync(require('electron'), process.argv.slice(1), { env, stdio: 'inherit', timeout: 60000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
};
