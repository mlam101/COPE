'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { request, storeStream } = require('./transfer');
const { validate, newer, assetName, repositoryName } = require('./update-format');

async function matches(file, asset) {
  if ((await fs.promises.stat(file)).size !== asset.bytes) return false;
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return asset.sha256 === hash.digest('hex');
}

class Updates {
  constructor(channel, directory, version, get = request, options = {}) {
    Object.assign(this, { channel, directory, version, get });
    this.portable = !!options.portable;
    this.beta = !!(channel?.repository && options.beta);
    this.notify = options.notify ?? (() => {});
    this.set(channel ? 'idle' : 'disabled');
  }
  set(phase, detail = {}) {
    this.status = { phase, version: this.version, portable: this.portable, beta: this.beta,
      tracks: !!this.channel?.repository, ...detail };
    this.notify(this.status);
    return this.status;
  }
  async latest() {
    const { repository, url } = this.channel;
    const endpoint = repository
      ? 'https://raw.githubusercontent.com/' + repositoryName(repository) + '/cope-updates/latest.json'
      : url;
    const response = await this.get(new URL(endpoint), AbortSignal.timeout(20000));
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += Buffer.byteLength(chunk);
      if (size > 65536) throw Error('manifest');
      chunks.push(Buffer.from(chunk));
    }
    const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const feed = repository ? manifest : { stable: manifest };
    if (!feed.stable && !feed.beta) throw Error('manifest');
    let best;
    for (const track of this.beta ? ['stable', 'beta'] : ['stable']) {
      const envelope = feed[track];
      if (!envelope) continue;
      const data = validate(envelope, this.channel, this.version, Date.now(), track);
      if (data && (!best || newer(data.version, best.data.version))) best = { data, envelope, track };
    }
    return best;
  }
  async check(download = !this.portable) {
    if (!this.channel || this.busy || this.status.scheduled) return this.status;
    this.busy = true;
    this.pending = null;
    this.set('checking');
    try {
      const best = await this.latest();
      if (!best) return this.set('current');
      const { data } = best;
      const detail = { next: data.version, notes: data.notes ?? '' };
      if (!download) return this.set('available', detail);
      const asset = this.portable ? data.portable : data;
      if (!asset) throw Error('manifest');
      const name = assetName(data.version, this.portable);
      const base = this.channel.repository
        ? 'https://github.com/' + this.channel.repository + '/releases/download/v' + data.version + '/'
        : this.channel.url;
      await fs.promises.mkdir(this.directory, { recursive: true });
      const target = path.join(this.directory, name);
      if (!await matches(target, asset).catch(() => false)) {
        const tmp = target + '.' + crypto.randomUUID() + '.part';
        try {
          const signal = AbortSignal.timeout(240000);
          const progress = bytes => this.set('downloading', { ...detail, bytes, total: asset.bytes });
          progress(0);
          await storeStream(await this.get(new URL(name, base), signal), tmp, asset.bytes,
            progress, signal, asset.bytes);
          if (!await matches(tmp, asset)) throw Error('hash');
          await fs.promises.rename(tmp, target);
        } finally {
          await fs.promises.rm(tmp, { force: true });
        }
      }
      this.pending = { target, ...best };
      return this.set('ready', detail);
    } catch {
      return this.set('error');
    } finally { this.busy = false; }
  }
  schedule(enabled) {
    if (this.portable || !this.pending || this.busy) return false;
    this.status = { ...this.status, scheduled: !!enabled };
    this.notify(this.status);
    return true;
  }
  async verifiedInstaller() {
    if (this.busy || !this.pending) return null;
    const pending = this.pending;
    const { target, envelope, track } = pending;
    const data = validate(envelope, this.channel, this.version, Date.now(), track);
    if (!data || !await matches(target, this.portable ? data.portable : data)) throw Error('hash');
    if (this.pending !== pending || this.busy || data.expires <= Date.now()) return null;
    return target;
  }
}
module.exports = { Updates, validate, matches, newer };
