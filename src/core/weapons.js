'use strict';
// Movement data for CS2 guns. maxSpeed is the run speed holding the weapon
// (units/s); scopedSpeed applies to snipers while zoomed. A shot is
// "accurate" in terms of movement when horizontal speed <= 34% of the max
// speed - above that CS2 adds movement inaccuracy.
const ACCURATE_RATIO = 0.34;

const WEAPONS = {
  glock: { name: 'Glock-18', cls: 'pistol', maxSpeed: 240 },
  hkp2000: { name: 'P2000', cls: 'pistol', maxSpeed: 240 },
  usp_silencer: { name: 'USP-S', cls: 'pistol', maxSpeed: 240 },
  p250: { name: 'P250', cls: 'pistol', maxSpeed: 240 },
  elite: { name: 'Dual Berettas', cls: 'pistol', maxSpeed: 240 },
  fiveseven: { name: 'Five-SeveN', cls: 'pistol', maxSpeed: 240 },
  tec9: { name: 'Tec-9', cls: 'pistol', maxSpeed: 240 },
  cz75a: { name: 'CZ75-Auto', cls: 'pistol', maxSpeed: 240 },
  deagle: { name: 'Desert Eagle', cls: 'pistol', maxSpeed: 230 },
  revolver: { name: 'R8 Revolver', cls: 'pistol', maxSpeed: 220 },
  mac10: { name: 'MAC-10', cls: 'smg', maxSpeed: 240 },
  mp9: { name: 'MP9', cls: 'smg', maxSpeed: 240 },
  mp7: { name: 'MP7', cls: 'smg', maxSpeed: 220 },
  mp5sd: { name: 'MP5-SD', cls: 'smg', maxSpeed: 235 },
  ump45: { name: 'UMP-45', cls: 'smg', maxSpeed: 230 },
  p90: { name: 'P90', cls: 'smg', maxSpeed: 230 },
  bizon: { name: 'PP-Bizon', cls: 'smg', maxSpeed: 240 },
  ak47: { name: 'AK-47', cls: 'rifle', maxSpeed: 215 },
  m4a1: { name: 'M4A4', cls: 'rifle', maxSpeed: 225 },
  m4a1_silencer: { name: 'M4A1-S', cls: 'rifle', maxSpeed: 225 },
  famas: { name: 'FAMAS', cls: 'rifle', maxSpeed: 220 },
  galilar: { name: 'Galil AR', cls: 'rifle', maxSpeed: 215 },
  aug: { name: 'AUG', cls: 'rifle', maxSpeed: 220 },
  sg556: { name: 'SG 553', cls: 'rifle', maxSpeed: 210 },
  awp: { name: 'AWP', cls: 'sniper', maxSpeed: 200, scopedSpeed: 100 },
  ssg08: { name: 'SSG 08', cls: 'sniper', maxSpeed: 230 },
  scar20: { name: 'SCAR-20', cls: 'sniper', maxSpeed: 215, scopedSpeed: 120 },
  g3sg1: { name: 'G3SG1', cls: 'sniper', maxSpeed: 215, scopedSpeed: 120 },
  nova: { name: 'Nova', cls: 'shotgun', maxSpeed: 220 },
  xm1014: { name: 'XM1014', cls: 'shotgun', maxSpeed: 215 },
  mag7: { name: 'MAG-7', cls: 'shotgun', maxSpeed: 225 },
  sawedoff: { name: 'Sawed-Off', cls: 'shotgun', maxSpeed: 210 },
  m249: { name: 'M249', cls: 'mg', maxSpeed: 195 },
  negev: { name: 'Negev', cls: 'mg', maxSpeed: 150 },
};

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

function maxSpeedFor(raw, scoped) {
  const w = weaponInfo(raw);
  return scoped && w.scopedSpeed ? w.scopedSpeed : w.maxSpeed;
}

function accurateSpeed(raw, scoped) { return maxSpeedFor(raw, scoped) * ACCURATE_RATIO; }

// COPE counting rule: rifles + Deagle (weapons not designed to be fired on the move)
function isCopeWeapon(raw) { const w = weaponInfo(raw); return w.cls === 'rifle' || w.key === 'deagle'; }

const SHOTGUNS = new Set(['nova', 'xm1014', 'mag7', 'sawedoff']);
function isShotgun(raw) { return SHOTGUNS.has(weaponKey(raw)); }

// player_hurt names some guns by the base item of their loadout slot, not the gun that fired:
// an M4A1-S hit says "m4a1", USP-S "hkp2000", CZ75 "p250", R8 "deagle", MP5-SD "mp7".
// Shots and hits are paired by family so those hits are not lost.
const FAMILY = { m4a1_silencer: 'm4a1', usp_silencer: 'hkp2000', cz75a: 'p250', revolver: 'deagle', mp5sd: 'mp7' };
function weaponFamily(raw) { const k = weaponKey(raw); return FAMILY[k] || k; }

module.exports = { weaponFamily, isCopeWeapon, WEAPONS, ACCURATE_RATIO, weaponKey, weaponInfo, isGun, maxSpeedFor, accurateSpeed, isShotgun };
