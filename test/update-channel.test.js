'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { Updates, newer, validate } = require('../src/main/updates');
const { trackOf, assetName } = require('../src/main/update-format');
const { createRelease, refresh } = require('../scripts/sign-update.cjs');
const { installService } = require('../src/main/update-service');

const stable = '2.0.0', beta = '2.1.0-beta.10';
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const channel = { repository: 'example/COPE', publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
const notes = 'Nouveautés • Cache — <b>literal</b>';
async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-feed-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const feed = {}, requests = [], events = [];
  for (const version of [stable, beta]) {
    for (const portable of [false, true]) {
      const file = assetName(version, portable);
      fs.writeFileSync(path.join(root, file), 'test ' + file);
    }
    feed[trackOf(version)] = await createRelease(root, version, notes, channel, privateKey);
  }
  async function get(url) {
    requests.push(url.href);
    const file = path.basename(url.pathname);
    if (file !== 'latest.json') return fs.createReadStream(path.join(root, file));
    const data = Buffer.from(JSON.stringify(feed));
    return Readable.from([data.subarray(0, data.indexOf(0xc3) + 1), data.subarray(data.indexOf(0xc3) + 1)]);
  }
  const client = (version, opts = {}) => new Updates(channel, path.join(root, 'cache'), version,
    get, { ...opts, notify: info => events.push(info) });
  return { root, feed, requests, events, client };
}
test('beta numbers sort numerically and a final release supersedes its beta', () => {
  assert(newer(beta, '2.1.0-beta.9'));
  assert(newer('2.1.0', beta));
  assert(!newer(beta, '2.1.0'));
  assert(!newer(stable, beta));
  for (const value of ['2.0', 'v2.0.0', '1.2.3-beta.0', '2.0.0-beta.03', '../1.2.3', '2.1.3-rc.2'])
    assert(!trackOf(value));
});
test('stable channel downloads only final packages and reports verified progress', async t => {
  const { client, requests, events } = await fixture(t);
  const updates = client('1.0.2');
  const result = await updates.check();
  assert.equal(result.next, stable);
  assert.equal(result.notes, notes);
  assert.deepEqual(requests, ['https://raw.githubusercontent.com/example/COPE/cope-updates/latest.json',
    'https://github.com/example/COPE/releases/download/v2.0.0/DuelLens-Installation-2.0.0-x64.exe']);
  assert(events.some(e => e.phase === 'downloading' && e.bytes === e.total));
  assert.equal((await updates.check()).phase, 'ready');
  assert.equal(requests.length, 3);
  assert.equal((await client(beta).check()).phase, 'current');
});
test('beta users also receive a stable successor, never a downgrade', async t => {
  const { feed, client } = await fixture(t);
  const updates = client('2.0.0-beta.1', { beta: true });
  assert.equal((await updates.check()).next, beta);
  delete feed.beta;
  assert.equal((await updates.check()).next, stable);
  delete feed.stable;
  assert.equal((await updates.check()).phase, 'error');
});
test('portable requires a click, verifies a separate binary and cannot schedule', async t => {
  const { client, requests } = await fixture(t);
  const updates = client('1.0.2', { portable: true });
  assert.equal((await updates.check()).phase, 'available');
  assert.equal(requests.length, 1);
  assert.equal((await updates.check(true)).phase, 'ready');
  assert(!updates.schedule(true));
  const file = await updates.verifiedInstaller();
  assert.equal(path.basename(file), assetName(stable, true));
  fs.appendFileSync(file, 'changed');
  await assert.rejects(updates.verifiedInstaller(), /hash/);
});
test('renewal preserves release identity and rejects tampering or channel swaps', async t => {
  const { feed } = await fixture(t);
  const future = Date.now() + 40 * 86400000;
  assert.throws(() => validate(feed.stable, channel, '1.0.0', future));
  const renewed = refresh(feed, channel, privateKey, undefined, future);
  const data = validate(renewed.stable, channel, '1.0.0', future);
  assert.deepEqual(data, { ...JSON.parse(feed.stable.payload), expires: future + 30 * 86400000 });
  assert.throws(() => refresh(feed, channel, privateKey, feed.stable));
  assert.throws(() => refresh({ stable: feed.beta }, channel, privateKey));
  assert.throws(() => refresh(feed, { ...channel, repository: 'other/COPE' }, privateKey));
  feed.stable.payload += ' ';
  assert.throws(() => refresh(feed, channel, privateKey), /signature/);
});
test('a corrupted artifact never becomes executable and partial files are removed', async t => {
  const { client, root } = await fixture(t);
  const file = path.join(root, assetName(stable, false));
  fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size));
  const updates = client('1.0.0');
  assert.equal((await updates.check()).phase, 'error');
  assert.equal(await updates.verifiedInstaller(), null);
  assert.deepEqual(fs.readdirSync(path.join(root, 'cache')), []);
});
test('disabled local builds do not offer a portable download or installer', async () => {
  const handlers = {};
  const quit = installService({
    app: { isPackaged: false, getVersion: () => stable, getPath: () => os.tmpdir(), on() {} },
    dashboard: { webContents: { once() {} } }, handle: (name, fn) => { handlers[name] = fn; },
    settings: () => ({}), send() {},
  });
  assert.equal((await handlers['updates:download']()).phase, 'disabled');
  assert.equal(await handlers['updates:apply']('exit'), false);
  await quit();
});
