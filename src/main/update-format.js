'use strict';
const crypto = require('node:crypto');

const component = '(0|[1-9]\\d{0,6})';
const pattern = new RegExp('^' + [component, component, component].join('\\.') + '(?:-beta\\.([1-9]\\d{0,5}))?$');
function parts(version) {
  const match = typeof version === 'string' && pattern.exec(version);
  return match && match.slice(1).map(n => n === undefined ? Infinity : Number(n));
}
function trackOf(version) {
  const parsed = parts(version);
  return parsed && (parsed[3] === Infinity ? 'stable' : 'beta');
}
function newer(a, b) {
  const next = parts(a), current = parts(b);
  if (!next || !current) return false;
  for (let i = 0; i < next.length; i++) {
    if (next[i] !== current[i]) return next[i] > current[i];
  }
  return false;
}
function assetName(version, portable) {
  if (!parts(version)) throw Error('version');
  return 'DuelLens-' + (portable ? 'Portable-' : 'Installation-') + version + '-x64.exe';
}
function repositoryName(repo) {
  if (typeof repo !== 'string' || !/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_.-]*$/i.test(repo))
    throw Error('repository');
  return repo;
}
function validAsset(asset) {
  return typeof asset?.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256) &&
    Number.isSafeInteger(asset.bytes) && asset.bytes > 0 && asset.bytes <= 350 * 1024 ** 2;
}
function validate(envelope, channel, version, now = Date.now(), expectedTrack = 'stable') {
  const publicKey = crypto.createPublicKey(channel.publicKey);
  if (publicKey.asymmetricKeyType !== 'ed25519' || typeof envelope?.payload !== 'string' ||
      typeof envelope.signature !== 'string' ||
      !crypto.verify(null, Buffer.from(envelope.payload), publicKey, Buffer.from(envelope.signature, 'base64')))
    throw Error('signature');
  const data = JSON.parse(envelope.payload);
  if (data.app !== 'dev.duellens.app' || data.platform !== 'win32-x64' ||
      !trackOf(data.version) || trackOf(data.version) !== expectedTrack ||
      !Number.isSafeInteger(data.expires) || data.expires <= now || !validAsset(data))
    throw Error('manifest');
  if (channel.repository && (data.repository !== repositoryName(channel.repository) ||
      !validAsset(data.portable) || typeof data.notes !== 'string' || data.notes.length > 3000))
    throw Error('manifest');
  if (!parts(version)) throw Error('version');
  return newer(data.version, version) ? data : null;
}
module.exports = { newer, validate, assetName, trackOf, repositoryName };
