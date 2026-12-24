'use strict';
/* global window */
(function () {
  const WEAPON_NAMES = {
    glock: 'Glock-18', hkp2000: 'P2000', usp_silencer: 'USP-S', p250: 'P250', elite: 'Dual Berettas', fiveseven: 'Five-SeveN',
    tec9: 'Tec-9', cz75a: 'CZ75-Auto', deagle: 'Desert Eagle', revolver: 'R8', mac10: 'MAC-10', mp9: 'MP9', mp7: 'MP7',
    mp5sd: 'MP5-SD', ump45: 'UMP-45', p90: 'P90', bizon: 'PP-Bizon', ak47: 'AK-47', m4a1: 'M4A4', m4a1_silencer: 'M4A1-S',
    famas: 'FAMAS', galilar: 'Galil AR', aug: 'AUG', sg556: 'SG 553', awp: 'AWP', ssg08: 'SSG 08', scar20: 'SCAR-20',
    g3sg1: 'G3SG1', nova: 'Nova', xm1014: 'XM1014', mag7: 'MAG-7', sawedoff: 'Sawed-Off', m249: 'M249', negev: 'Negev',
  };
  const OUTCOME = {
    won: { label: 'Won', cls: 'good', icon: '✔' },
    lost: { label: 'Lost', cls: 'critical', icon: '✖' },
    traded: { label: 'Traded', cls: 'warning', icon: '⇄' },
    unresolved: { label: 'No kill', cls: 'neutral', icon: '—' },
    enemy_killed_by_other: { label: 'Enemy killed by team', cls: 'neutral', icon: '↗' },
    died_to_other: { label: 'Died to other', cls: 'serious', icon: '↘' },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x, d = 0) => (x == null ? '–' : (x * 100).toFixed(d) + '%');
  const num = (x, d = 0) => (x == null ? '–' : Number(x).toFixed(d));
  const ms = (x) => (x == null ? '–' : x >= 1000 ? (x / 1000).toFixed(2) + 's' : Math.round(x) + 'ms');
  const weapon = (k) => WEAPON_NAMES[k] || (k ? String(k).replace(/^weapon_/, '') : '–');
  const outcome = (o) => OUTCOME[o] || OUTCOME.unresolved;
  const clock = (sec) => { if (sec == null) return '–'; const s = Math.max(0, sec); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  const csLabel = { 'counter-strafed': 'Opposite key detected', 'braked-mixed': 'Opposite key + hit during braking', 'braked-hit': 'Slowed after a hit', braked: 'Braked without an observed opposite press', 'braked-no-input': 'Braked · inputs unavailable', stationary: 'Within the movement limit', moving: 'Shot while moving' };
  const csShort = { 'counter-strafed': 'Opposite key', 'braked-mixed': 'Key + hit', 'braked-hit': 'After hit', braked: 'Braked', 'braked-no-input': 'No inputs', stationary: 'In limit', moving: 'Moving' };
  // Backward-compatible with sync samples recorded before displayRate existed.
  const playbackRate = s => s.rate === 0 ? 0 : s.displayRate ?? +s.rate.toFixed(3);
  const shotOK = s => s.verdict ? s.shotAccurate : s.accurate;
  const stopped = s => s.verdict ? s.stoppedBeforeMs : s.accurateForMs;
  const label = key => typeof Messages === 'undefined' ? key : Messages.local(key);
  function verdict(s) {
    const text = { accurate: 'Ready to fire', moving: 'Moving shot', in_air: 'Airborne shot',
      recovering: 'Recovering', at_limit: 'At the limit', unknown: 'Unknown verdict' };
    if (s.verdict) return label(text[s.verdict] || 'Unknown verdict');
    return label(s.accurate == null ? 'Unknown speed' : s.accurate ? 'Within speed limit' : 'Above speed limit');
  }
  function shotNotes(s) {
    const cause = { landing: 'After landing', scoped: 'After zoom', drew: 'After draw' }[s.recoveryCause];
    const r = s.recovery;
    return [s.verdictSource === 'local' && label('Local speed only'),
      s.verdictSource === 'speed' && label('Speed model'),
      s.burstShot === 1 && label('Burst opener'),
      cause && label(cause) + ' · ' + ms(s.sinceCauseMs),
      r?.ticks > 0 && label('Estimated wait') + ' ≈ ' + ms(r.remainingMs),
      r?.ticks > 0 && label('Excess inaccuracy') + ' +' + num(r.excess, 5),
      r && s.verdict !== s.officialVerdict && label('Official verdict') + ' · ' + verdict({verdict:s.officialVerdict}),
      s.recoverySkip === 'stance' && label('Stance uncertain'),
      s.tooEarlyMs != null && ms(s.tooEarlyMs) + label(' too early'),
      s.keptMoving && label('No stop within 0.5 s'),
      s.punchDeg != null && label('Aim punch') + ' ' + num(s.punchDeg, 2) + '°',
      s.punchRemainingMs > 0 && label('Aim punch clears in') + ' ≈ ' + ms(s.punchRemainingMs)
    ].filter(Boolean).join(' · ');
  }
  window.F = { shotOK, stopped, verdict, shotNotes, playbackRate, esc, pct, num, ms, weapon, outcome, clock, csLabel, csShort, OUTCOME };
})();
