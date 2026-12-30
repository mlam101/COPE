'use strict';
// A single immutable lookup per demo, shared by every player in a worker.
// The helper reads the local recording. No CS2 plugin or temporary CSV files.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');
const W = require('./weapons');

const version = '1.17.3-4';
const root = __dirname.includes('app.asar' + path.sep) ? process.resourcesPath : path.join(__dirname, '../../vendor');
const executable = path.join(root, 'shotreport', 'bin', process.platform === 'win32' ? 'duellens-shots.exe' : 'duellens-shots');
const available = () => fs.existsSync(executable);
const key = (id, tick, weapon) => [id, tick, W.weaponKey(weapon)].join('|');
const number = v => v == null || v === '' || !Number.isFinite(+v) ? null : +v;
const verdicts = new Set(['accurate', 'moving', 'recovering', 'in_air', 'at_limit']);

// Counterfactual delay if the player holds stance and mode and does not
// shoot. Burst openers are outside the previous shot's cycle delay.
function recoveryTicks(excess, target, { rate, index, start, end, plain, final, hold = 0 }) {
  if (![excess,target,rate,index,start,end,plain,final].every(Number.isFinite) ||
      target <= 0 || rate <= 0 || rate > 1024 || index < 0 || plain <= 0 || final <= 0) return null;
  const decay = Math.exp(-Math.log(100) / rate);
  for (let tick = 0; tick <= rate * 4; tick++) {
    if (excess <= target) return tick;
    const bullet = Math.floor(index);
    const mix = end <= start ? Number(bullet >= end) : Math.max(0, Math.min(1, (bullet-start)/(end-start)));
    const seconds = Math.fround(plain + (final-plain)*mix);
    excess *= Math.pow(10, -1/(rate*seconds));
    if (tick >= hold) index *= decay;
  }
  return null;
}

function assessRecovery(r) {
  if (+r.burst_shot !== 1 || !['accurate','recovering'].includes(r.verdict)) return null;
  if (r.recovery_skip || r.verdict_source !== 'fb' || r.on_ground !== '1') return null;
  const base = number(r.base), cost = number(r.cost), penalty = number(r.penalty);
  if (base == null || base < 0 || !(cost > 0) || penalty == null || penalty < base - 1e-6) return null;
  // A fixed fraction of a standard shot for this weapon/mode, independent
  // of the previous shot's residual. The slack covers float32 rounding.
  const excess = Math.max(0, penalty-base), target = 0.1*cost + 1e-7;
  const params = Object.fromEntries(['rate','index','start','end','plain','final'].map(k => [k,number(r[k])]));
  const ticks = recoveryTicks(excess, target, params);
  if (ticks == null) return null;
  return { base, excess, cost, ticks, remainingMs: ticks*1000/params.rate };
}

function indexRows(rows) {
  const index = new Map();
  for (const r of rows) {
    if (!r.steamid || r.steamid === '0' || !Number.isSafeInteger(number(r.tick)) || !W.isGun(r.weapon)) continue;
    const k = key(r.steamid, r.tick, r.weapon);
    // Never attribute another pellet, bot or duplicate event by guesswork.
    if (index.has(k)) { index.set(k, null); continue; }
    const officialVerdict = verdicts.has(r.verdict) ? r.verdict : 'unknown';
    const recovery = assessRecovery(r);
    const verdict = recovery ? (recovery.ticks ? 'recovering' : 'accurate') : officialVerdict;
    const event = verdict === 'recovering' ? (r.cause || r.recent_event) : null;
    index.set(k, {
      withinLimit: r.within_limit == null ? null : r.within_limit === '1',
      speed: number(r.speed), limit: number(r.threshold), maxSpeed: number(r.max_speed),
      airborne: r.on_ground === '0', scoped: r.scoped === '1', verdict,
      officialVerdict, recovery, recoverySkip: r.recovery_skip || null,
      inaccuracy: number(r.game_inaccuracy), spread: number(r.game_spread),
      moveTerm: number(r.game_move_term), directMove: r.game_extra === '1',
      ducking: r.ducking === '1', walking: r.walking === '1', accuracyMode: number(r.accuracy_mode),
      sampleSpeed: number(r.sample_speed), stableStance: r.stable_stance === '1',
      verdictSource: r.verdict_source === 'fb' ? 'fire_bullets' : 'speed',
      shotAccurate: verdict === 'unknown' || verdict === 'at_limit' ? null : verdict === 'accurate',
      stoppedBeforeMs: number(r.ms_stopped_before), tooEarlyMs: number(r.ms_too_early),
      keptMoving: r.kept_moving === '1', burstShot: number(r.burst_shot),
      recoveryCause: event || null, sinceCauseMs: event ? number(r.ms_since_cause || r.event_ms) : null,
      punchDeg: r.punched === '1' ? number(r.hit_punch_deg) : null,
      punchRemainingMs: number(r.punch_too_early_ms), reportDuel: number(r.duel),
      reportHit: r.hit === '1',
    });
  }
  return index;
}

const options = {
  windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000,
};
const args = file => ['-duellens-json', path.resolve(file)];
function decode(json) {
  const data = JSON.parse(json);
  const rows = Array.isArray(data) ? data : data.rows;
  if (!Array.isArray(rows)) throw Error('Invalid shot report');
  return { status: 'ready', index: indexRows(rows), rows, prediction: data.prediction };
}
function failed(error) {
  console.warn('Shot analysis unavailable:', error.code || error.status || 'invalid output');
  return { status: 'failed' };
}
function readShots(file) {
  if (!available()) return { status: 'unavailable' };
  try {
    return decode(execFileSync(executable, args(file), { ...options, stdio: ['ignore','pipe','pipe'] }));
  } catch (error) { return failed(error); }
}

// Let the native event reader and the shot helper work on the same demo in parallel.
async function readShotsAsync(file) {
  if (!available()) return { status: 'unavailable' };
  try {
    const { stdout } = await require('node:util').promisify(execFile)(executable, args(file), options);
    return decode(stdout);
  } catch (error) { return failed(error); }
}

function liveShot(rounds, tick, weapon) {
  return W.isGun(weapon) && rounds.some(r => tick >= (r.freezeEndTick ?? r.startTick) &&
    (r.endTick != null ? tick <= r.endTick : tick < (r.nextStartTick ?? Infinity)));
}

// Keep signed reconstruction residuals. The lab converts slopes to mrad only once.
function spreadShots({ fires, rounds }) {
  const shots = [];
  for (const { tick, steamid, weapon, measurement: m } of fires) {
    if (!liveShot(rounds, tick, weapon) || !m || m.airborne || !Number.isFinite(m.speed) ||
        !Number.isFinite(m.inaccuracy) || !Number.isFinite(m.moveTerm) || m.accuracyMode == null) continue;
    shots.push({ tick, steamid, weapon: W.weaponKey(weapon), mode: m.accuracyMode,
      speed: m.sampleSpeed ?? m.speed, ducking: m.ducking, walking: m.walking,
      stable: m.stableStance, direct: m.directMove,
      move: m.moveTerm * 1000, total: m.inaccuracy * 1000 });
  }
  return shots;
}

// Count each fire event once across the roster, independent of duel attribution.
function coverage(fires, rounds, status) {
  let total = 0, measured = 0, judged = 0;
  for (const { tick, weapon, measurement: m } of fires) {
    if (!liveShot(rounds, tick, weapon)) continue;
    total++;
    if (!Number.isFinite(m?.speed) || !Number.isFinite(m.limit) || m.limit <= 0) continue;
    measured++;
    if (typeof m.shotAccurate === 'boolean') judged++;
  }
  return { total, measured, judged, status };
}

function annotate(fires, report, players) {
  if (!report.index) return;
  const seen = new Set();
  for (const f of fires) {
    const k = key(f.steamid, f.tick, f.weapon);
    seen.add(k);
    f.measurement = report.index.get(k) || null;
  }
  // FireBullets can survive a death tick even when weapon_fire is absent.
  const roster = new Set(players.map(p => p.steamid));
  for (const r of report.rows) {
    const k = key(r.steamid, r.tick, r.weapon);
    const measurement = report.index.get(k);
    if (!measurement || seen.has(k) || !roster.has(r.steamid)) continue;
    fires.push({ tick: +r.tick, steamid: r.steamid, weapon: r.weapon, measurement });
    seen.add(k);
  }
  fires.sort((a,b) => a.tick - b.tick);
}

module.exports = { available, version, readShots, readShotsAsync, indexRows, annotate, coverage, spreadShots, recoveryTicks, assessRecovery };
