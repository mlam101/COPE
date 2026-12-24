'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {request, storeStream, publicIPv4, LIMIT} = require('./transfer');
const { randomUUID, createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const supported = /\.(dem|zip|rar|7z|bz2)$/i;

async function signature(file) {
  const fd = await fs.promises.open(file, 'r');
  const b = Buffer.alloc(8);
  try { await fd.read(b, 0, 8, 0); } finally { await fd.close(); }
  if (b.toString('hex') === '526172211a070100') return 'rar5';
  for (const [prefix, type] of [['504244454d533200','dem'],['504b0304','zip'],['526172211a07','rar'],['377abcaf271c','7z'],['425a68','bz2']])
    if (b.toString('hex').startsWith(prefix)) return type;
  throw Error('format');
}
function candidates(text, bz) {
  const files = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const props = Object.fromEntries(block.split(/\r?\n/).flatMap(line => {
      const pair = /^([^=]+?) = (.*)$/.exec(line);
      return pair ? [[pair[1], pair[2]]] : [];
    }));
    const name = props.Path;
    if (!name || !bz && !/\.dem$/i.test(name) || /(^|[\\/])\.\.([\\/]|$)|^([\\/@-]|[a-z]:)|[:*?"<>|\x00-\x1f]/i.test(name) ||
      props.Folder === '+' || props.Encrypted === '+' || props['Symbolic Link'] || props['Hard Link']) continue;
    const size = Number(props.Size || 0);
    if (!Number.isSafeInteger(size) || size > LIMIT || size < 0) continue;
    files.push({ name, size });
  }
  if (files.length > 100 || !files.length || new Set(files.map(f => f.name.toLowerCase())).size !== files.length)
    throw Error('entries');
  return files;
}
function safeStem(name) {
  return path.basename(name).replace(/\.(dem|zip|7z|rar|bz2)$/i, '').replace(/\.dem$/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 88) || 'match';
}
async function prepare({ source, online, directory, binary, choose, report, signal }) {
  await fs.promises.mkdir(directory, { recursive: true });
  const temp = path.join(directory, randomUUID());
  let file = source;
  const monitor = stage => (done, total) => report({stage, done, total});
  try {
    let title = path.basename(source);
    if (online) {
      monitor('download')(0, 0);
      const res = await request(source, signal);
      title = new URL(source).pathname;
      await storeStream(res, temp, Number(res.headers['content-length']) || 0, monitor('download'), signal);
      file = temp;
    }
    const type = await signature(file);
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > LIMIT) throw Error('size');
    let ready = file;
    if (type !== 'dem') {
      monitor('extract')(0, 0);
      const opts = { windowsHide: true, signal, timeout: 60000, maxBuffer: 2 ** 20 };
      const args = ['-t' + (type === 'bz2' ? 'bzip2' : type), '-p-', '-sccUTF-8', '-spd', '--', file];
      const { stdout } = await promisify(execFile)(binary, ['l','-ba','-slt', ...args], opts);
      const list = type === 'bz2' ? [{name: title, size:0}] : candidates(stdout);
      const selected = list.length === 1 ? 0 : await choose(list, signal);
      if (!Number.isInteger(selected) || !list[selected]) throw Error('cancel');
      const { name, size } = list[selected];
      if (type !== 'bz2') title = name;
      ready = temp + '.part';
      const child = spawn(binary, ['e','-so','-y', ...args, ...(type === 'bz2' ? [] : [name])],
        { signal, windowsHide: true, timeout: 240000, stdio: ['ignore','pipe','ignore'] });
      const closed = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', code => code === 0 ? resolve() : reject(Error('archive')));
      });
      const copy = storeStream(child.stdout, ready, size, monitor('extract'), signal);
      try { await Promise.all([closed, copy]); }
      catch (err) { child.kill(); await Promise.allSettled([closed, copy]); throw err; }
      if (await signature(ready) !== 'dem') throw Error('format');
    }
    signal.throwIfAborted();
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(ready, {signal})) hash.update(chunk);
    const filename = safeStem(title) + '-' + hash.digest('hex').slice(0, 16) + '.dem';
    const legacy = path.join(directory, 'cope-' + filename);
    if (fs.existsSync(legacy)) return legacy;
    const target = path.join(directory, 'duellens-' + filename);
    if (!fs.existsSync(target)) await fs.promises.rename(ready, target);
    return target;
  } finally {
    await Promise.all([temp, temp + '.part'].map(f => fs.promises.rm(f, {force:true}).catch(() => {})));
  }
}

async function discover(cfg, directory) {
  const root = cfg && path.dirname(cfg);
  const folders = [...(root ? [root, path.join(root,'replays'), path.join(root,'demos')] : []), directory];
  const result = [];
  for (const folder of folders) {
    const entries = await fs.promises.readdir(folder, {withFileTypes:true}).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !supported.test(entry.name)) continue;
      const file = path.join(folder, entry.name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (!stat?.size) continue;
      const map = entry.name.match(/(?:^|[-_.])(cache|nuke|mirage|inferno|ancient|anubis|dust2|train|overpass|vertigo)(?:[-_.]|$)/i);
      result.push({file, map:map?.[1], savedAt:stat.mtimeMs, discovered:true});
    }
  }
  return result.sort((a,b) => b.savedAt - a.savedAt).slice(0,250);
}
module.exports = { prepare, discover, request, storeStream, candidates, signature, publicIPv4, supported };
