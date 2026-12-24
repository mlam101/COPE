'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AnalysisCache } = require('../src/main/analysis-cache');
const { ensureCfg, cfgText, defaultGsiToken } = require('../src/main/gsi-config');
const { ForegroundWatcher, parseLine, overlayShouldShow, shortcutContext } = require('../src/main/foreground');

test('only the foreground process can claim shortcuts, even with stale Electron focus', () => {
  const game = parseLine('cs2|10|False');
  const local = parseLine('DuelLens|' + process.pid + '|False');
  assert.equal(shortcutContext(game, false), 'game');
  assert.equal(shortcutContext(game, true), 'game');
  assert.equal(shortcutContext(local, false), '');
  assert.equal(shortcutContext(local, true), 'editor');
  assert.equal(shortcutContext(parseLine('cs2|10|True'), false), '');
  assert.equal(shortcutContext(parseLine('cs2|0|False'), false), '');
  assert.equal(shortcutContext(parseLine('other|11|False'), true), '');
  assert.equal(shortcutContext(null, true), '');
});

test('foreground changes release shortcuts on loss of tracking and ignore late data after stop', () => {
  const watcher = new ForegroundWatcher();
  const scopes = [];
  watcher.on('change', fg => scopes.push(shortcutContext(fg, false)));
  const game = parseLine('cs2|10|False');
  watcher.set(game);
  watcher.set({ ...game });
  watcher.set(null);
  watcher.set(game);
  watcher.set(parseLine('editor|11|False'));
  watcher.stop();
  watcher.set(game);
  assert.deepEqual(scopes, ['game', '', 'game', '']);
});

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `duellens-${name}-`));

test('saved analysis: round trip, and invalidated when the demo file changes', () => {
  const dir = tmp('cache'), demoDir = tmp('demo');
  const demo = path.join(demoDir, 'match.dem');
  fs.writeFileSync(demo, 'demo-bytes');
  const c = new AnalysisCache(dir);
  assert.equal(c.read(demo), null);
  const entry = { header: { meta: { map: 'de_mirage', file: 'match.dem' }, rounds: [{}, {}], players: [] }, players: { 7: { player: { steamid: '7' }, duels: [{ id: 1, opening: undefined }] } }, all: [{ steamid: '7' }] };
  assert.ok(c.write(demo, entry));
  const back = c.read(demo);
  assert.deepEqual(back.players, { 7: { player: { steamid: '7' }, duels: [{ id: 1 }] } });
  assert.deepEqual(back.all, entry.all);
  assert.equal(c.recent()[0].map, 'de_mirage');
  // a new cache instance (= next session) still finds it
  assert.ok(new AnalysisCache(dir).read(demo));
  // demo overwritten -> stale result is not used
  fs.writeFileSync(demo, 'different, longer demo bytes');
  assert.equal(c.read(demo), null);
  assert.equal(c.recent().length, 0);
});

test('batch summary uses the same demo identity and tracks complete analyses only', t => {
  const dir = tmp('batch'), demo = path.join(dir, 'match.dem');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(demo, 'demo');
  const cache = new AnalysisCache(dir);
  const counters = { all: { duels: 4 }, cope: { duels: 2 } };
  const entry = {
    header: { meta: { map: 'de_cache' } }, players: { '7': { timeline: [[1, 200]] } },
    all: [{ steamid: '7', name: 'player', counters }],
  };
  assert.ok(cache.write(demo, entry));
  const summary = { map: 'de_cache', analyses: [{ player: { steamid: '7', name: 'player' }, summary: { counters } }] };
  assert.deepEqual(new AnalysisCache(dir).readSummary(demo), summary);
  assert.ok(cache.write(demo, { ...entry, all: null }));
  assert.equal(cache.readSummary(demo), null);
  assert.ok(cache.write(demo, entry));
  const old = cache.summaryFile(cache.keyFor(demo).key);
  fs.writeFileSync(demo, 'replacement');
  assert.equal(cache.readSummary(demo), null);
  assert.ok(cache.write(demo, entry));
  assert.equal(fs.existsSync(old), false);
  cache.clear();
  assert.equal(cache.readSummary(demo), null);
});

test('saved analysis: a change to the analysis code invalidates old results', () => {
  const dir = tmp('cache'), demoDir = tmp('demo'), core1 = tmp('core'), core2 = tmp('core');
  const demo = path.join(demoDir, 'm.dem'); fs.writeFileSync(demo, 'x');
  fs.writeFileSync(path.join(core1, 'analyze.js'), 'v1'); fs.writeFileSync(path.join(core2, 'analyze.js'), 'v2');
  new AnalysisCache(dir, core1).write(demo, { header: { meta: {} }, players: {}, all: null });
  assert.ok(new AnalysisCache(dir, core1).read(demo));
  assert.equal(new AnalysisCache(dir, core2).read(demo), null);
});

test('GSI config is installed once and rewritten only when it changes', () => {
  const dir = tmp('cfg');
  const a = ensureCfg({ port: 3555, token: 'duellens' }, dir);
  assert.ok(a.ok && a.changed && a.created);
  assert.equal(fs.readFileSync(a.file, 'utf8'), cfgText({ port: 3555, token: 'duellens' }));
  const b = ensureCfg({ port: 3555, token: 'duellens' }, dir);
  assert.ok(b.ok && !b.changed);
  const c = ensureCfg({ port: 3600, token: 'duellens' }, dir);
  assert.ok(c.ok && c.changed && !c.created);
  assert.match(fs.readFileSync(c.file, 'utf8'), /127\.0\.0\.1:3600/);
});

test('overlay shows only while CS2 is the active window', () => {
  const cs2 = parseLine('cs2|4242|False\r');
  assert.deepEqual(cs2, { name: 'cs2', pid: 4242, minimized: false });
  const minimized = parseLine('cs2|4242|True');
  const other = parseLine('chrome|10|False');
  const on = { wanted: true, autoHide: true, editing: false };
  assert.equal(overlayShouldShow({ ...on, fg: cs2 }), true);
  assert.equal(overlayShouldShow({ ...on, fg: minimized }), false);
  assert.equal(overlayShouldShow({ ...on, fg: other }), false);
  assert.equal(overlayShouldShow({ ...on, fg: other, editing: true }), true); // layout editing
  assert.equal(overlayShouldShow({ ...on, fg: null }), true); // unknown foreground: don't hide
  assert.equal(overlayShouldShow({ ...on, fg: other, autoHide: false }), true);
  assert.equal(overlayShouldShow({ ...on, fg: cs2, wanted: false }), false);
});

test('upgrading COPE reuses the installed GSI file without creating another stream', t => {
  const dir = tmp('legacy-gsi');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'gamestate_integration_COPE.cfg');
  assert.equal(defaultGsiToken(dir), 'duellens');
  fs.writeFileSync(file, cfgText({ token: 'COPE' }).replace('"DuelLens"', '"COPE"'));
  assert.equal(defaultGsiToken(dir), 'COPE');
  assert.equal(ensureCfg({ token: defaultGsiToken(dir) }, dir).changed, false);
  const opts = { token: 'existing' };
  const migrated = ensureCfg(opts, dir);
  assert.equal(migrated.file, file);
  assert.equal(fs.readFileSync(file, 'utf8'), cfgText(opts));
  assert.equal(ensureCfg(opts, dir).changed, false);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(file)]);
  fs.unlinkSync(file);
  const fresh = ensureCfg({}, dir).file;
  assert.equal(path.basename(fresh), 'gamestate_integration_duellens.cfg');
  assert.equal(defaultGsiToken(dir), 'duellens');
  const sample = path.join(__dirname, '../config', path.basename(fresh));
  assert.equal(fs.readFileSync(sample, 'utf8').replace(/\r\n/g, '\n'), cfgText());
});

test('2D events reuse the recording identity and disappear on change, damage or eviction', t => {
  const dir = tmp('review'), demo = path.join(dir,'match.dem');
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  fs.writeFileSync(demo,'data');
  const cache = new AnalysisCache(dir);
  const meta = {shotEngine:{status:'ready'}};
  const raw = {meta, players:[], rounds:[], deaths:[], hurts:[], fires:[{tick:73}], prediction:'omitted'};
  cache.write(demo,{header:{meta},players:{}});
  cache.saveReview(demo,raw);
  const copy = new AnalysisCache(dir).readReview(demo);
  assert.deepEqual(copy.fires,raw.fires);
  assert.equal(copy.prediction,undefined);
  const file = cache.reviewFile(cache.keyFor(demo).key);
  fs.writeFileSync(file,'broken');
  assert.equal(cache.readReview(demo),undefined);
  cache.saveReview(demo,raw);
  fs.writeFileSync(demo,'different');
  assert.equal(cache.readReview(demo),undefined);
  cache.write(demo,{header:{meta},players:{}});
  assert.equal(fs.existsSync(file),false);
  cache.saveReview(demo,raw);
  cache.clear();
  assert.equal(cache.readReview(demo),undefined);
});
