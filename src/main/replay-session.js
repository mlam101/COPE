'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { promisify } = require('node:util');

// Use a fixed script and numeric socket selectors. Never request command lines
// or put session credentials in a PowerShell command or renderer IPC message.
async function inspect(port = 0, peer = 0) {
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = [
    "$ErrorActionPreference='Stop'",
    "$games=@(Get-Process -Name cs2 -ErrorAction SilentlyContinue | ForEach-Object {",
    "  [pscustomobject]@{pid=$_.Id; exe=$_.Path; born=$_.StartTime.ToFileTimeUtc().ToString()}",
    "})",
    "$owner=0",
    "if($env:COPE_PEER -ne '0'){",
    "  $owner=(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ([int]$env:COPE_PORT) -RemoteAddress 127.0.0.1 -RemotePort ([int]$env:COPE_PEER) -State Established).OwningProcess",
    "}",
    "[pscustomobject]@{games=$games;owner=$owner;steam=[bool](Get-Process -Name steam -ErrorAction SilentlyContinue)} | ConvertTo-Json -Compress",
  ].join('\n');
  const { stdout } = await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 9000, env: { ...process.env, COPE_PORT: String(port), COPE_PEER: String(peer) },
  });
  return JSON.parse(stdout);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer(s => s.destroy());
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function sameProcess(session, game) {
  return game?.pid === session.pid && game.born === session.born &&
    game.exe?.toLowerCase() === session.exe.toLowerCase();
}

function demoName(file, exe) {
  if (!file) return null;
  // Only local files. CS2 interprets console separators even without a shell.
  if (typeof file !== 'string' || !/^[a-z]:[\\/]/i.test(file) || !/\.dem$/i.test(file) ||
      /[";\x00-\x1f]|\s[+-]/.test(file) || file.slice(2).includes(':')) return null;
  const root = path.win32.resolve(path.win32.dirname(exe), '../../csgo');
  const name = path.win32.relative(root, file);
  if (/^[+-]/.test(name)) return null;
  return (name.startsWith('..') || path.win32.isAbsolute(name) ? file : name).replaceAll('\\', '/');
}

function validSession(s, exe) {
  return !!s && Number.isSafeInteger(s.pid) && s.pid > 0 && /^\d{15,20}$/.test(s.born) &&
    Number.isInteger(s.port) && s.port >= 1024 && s.port <= 65535 &&
    typeof s.password === 'string' && /^[a-f0-9]{32}$/.test(s.password) &&
    typeof s.exe === 'string' && s.exe.toLowerCase() === exe?.toLowerCase();
}

class ReplaySession {
  constructor({ directory, safeStorage, netcon, defaultPort, executable, notify, probe = inspect, launch = spawn, allocate = freePort }) {
    this.file = path.join(directory, 'replay-session.bin');
    Object.assign(this, { safeStorage, netcon, defaultPort, executable, notify, probe, launch, allocate });
    this.session = null;
    this.busy = false;
    this.phase = 'idle';
    netcon.on('status', on => {
      if (this.session && !this.stopped) this.status(on ? 'connected' : 'connecting');
    });
  }
  status(phase, error) {
    this.phase = phase;
    this.notify({ phase, error });
  }
  attach(session) {
    this.session = session;
    this.status('connecting');
    this.netcon.useEndpoint(session.port, async peer => {
      const { games, owner } = await this.probe(session.port, peer);
      if (this.session !== session || owner !== session.pid || !games.some(g => sameProcess(session, g))) return null;
      return session.password;
    });
    // Also cover a game inherited after restarting DuelLens, when there is no ChildProcess.
    const started = Date.now();
    this.timer = setInterval(() => {
      try { process.kill(session.pid, 0); } // existence check only
      catch (err) { if (err.code === 'ESRCH') this.ended(session); }
      if (this.session === session && this.phase === 'connecting' && Date.now() - started > 60000)
        this.status('retry', "Console unavailable. DuelLens is still trying to reconnect.");
    }, 2000);
    this.timer.unref();
  }
  ended(session) {
    if (this.session !== session || this.stopped) return;
    clearInterval(this.timer);
    this.session = null;
    this.clearSaved();
    this.netcon.useEndpoint(this.defaultPort);
    this.status('idle');
  }
  clearSaved() {
    try { fs.unlinkSync(this.file); } catch { /* Missing or inaccessible. */ }
  }
  async restore() {
    if (!fs.existsSync(this.file)) return false;
    this.busy = true;
    this.status('checking');
    try {
      if (!await this.safeStorage.isAsyncEncryptionAvailable()) throw Error();
      const { result } = await this.safeStorage.decryptStringAsync(fs.readFileSync(this.file));
      const saved = JSON.parse(result);
      if (!validSession(saved, this.executable()) || !(await this.probe()).games.some(g => sameProcess(saved, g))) {
        this.clearSaved();
        this.status('idle');
        return false;
      }
      this.attach(saved);
      return true;
    } catch {
      this.status('idle', "Unable to verify the replay session. Exit CS2 before trying again.");
      return false;
    } finally { this.busy = false; }
  }
  async start(file, trueView = false) {
    if (this.busy) return { ok: false, error: "Launching." };
    this.busy = true;
    const fail = error => ({ ok: false, error });
    try {
      const exe = this.executable();
      if (!exe || !fs.existsSync(exe)) return fail("CS2 installation not found.");
      const demo = demoName(file, exe);
      if (file && (!demo || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()))
        return fail("Choose a local .dem file with a CS2-compatible name.");
      if (this.session) {
        if (!this.netcon.connected) return fail("Connecting to CS2.");
        return { ok: true, existing: true, demo };
      }
      if (!await this.safeStorage.isAsyncEncryptionAvailable()) return fail("Windows encryption unavailable. Launch canceled.");
      const info = await this.probe();
      if (info.games.length) return fail("CS2 is already running outside this session. Close it before launching replay mode.");
      if (!info.steam) return fail("Open Steam before launching CS2.");
      const port = await this.allocate();
      const password = randomBytes(16).toString('hex');
      const args = ['-steam', '-insecure', '-ip', '127.0.0.1', '-netconport', String(port), '-netconpassword', password];
      if (trueView) args.push('+cl_demo_predict', '2');
      if (demo) args.push('+playdemo', demo);
      const child = this.launch(exe, args, { cwd: path.dirname(exe), shell: false, detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('spawn', resolve);
      });
      child.unref();
      const game = (await this.probe()).games.find(g => g.pid === child.pid);
      const session = { ...game, port, password, ...(trueView && {trueView:true}) };
      if (!validSession(session, exe) || child.exitCode != null)
        return fail("CS2 launch could not be verified. Close the game before trying again.");
      child.once('exit', () => this.ended(session));
      let saved = false;
      try {
        const encrypted = await this.safeStorage.encryptStringAsync(JSON.stringify(session));
        fs.writeFileSync(this.file + '.tmp', encrypted, { mode: 0o600 });
        fs.renameSync(this.file + '.tmp', this.file);
        saved = true;
      } catch {
        try { fs.unlinkSync(this.file + '.tmp'); } catch { /* No partial save. */ }
      }
      if (child.exitCode != null || child.signalCode) {
        this.clearSaved();
        return fail("CS2 exited during launch.");
      }
      this.attach(session);
      return { ok: true, saved, demo };
    } catch {
      // Errors from spawn may contain the entire argument list.
      return fail("Could not launch or verify CS2. Check Steam and the local demo.");
    } finally { this.busy = false; }
  }
  stop() { this.stopped = true; clearInterval(this.timer); }
}

module.exports = { ReplaySession, demoName, sameProcess, validSession, inspect };
