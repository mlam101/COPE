'use strict';
// Release machine only. Store the Ed25519 signing key outside the repo.
const fs = require('node:fs'), crypto = require('node:crypto'), path = require('node:path');
const { version, build } = require('../package.json');
const { validate } = require('../src/main/updates');
async function sign() {
  const channel = require('../config/update-channel.json');
  const file = path.resolve(__dirname, '../dist/COPE-Installation-' + version + '-x64.exe');
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const payload = JSON.stringify({ app:build.appId, platform:'win32-x64', version,
    expires:Date.now()+30*86400000, bytes:fs.statSync(file).size, sha256:hash.digest('hex') });
  const key = fs.readFileSync(process.env.COPE_SIGNING_KEY_FILE);
  const envelope = {payload,signature:crypto.sign(null,Buffer.from(payload),key).toString('base64')};
  validate(envelope,channel,'0.0.0');
  fs.writeFileSync(path.join(path.dirname(file),'latest.json'),JSON.stringify(envelope));
}
sign().catch(e=>{ console.error(e.message); process.exitCode = 1; });
