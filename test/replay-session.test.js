'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { ReplaySession, demoName } = require('../src/main/replay-session');
const { Netcon } = require('../src/main/netcon');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cope-replay-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const game = { pid: process.pid, born: '134000000000000001', exe: process.execPath };
  const info = { games: [], steam: true, owner: game.pid };
  const launches = [], updates = [];
  // Reversible test double. Electron integration exercises the actual Windows key store.
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async text => Buffer.from(text).reverse(),
    decryptStringAsync: async data => ({ result: data.reverse().toString() }),
  };
  function create(overrides) {
    const netcon = new EventEmitter();
    netcon.useEndpoint = (port, authorize) => Object.assign(netcon, { port, authorize });
    const replay = new ReplaySession({
      directory, safeStorage, netcon, defaultPort: 2121, executable: () => game.exe,
      notify: status => updates.push(status), probe: async () => info, allocate: async () => 55123,
      launch(exe, args, opts) {
        const child = Object.assign(new EventEmitter(), { pid: game.pid, exitCode: null, unref() {} });
        launches.push({ child, exe, args, opts });
        info.games = [game];
        queueMicrotask(() => child.emit('spawn'));
        return child;
      },
      ...overrides,
    });
    t.after(() => replay.stop());
    return replay;
  }
  return { create, info, game, launches, updates, safeStorage };
}

test('one isolated launch per click burst, no secret in UI state, rotate on exit', async t => {
  const { create, launches, updates, info } = fixture(t);
  const replay = create();
  const [first, busy] = await Promise.all([replay.start(), replay.start()]);
  assert.equal(first.saved, true);
  assert.equal(busy.ok, false);
  assert.equal(launches.length, 1);
  const { args, opts, child } = launches[0];
  assert.equal(opts.shell, false);
  assert.equal(opts.detached, true);
  assert.deepEqual(args.slice(0, -1), ['-steam', '-insecure', '-ip', '127.0.0.1', '-netconport', '55123', '-netconpassword']);
  const password = args.at(-1);
  assert.ok(/^[a-f0-9]{32}$/.test(password));
  assert.ok(!fs.readFileSync(replay.file).includes(password));
  assert.ok(!JSON.stringify({ first, updates }).includes(password));
  assert.equal((await replay.start()).ok, false);
  replay.netcon.connected = true;
  replay.netcon.emit('status', true);
  assert.equal((await replay.start()).existing, true);
  assert.equal(launches.length, 1);
  info.games = [];
  child.emit('exit');
  assert.equal(fs.existsSync(replay.file), false);
  assert.equal(replay.netcon.port, 2121);
  assert.equal(replay.phase, 'idle');
  assert.equal((await replay.start()).saved, true);
  assert.ok(launches[1].args.at(-1) !== password);
});

test('reopen reuses only the original game and checks the owner on every connection', async t => {
  const { create, info, game, launches } = fixture(t);
  const first = create();
  await first.start();
  first.stop();
  const next = create();
  assert.equal(await next.restore(), true);
  assert.equal(launches.length, 1);
  assert.equal(next.netcon.port, 55123);
  assert.ok(await next.netcon.authorize(50321) === launches[0].args.at(-1));
  info.owner++;
  assert.equal(await next.netcon.authorize(50321), null);
  info.owner = game.pid;
  info.games = [{ ...game, exe: game.exe + '.other' }];
  assert.equal(await next.netcon.authorize(50321), null);
  info.games = [{ ...game, born: '134000000000000002' }];
  assert.equal(await next.netcon.authorize(50321), null);
  next.stop();
  const stale = create();
  assert.equal(await stale.restore(), false);
  assert.equal(fs.existsSync(stale.file), false);
  assert.equal((await stale.start()).ok, false);
});

test('game exited while DuelLens was closed, or the session file is corrupt', async t => {
  const { create, info } = fixture(t);
  const first = create();
  await first.start();
  first.stop();
  info.games = [];
  const next = create();
  assert.equal(await next.restore(), false);
  assert.equal(fs.existsSync(next.file), false);
  fs.writeFileSync(next.file, 'invalid');
  assert.equal(await next.restore(), false);
  assert.equal(next.session, null);
  assert.equal((await next.start()).saved, true);
});

test('no launch over a running game, without Steam, or without encryption', async t => {
  const { create, game, info, safeStorage, launches } = fixture(t);
  const replay = create();
  info.games = [game];
  assert.equal((await replay.start()).ok, false);
  info.games = [];
  info.steam = false;
  assert.equal((await replay.start()).ok, false);
  info.steam = true;
  safeStorage.isAsyncEncryptionAvailable = async () => false;
  assert.equal((await replay.start()).ok, false);
  assert.equal(launches.length, 0);
});

test('launch errors are sanitized and failed encryption never saves plaintext', async t => {
  const { create, safeStorage } = fixture(t);
  const failing = create({ launch: (_, args) => { throw Error(args.join(' ')); } });
  const result = await failing.start();
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.error, /netconpassword|[a-f0-9]{32}/);
  safeStorage.encryptStringAsync = async () => { throw Error('failed'); };
  const replay = create();
  assert.equal((await replay.start()).saved, false);
  assert.equal(fs.existsSync(replay.file), false);
  assert.equal(fs.existsSync(replay.file + '.tmp'), false);
});

test('only local demos, no extra launch options or console commands', () => {
  const exe = 'C:/game/bin/win64/cs2.exe';
  assert.equal(demoName('C:/game/csgo/replays/cache.dem', exe), 'replays/cache.dem');
  assert.equal(demoName('D:\\My Demos\\Cache.dem', exe), 'D:/My Demos/Cache.dem');
  for (const file of ['file.dem', '//host/share/file.dem', 'C:/game/csgo/+connect.dem',
    'C:/game/csgo/-option.dem', 'C:/a;quit.dem', 'C:/a"b.dem', 'C:/a\nb.dem', 'C:/a +connect b.dem', 'C:/x.exe'])
    assert.equal(demoName(file, exe), null);
});

test('console stays locked until a verified peer returns the exact challenge', { timeout: 5000 }, async t => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = new Netcon();
  t.after(() => { client.stop(); server.close(); });
  const password = randomBytes(16).toString('hex');
  for (const verified of [false, true]) {
    const incoming = once(server, 'connection');
    client.useEndpoint(server.address().port, async () => verified ? password : null);
    const [socket] = await incoming;
    t.after(() => socket.destroy());
    let data = '';
    socket.on('data', chunk => { data += chunk; });
    if (!verified) {
      await once(socket, 'end');
      assert.equal(data.length, 0);
      continue;
    }
    while (!data.endsWith('\n')) await once(socket, 'data');
    assert.ok(data.startsWith('PASS ' + password + '\necho '));
    const challenge = data.trim().split(' ').at(-1);
    socket.write('wrong\n');
    assert.equal(client.send('demo_pause'), false);
    const ready = once(client, 'status');
    socket.write(challenge + '\n');
    assert.deepEqual(await ready, [true]);
    assert.equal(client.send('demo_pause'), true);
  }
});
