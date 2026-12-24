'use strict';
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const cwd = path.resolve(__dirname, '../vendor/shotreport');
const output = process.platform === 'win32' ? 'bin/duellens-shots.exe' : 'bin/duellens-shots';
execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, '.'],
  { cwd, windowsHide: true, stdio: 'inherit', env: { ...process.env, CGO_ENABLED: '0' } });
