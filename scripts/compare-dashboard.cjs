'use strict';
// node scripts/compare-dashboard.cjs <old profile> <new profile>
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const assert=require('node:assert/strict');
const [before,after]=process.argv.slice(2);
function profile(dir) {
  function read(sub,pattern) {
    const folder=path.join(dir,sub);
    const files=fs.readdirSync(folder).filter(name=>pattern.test(name));
    assert.equal(files.length,1);
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(folder,files[0]))));
  }
  return {analysis:read('analysis-cache',/^[a-f0-9]{40}\.json\.gz$/),map:read('match-v1',/\.match\.gz$/)};
}
const a=profile(before),b=profile(after);
assert.equal(a.analysis.file,b.analysis.file);
const roster = Object.keys(a.analysis.players).sort();
assert.deepEqual(roster,Object.keys(b.analysis.players).sort());
assert.equal(roster.length,10);
for(const id of roster) {
  for(const key of ['duels','summary','timeline']){
    assert.ok(a.analysis.players[id][key]);
    assert.deepEqual(b.analysis.players[id][key],a.analysis.players[id][key],id+' '+key);
  }
}
for(const key of ['rounds','fires','tracks','effects','smokeShots']) {
  assert.ok(a.map[key]);
  assert.deepEqual(b.map[key],a.map[key],key);
}
console.log(path.basename(a.analysis.file),'identical duels, summaries and timelines for all 10 players, plus rounds, shots and 2D tracks');
