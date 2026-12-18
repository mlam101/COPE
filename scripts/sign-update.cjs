'use strict';
// Never package the signing key. Sign only the final Windows artifacts.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { validate, assetName, trackOf, newer } = require('../src/main/update-format');
const lifetime = 30 * 86400000;

async function digest(file) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest('hex') };
}
function sign(data, channel, key, now = Date.now()) {
  const payload = JSON.stringify({ ...data, expires: now + lifetime });
  const envelope = { payload, signature: crypto.sign(null, Buffer.from(payload), key).toString('base64') };
  if (!validate(envelope, channel, '0.0.0', now, trackOf(data.version))) throw Error('Invalid release');
  return envelope;
}
async function createRelease(dir, version, notes, channel, key) {
  const installer = await digest(path.join(dir, assetName(version, false)));
  const portable = await digest(path.join(dir, assetName(version, true)));
  return sign({ app: 'dev.duellens.app', platform: 'win32-x64', repository: channel.repository,
    version, notes, ...installer, portable }, channel, key);
}
function refresh(previous, channel, key, replacement, now = Date.now()) {
  const result = {};
  const next = replacement && JSON.parse(replacement.payload);
  for (const track of ['stable', 'beta']) {
    const current = previous[track];
    // Even expired entries must verify before we renew their exact signed contents.
    const data = current && validate(current, channel, '0.0.0', 0, track);
    if (next && trackOf(next.version) === track) {
      validate(replacement, channel, '0.0.0', now, track);
      if (data && !newer(next.version, data.version)) throw Error('Refusing to overwrite an existing or newer version');
      result[track] = replacement;
    } else if (data) {
      result[track] = sign(data, channel, key, now);
    }
  }
  return result;
}
function privateKey() {
  return crypto.createPrivateKey(process.env.COPE_SIGNING_KEY || fs.readFileSync(process.env.COPE_SIGNING_KEY_FILE));
}
async function run() {
  const channel = require('../config/update-channel.json');
  const version = require('../package.json').version;
  const dir = path.join(__dirname, '../dist');
  const key = privateKey();
  const entry = await createRelease(dir, version, process.env.COPE_NOTES || '', channel, key);
  const feed = refresh({}, channel, key, entry);
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(feed));
}
if (require.main === module) run().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { createRelease, refresh, sign, privateKey, digest };
