'use strict';
// Movement data for CS2 guns. maxSpeed is the run speed holding the weapon
// (units/s); scopedSpeed applies to scoped guns while zoomed. A shot is
// "accurate" in terms of movement when horizontal speed <= 34% of the max
// speed - above that CS2 adds movement inaccuracy.
const limits = require('./weapon-limits');
const ACCURATE_RATIO = limits.ratio;

// Names and classes are stable. Movement limits for a demo come from its patch.
const bundled = require('../renderer/shared/spread-data');
const WEAPONS = Object.fromEntries(Object.entries(bundled.weapons)
  .filter(([, w]) => w.cls !== 'equipment')
  .map(([key, { name, cls, maxSpeed, mode, alt }]) =>
    [key, { name, cls, maxSpeed, ...(mode === 'Scoped' && { scopedSpeed: alt.maxSpeed }) }]));

// Display names (as active_weapon_name reports them) -> key
const ALIASES = {};
for (const [k, w] of Object.entries(WEAPONS)) ALIASES[squash(w.name)] = k;
Object.assign(ALIASES, { usps: 'usp_silencer', m4a1s: 'm4a1_silencer', m4a4: 'm4a1', p2000: 'hkp2000',
  glock18: 'glock', desert: 'deagle', deserteagle: 'deagle', r8revolver: 'revolver', galil: 'galilar',
  sg553: 'sg556', cz75auto: 'cz75a', dualberettas: 'elite' });

function squash(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

function weaponKey(raw) {
  if (!raw) return null;
  let s = String(raw).toLowerCase().replace(/^weapon_/, '');
  if (WEAPONS[s]) return s;
  return ALIASES[squash(s)] || s;
}

function isGun(raw) { return !!WEAPONS[weaponKey(raw)]; }

function weaponInfo(raw) {
  const k = weaponKey(raw);
  return WEAPONS[k] ? { key: k, ...WEAPONS[k] } : { key: k, name: k || 'unknown', cls: 'other', maxSpeed: 250 };
}

function maxSpeedFor(raw, scoped, speeds) {
  return limits.speed(weaponKey(raw), scoped, speeds) ?? 250;
}

function accurateSpeed(raw, scoped, speeds) { return maxSpeedFor(raw, scoped, speeds) * ACCURATE_RATIO; }

// DuelLens counting rule: rifles + Deagle (weapons not designed to be fired on the move)
function isCopeWeapon(raw) { const w = weaponInfo(raw); return w.cls === 'rifle' || w.key === 'deagle'; }

const SHOTGUNS = new Set(['nova', 'xm1014', 'mag7', 'sawedoff']);
function isShotgun(raw) { return SHOTGUNS.has(weaponKey(raw)); }

// player_hurt names some guns by the base item of their loadout slot, not the gun that fired:
// an M4A1-S hit says "m4a1", USP-S "hkp2000", CZ75 "p250", R8 "deagle", MP5-SD "mp7".
// Shots and hits are paired by family so those hits are not lost.
const FAMILY = { m4a1_silencer: 'm4a1', usp_silencer: 'hkp2000', cz75a: 'p250', revolver: 'deagle', mp5sd: 'mp7' };
function weaponFamily(raw) { const k = weaponKey(raw); return FAMILY[k] || k; }

module.exports = { weaponFamily, isCopeWeapon, WEAPONS, ACCURATE_RATIO, weaponKey, weaponInfo, isGun, maxSpeedFor, accurateSpeed, isShotgun };
