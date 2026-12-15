'use strict';
// Reproducible Windows build prerequisite. Never execute the downloaded installer.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
const folder = path.join(__dirname, '../vendor/7zip');
const expected = {
  '7z.exe': 'dc0493429fe28136fcb177a0e77c9875cbb3b0bff5f2f8eeba4df302e98cef76',
  '7z.dll': '500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e',
  'License.txt': '519ac0a4bded9c18ea02e0afb71f663d8c47373bd9facd3ac96a79f51d77765d',
};
function verified() {
  return Object.entries(expected).every(([name, digest]) => {
    const file = path.join(folder, name);
    return fs.existsSync(file) && hash(fs.readFileSync(file)) === digest;
  });
}
async function prepare() {
  fs.mkdirSync(folder, { recursive: true });
  if (!verified()) {
    const response = await fetch('https://github.com/ip7z/7zip/releases/download/26.06/7z2606-x64.exe');
    const data = Buffer.from(await response.arrayBuffer());
    if (!response.ok || hash(data) !== '9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec')
      throw Error('7-Zip download verification failed');
    const target = path.join(folder, 'package.exe');
    fs.writeFileSync(target, data);
    execFileSync(path.join(process.env.ProgramFiles, '7-Zip/7z.exe'), ['e', target, '-o' + folder, ...Object.keys(expected), '-y'], {windowsHide:true});
    if (!verified()) throw Error('Unexpected 7-Zip output');
  }
  fs.writeFileSync(path.join(folder, 'Sources.txt'), '7-Zip 26.06, Igor Pavlov. LGPL, BSD and unRAR terms in License.txt.\r\nSource: https://github.com/ip7z/7zip/releases/tag/26.06\r\n');
}
prepare().catch(e => { console.error(e); process.exitCode = 1; });
