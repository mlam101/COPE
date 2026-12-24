'use strict';
const { getEnvironmentData, setEnvironmentData } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const limits = require('./weapon-limits');
const engine = require('./shot-engine');
const bundled = require('../renderer/shared/spread-data');
const slot = 'cope.weapon-versions';

function profile(catalog) {
  const speeds = limits.table(catalog);
  // Includes the shot rules so saved batch results and progression also refresh.
  const fingerprint = createHash('sha256').update(JSON.stringify([engine.version, engine.available(), speeds])).digest('hex');
  return { version: catalog.version, speeds, fingerprint };
}
function profiles(current, versions) {
  const byPatch = {};
  for (const catalog of Object.values(versions)) byPatch[catalog.version.replaceAll('.', '')] = profile(catalog);
  return { current:profile(current), byPatch };
}
const defaults = profiles(bundled, [bundled]);
const active = () => getEnvironmentData(slot) ?? defaults;
const install = bank => setEnvironmentData(slot, bank);
function resolve(patch, bank = active()) {
  const id = /^\d{5}$/.test(String(patch)) ? String(patch) : null;
  const known = id && bank.byPatch[id];
  return { ...(known || bank.current), patch:id, exact:!!known };
}
function compatible(previous) {
  return !previous || previous.fingerprint === resolve(previous.patch).fingerprint;
}
function identity(data) {
  return data && { patch:data.patch, fingerprint:data.fingerprint };
}
module.exports = { profiles, install, active, resolve, compatible, identity };
