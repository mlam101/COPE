'use strict';
// A release channel and its verification key are shipped with the build only.
// The renderer can never supply an update URL, key, file path or launch arguments.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {request, storeStream} = require('./transfer');
const versionPattern = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
function newer(a, b) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) return false;
  const old = b.split('.').map(Number);
  for (const [i,n] of a.split('.').map(Number).entries()) if (n !== old[i]) return n > old[i];
  return false;
}
function validate(envelope, channel, version, now = Date.now()) {
  const publicKey = crypto.createPublicKey(channel.publicKey);
  if (publicKey.asymmetricKeyType !== 'ed25519' || typeof envelope.payload !== 'string' ||
      !crypto.verify(null, Buffer.from(envelope.payload), publicKey, Buffer.from(envelope.signature, 'base64')))
    throw Error('signature');
  const data = JSON.parse(envelope.payload);
  if (data.app !== 'dev.duellens.app' || data.platform !== 'win32-x64' || !versionPattern.test(data.version) ||
      !Number.isSafeInteger(data.expires) || data.expires <= now || !/^[a-f0-9]{64}$/.test(data.sha256) ||
      !Number.isSafeInteger(data.bytes) || data.bytes <= 0 || data.bytes > 350 * 1024 ** 2) throw Error('manifest');
  return newer(data.version,version) ? data : null;
}
async function matches(file,data) {
  const hash = crypto.createHash('sha256');
  if ((await fs.promises.stat(file)).size !== data.bytes) return false;
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return data.sha256 === hash.digest('hex');
}
class Updates {
  constructor(channel, directory, version, get = request) {
    Object.assign(this,{channel,directory,version,get});
    this.status = {phase:channel ? 'idle' : 'disabled', version};
  }
  async check() {
    if (!this.channel || this.busy) return this.status;
    this.busy = true;
    this.pending = null;
    this.status = {phase:'checking',version:this.version};
    try {
      const url = new URL(this.channel.url);
      const manifest = await this.get(url, AbortSignal.timeout(20000));
      let raw = '';
      for await (const chunk of manifest) {
        raw += chunk.toString();
        if (raw.length > 16384) throw Error('manifest');
      }
      const envelope = JSON.parse(raw);
      const data = validate(envelope, this.channel, this.version);
      if (!data) return this.status = {phase:'current', version:this.version};
      const name = 'COPE-Installation-' + data.version + '-x64.exe';
      await fs.promises.mkdir(this.directory,{recursive:true});
      const target = path.join(this.directory,name);
      if (!await matches(target,data).catch(() => false)) {
        const tmp = target + '.' + crypto.randomUUID() + '.part';
        try {
          const signal = AbortSignal.timeout(240000);
          await storeStream(await this.get(new URL(name,url),signal),tmp,data.bytes,()=>{},signal,data.bytes);
          if (!await matches(tmp,data)) throw Error('hash');
          await fs.promises.rename(tmp,target);
        } finally { await fs.promises.rm(tmp,{force:true}); }
      }
      this.pending = { target, envelope };
      return this.status = {phase:'ready', version:data.version};
    } catch { return this.status = {phase:'error',version:this.version}; }
    finally { this.busy = false; }
  }
  async verifiedInstaller() {
    if (this.busy || !this.pending) return null;
    const {target,envelope} = this.pending;
    const data = validate(envelope,this.channel,this.version);
    if (!data || !await matches(target,data)) throw Error('hash');
    return target;
  }
}
module.exports = {Updates, validate, matches, newer};
