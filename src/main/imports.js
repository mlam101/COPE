'use strict';
const fs = require('node:fs');
const path = require('node:path');
const supported = /\.dem$/i;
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
module.exports = { discover };
