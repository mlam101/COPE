'use strict';
const versions = require('../core/weapon-versions');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { Worker } = require('node:worker_threads');

async function stamp(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.dem')
    return null;
  try {
    const st = await fs.stat(file, { bigint: true });
    if (!st.isFile() || st.size < 1024n) return null;
    return [st.dev, st.ino || file, st.size, st.mtimeNs].join(':');
  } catch {
    return null;
  }
}
async function digest(file, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}
class PoolCache {
  constructor(dir) {
    this.dir = dir;
    this.verified = new Map();
    this.task = null;
    this.epoch = 0;
    this.goalTasks = new Map();
    // Bound background work independently of the size of the library.
    this.goalSlots = Math.max(1, Math.min(3, Math.floor(os.availableParallelism()/6),
      Math.floor(os.freemem() / (5 * 1024**3))));
  }
  async get(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) return null;
    try {
      const data = JSON.parse(await fs.readFile(path.join(this.dir, key + '.json'), 'utf8'));
      return data.key === key && data.weaponData && versions.compatible(data.weaponData) && data.players?.length && data.players.every((p) => Array.isArray(p.duels))
        ? data
        : null;
    } catch {
      return null;
    }
  }
  async prepare(file, expected, previousIdentity, reuse) {
    const epoch = this.epoch,
      identity = await stamp(file);
    if (!identity) return { state: 'missing' };
    if (expected && identity === previousIdentity) {
      const cached = await this.get(expected);
      if (cached) return { state: 'ready', identity, ...cached };
    }
    const key = this.verified.get(identity) ?? (await digest(file));
    if (expected && expected !== key) return { state: 'changed', observedIdentity: identity };
    this.verified.set(identity, key);
    let data = await this.get(key);
    if (!data) {
      const prepared = await reuse?.(identity);
      if (this.task || epoch !== this.epoch) throw Error('Busy');
      const worker = new Worker(path.join(__dirname, 'pool-worker.js'), { workerData: { file, prepared } });
      this.task = worker;
      try {
        data = await new Promise((ok, no) => {
          worker.once('message', ok);
          worker.once('error', no);
          worker.once('exit', () => no(Error('Interrupted')));
        });
      } finally {
        await worker.terminate();
        this.task = null;
      }
      if (data.key !== key || epoch !== this.epoch || (await stamp(file)) !== identity) throw Error('Changed');
      await fs.mkdir(this.dir, { recursive: true });
      const tmp = path.join(this.dir, randomUUID() + '.tmp');
      await fs.writeFile(tmp, JSON.stringify(data));
      if (epoch !== this.epoch) {
        await fs.unlink(tmp);
        throw Error('Interrupted');
      }
      await fs.rename(tmp, path.join(this.dir, key + '.json'));
    }
    return { state: 'ready', identity, ...data };
  }
  async enrich(file, key, identity, cacheDir, progress) {
    const epoch = this.epoch;
    const data = await this.get(key);
    if (!data || !identity || await stamp(file) !== identity || this.goalTasks.has(key) ||
        this.goalTasks.size >= this.goalSlots || epoch !== this.epoch) return null;
    if (data.players.every(p => p.events)) return data.players;
    const task = { key };
    this.goalTasks.set(key, task);
    const tmp = path.join(this.dir, randomUUID() + '.tmp');
    try {
      // A native parser abort must never close the desktop. Retry once with
      // one parser thread, without replacing the original summary on failure.
      let result;
      for (const threads of [4, 1]) {
        if (this.goalTasks.get(key) !== task) return null;
        const entry = path.join(__dirname, 'goal-worker.js');
        const options = { env: { ...process.env, RAYON_NUM_THREADS: String(threads) } };
        const child = task.child = process.versions.electron
          ? require('electron').utilityProcess.fork(entry, [], { ...options, serviceName: 'DuelLens goal analysis' })
          : require('node:child_process').fork(entry, [], { ...options, windowsHide: true });
        try {
          result = await new Promise((resolve, reject) => {
            child.on('message', message => {
              if (this.goalTasks.get(key) !== task) return;
              if (message.stage) progress?.(message.stage);
              else resolve(message);
            });
            child.once('error', reject);
            child.once('exit', () => resolve(null));
            const input = { file, data, cacheDir, weaponBank: versions.active() };
            if (child.postMessage) child.postMessage(input);
            else child.send(input);
          });
        } finally {
          child.kill();
          task.child = null;
        }
        if (result) break;
      }
      if (!result || result.key !== key || await stamp(file) !== identity) return null;
      await fs.writeFile(tmp, JSON.stringify(result));
      if (this.goalTasks.get(key) !== task) return null;
      await fs.rename(tmp, path.join(this.dir, key + '.json'));
      return result.players;
    } finally {
      if (this.goalTasks.get(key) === task) this.goalTasks.delete(key);
      await fs.rm(tmp, { force: true });
    }
  }
  stopGoals(key) {
    for (const [id, task] of this.goalTasks) {
      if (key && key !== id) continue;
      this.goalTasks.delete(id);
      task.child?.kill();
    }
  }
  async remove(key) {
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw Error('Bad key');
    this.stopGoals(key);
    await fs.rm(path.join(this.dir, key + '.json'), { force: true });
    for (const [identity, digest] of this.verified)
      if (digest === key) this.verified.delete(identity);
  }
  stop() {
    this.stopGoals();
    this.epoch++;
    this.task?.terminate();
  }
  async clear() {
    this.stop();
    this.verified.clear();
    const files = await fs.readdir(this.dir).catch(() => []);
    for (const name of files)
      if (/^[a-f0-9]{64}\.json$/.test(name)) await fs.unlink(path.join(this.dir, name)).catch(() => {});
  }
}
module.exports = { PoolCache, stamp, digest };
