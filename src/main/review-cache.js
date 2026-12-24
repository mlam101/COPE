'use strict';
// A separate bounded cache for the team tracks. Only accessed from review workers.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { randomUUID } = require('node:crypto');
const suffix = '.match.gz';
const limit = 128 * 1024 * 1024;
const filename = (dir, key, paths) => path.join(dir, key + (paths ? '.paths.gz' : suffix));
const entries = (dir, paths = false) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => (paths ? /^[a-f0-9]{64}\.paths\.gz$/ : /^[a-f0-9]{64}\.match\.gz$/).test(name))
        .map((name) => path.join(dir, name))
    : [];
function read(dir, key, paths = false) {
  try {
    const file = filename(dir, key, paths);
    if (fs.statSync(file).size > limit) return;
    const m = JSON.parse(zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: limit }));
    if (paths) {
      if (!Array.isArray(m) || !m.every((p) => Array.isArray(p) && p.length === 7)) return;
      fs.utimesSync(file, new Date(), new Date());
      return m;
    }
    if (!m.rounds.length || !m.players.length || !m.tr || !m.step || !Array.isArray(m.effects)) return;
    for (const [id, b64] of Object.entries(m.tracks)) {
      const buffer = Buffer.from(b64, 'base64');
      if (buffer.length % 24) return;
      m.tracks[id] = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
    }
    fs.utimesSync(file, new Date(), new Date());
    return m;
  } catch {
    return undefined;
  }
}
function save(dir, key, m, paths = false) {
  const file = filename(dir, key, paths),
    tmp = file + '.' + randomUUID();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tracks = paths
      ? null
      : Object.fromEntries(
          Object.entries(m.tracks).map(([id, a]) => [
            id,
            Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64'),
          ]),
        );
    const bytes = Buffer.from(JSON.stringify(paths ? m : { ...m, tracks }));
    if (bytes.length > limit) return;
    fs.writeFileSync(tmp, zlib.gzipSync(bytes, { level: 1 }));
    fs.renameSync(tmp, file);
    const files = entries(dir, paths)
      .map((name) => ({ name, mtime: fs.statSync(name).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of files.slice(8)) fs.unlinkSync(old.name);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}
function clear(dir) {
  for (const name of [...entries(dir), ...entries(dir, true)]) fs.rmSync(name, { force: true });
}
// A saved board only needs JSON and typed arrays. Keep that fast path in
// a plain thread that never imports the native reader.
if (require.main === module) {
  const {parentPort, workerData} = require('node:worker_threads');
  if (parentPort) parentPort.postMessage(read(workerData.dir,workerData.key,workerData.paths));
}
module.exports = { read, save, clear, filename };
