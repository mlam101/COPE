'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { stamp, digest } = require('./pool-cache');

// Paths and names can change. Only the original content digest identifies a match.
async function findRecordings(root, missing, signal, report = () => {}) {
  const wanted = new Map(), sizes = new Set(), matches = [];
  let unknownSize = false, checked = 0, skipped = 0;
  for (const entry of missing) {
    if (!/^[a-f0-9]{64}$/.test(entry.key) || !path.isAbsolute(entry.file) ||
        !/\.dem$/i.test(entry.file) || await stamp(entry.file)) continue;
    wanted.set(entry.key, entry);
    const size = entry.identity?.split(':').at(-2);
    if (size) sizes.add(size);
    else unknownSize = true;
  }
  const folders = [root];
  while (folders.length && wanted.size) {
    signal.throwIfAborted();
    const folder = folders.pop();
    let entries;
    try { entries = await fs.readdir(folder, { withFileTypes: true }); }
    catch (error) {
      if (folder === root) throw error;
      skipped++;
      continue;
    }
    for (const entry of entries) {
      signal.throwIfAborted();
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      if (!entry.isFile() || !/\.dem$/i.test(entry.name)) continue;
      checked++;
      const identity = await stamp(file);
      if (!identity) { skipped++; continue; }
      if (!unknownSize && !sizes.has(identity.split(':').at(-2))) continue;
      report({ checked, found: matches.length });
      let key;
      try { key = await digest(file, signal); }
      catch { signal.throwIfAborted(); skipped++; continue; }
      const original = wanted.get(key);
      if (!original || identity !== await stamp(file) || await stamp(original.file)) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat) { skipped++; continue; }
      matches.push({ key, oldFile: original.file, file, identity, size: stat.size, mtimeMs: stat.mtimeMs });
      wanted.delete(key);
      if (!wanted.size) break;
    }
  }
  signal.throwIfAborted();
  return { matches, checked, skipped };
}
module.exports = { findRecordings };
