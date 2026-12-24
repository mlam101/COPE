'use strict';
const path = require('node:path');

const appId = 'dev.duellens.app';
const icon = path.join(__dirname, '../brand/DuelLens.ico');

function details({ packaged, executable, appPath, portableFile }) {
  // The portable EXE extracts a temporary copy. Pin the original launcher.
  const launcher = packaged && portableFile ? portableFile : executable;
  return {
    appId,
    appIconPath: packaged ? launcher : icon,
    relaunchDisplayName: 'DuelLens',
    relaunchCommand: packaged ? `"${launcher}"` : `"${launcher}" "${appPath}"`,
  };
}

module.exports = { appId, icon, details };
