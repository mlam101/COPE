'use strict';

// Movement only. A hit and a shot within the movement window are independent.
const DuelMovement = (() => {
  function classify(shot) {
    if (!Number.isFinite(shot.speed) || !Number.isFinite(shot.limit)) return 'unknown';
    if (shot.airborne) return 'air';
    return shot.speed <= shot.limit ? 'inside' : 'outside';
  }

  function summarize(shots) {
    const sequence = shots.map(classify);
    const inside = sequence.filter(s => s === 'inside').length;
    const unknown = sequence.filter(s => s === 'unknown').length;
    const known = shots.length - unknown;
    return {
      sequence, first: sequence[0], inside, known, unknown,
      hits: shots.filter(s => s.hit).length,
      tagged: shots.filter(s => s.taggedSlowdown).length,
    };
  }

  // Combine conditions across groups. Only one option can be active in each pair.
  const filters = [
    { key: 'firstIn', label: 'First shot in', group: 'first', test: m => m.first === 'inside' },
    { key: 'firstOut', label: 'First shot out', group: 'first', test: m => m.first === 'outside' || m.first === 'air' },
    { key: 'perfect', label: 'All shots in', group: 'ratio', test: m => m.known > 0 && !m.unknown && m.inside === m.known },
    { key: 'low', label: 'Below 50%', group: 'ratio', test: m => m.inside * 2 < m.known },
    { key: 'air', label: 'Airborne', test: m => m.sequence.includes('air') },
    { key: 'tagged', label: 'Tagged slowdown', test: m => m.tagged > 0 },
  ];
  return { summarize, filters };
})();

if (typeof module !== 'undefined') module.exports = DuelMovement;
