'use strict';
// Writes gamestate_integration_duellens.cfg into the CS2 cfg folder.
const fs = require('fs');
const path = require('path');
const os = require('os');

function cfgText({ port = 3555, token = 'duellens' } = {}) {
  return `"DuelLens"
{
  "uri" "http://127.0.0.1:${port}"
  "timeout" "1.0"
  "buffer" "0.0"
  "throttle" "0.05"
  "heartbeat" "0.5"
  "auth"
  {
    "token" "${token}"
  }
  "data"
  {
    "provider" "1"
    "map" "1"
    "round" "1"
    "phase_countdowns" "1"
    "player_id" "1"
    "player_state" "1"
    "player_weapons" "1"
    "player_match_stats" "1"
    "allplayers_id" "1"
    "allplayers_state" "1"
  }
}
`;
}

function steamRoots() {
  const roots = [];
  if (process.platform === 'win32') {
    roots.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
    for (const d of 'DEFGH') roots.push(`${d}:\\SteamLibrary`, `${d}:\\Steam`);
  } else if (process.platform === 'linux') {
    roots.push(path.join(os.homedir(), '.steam/steam'), path.join(os.homedir(), '.local/share/Steam'));
  } else {
    roots.push(path.join(os.homedir(), 'Library/Application Support/Steam'));
  }
  // add libraries listed in libraryfolders.vdf
  for (const r of [...roots]) {
    try {
      const vdf = fs.readFileSync(path.join(r, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) roots.push(m[1].replace(/\\\\/g, '\\'));
    } catch { /* not there */ }
  }
  return [...new Set(roots)];
}

function findCs2CfgDir() {
  for (const r of steamRoots()) {
    const dir = path.join(r, 'steamapps', 'common', 'Counter-Strike Global Offensive', 'game', 'csgo', 'cfg');
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function installCfg(opts, dirOverride) {
  const dir = dirOverride || findCs2CfgDir();
  if (!dir) return { ok: false, error: 'CS2 cfg folder not found. Copy config/gamestate_integration_duellens.cfg into ...\\Counter-Strike Global Offensive\\game\\csgo\\cfg manually.' };
  const file = path.join(dir, 'gamestate_integration_duellens.cfg');
  fs.writeFileSync(file, cfgText(opts));
  return { ok: true, file };
}

// Startup: write the cfg only when it is missing or out of date (port/token
// changed). CS2 reads cfg files at launch, so a running CS2 needs a restart.
function ensureCfg(opts, dirOverride) {
  const dir = dirOverride || findCs2CfgDir();
  if (!dir) return { ok: false, notFound: true, error: 'CS2 not found in any Steam library, so the GSI config could not be installed automatically.' };
  const file = path.join(dir, 'gamestate_integration_duellens.cfg');
  const want = cfgText(opts);
  let have = null;
  try { have = fs.readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (have === want) return { ok: true, file, changed: false };
  try { fs.writeFileSync(file, want); } catch (e) { return { ok: false, error: `Could not write ${file}: ${e.message}` }; }
  return { ok: true, file, changed: true, created: have === null };
}

module.exports = { cfgText, findCs2CfgDir, installCfg, ensureCfg };
