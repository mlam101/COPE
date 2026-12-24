'use strict';
// Client for CS2's telnet console (managed replay or manual connection).
// Lets the app jump the demo to a duel, pause, change speed, spectate a player.
const net = require('net');
const { EventEmitter } = require('events');
const { randomBytes } = require('node:crypto');

class Netcon extends EventEmitter {
  constructor({ port = 2121, host = '127.0.0.1' } = {}) {
    super();
    this.queryId = 0;
    this.port = port; this.host = host; this.sock = null; this.connected = false; this.timer = null;
  }
  useEndpoint(port, authorize = null) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.sock?.destroy();
    this.sock = null;
    this.authorize = authorize;
    this.port = port;
    if (this.connected) {
      this.connected = false;
      this.emit('status', false);
    }
    this.connect();
  }
  connect() {
    if (this.sock || this.stopped) return;
    const s = net.connect(this.port, this.host);
    this.sock = s;
    s.setEncoding('utf8');
    let challenge = null, timeout;
    const ready = () => {
      clearTimeout(timeout);
      this.connected = true;
      this.emit('status', true);
    };
    s.on('connect', async () => {
      if (s !== this.sock || this.stopped) return;
      if (!this.authorize) {
        if (process.env.COPE_NETCON_PASSWORD) s.write('PASS ' + process.env.COPE_NETCON_PASSWORD + '\n');
        return ready();
      }
      // Check the owner of this exact connection before disclosing the session secret.
      timeout = setTimeout(() => s.destroy(), 15000);
      try {
        const password = await this.authorize(s.localPort);
        if (!password || s !== this.sock || this.stopped || s.destroyed) return s.destroy();
        challenge = 'duellens_ready_' + randomBytes(16).toString('hex');
        s.write('PASS ' + password + '\necho ' + challenge + '\n');
      } catch { s.destroy(); }
    });
    let partial = '';
    s.on('data', (data) => {
      if (this.sock !== s) return;
      const lines = (partial + data).split('\n');
      partial = lines.pop().slice(-8192);
      for (const raw of lines) {
        const line = raw.trim();
        if (!this.connected) {
          if (challenge && line === challenge) ready();
          continue;
        }
        const completed = /^Demo Skipping finished at tick (\d+)$/i.exec(line);
        if (completed) this.emit('seek-complete', Number(completed[1]));
        this.emit('line', line);
      }
    });
    const drop = () => {
      clearTimeout(timeout);
      if (this.sock !== s) return;
      this.sock = null;
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) this.emit('status', false);
      clearTimeout(this.timer);
      if (!this.stopped) this.timer = setTimeout(() => this.connect(), 3000); // keep retrying quietly
    };
    s.on('error', drop);
    s.on('close', drop);
  }
  send(cmd) {
    if (!this.connected) return false;
    this.sock.write(cmd.replace(/[\r\n]/g, ' ') + '\n');
    return true;
  }
  readDemoPosition() {
    if (!this.connected) return Promise.resolve('');
    const marker = 'duellens_position_' + (++this.queryId);
    return new Promise((resolve) => {
      let capturing = false, position = '';
      const finish = (text) => {
        clearTimeout(timer);
        this.off('line', onLine);
        this.off('status', onStatus);
        resolve(text);
      };
      const onStatus = () => finish('');
      const onLine = (line) => {
        if (line === marker + '_begin') capturing = true;
        else if (line === marker + '_end' && capturing) finish(position);
        else if (capturing && /^Currently playing /i.test(line)) position = line;
      };
      const timer = setTimeout(() => finish(''), 900);
      this.on('line', onLine);
      this.once('status', onStatus);
      this.send('echo ' + marker + '_begin');
      this.send('demo_goto');
      this.send('echo ' + marker + '_end');
    });
  }
  gotoTick(tick, pauseAtTarget = false) { return this.send(`demo_gototick ${Math.max(0, Math.round(tick))}${pauseAtTarget ? ' 0 1' : ''}`); }
  pause() { return this.send('demo_pause'); }
  resume() { return this.send('demo_resume'); }
  togglePause() { return this.send('demo_togglepause'); }
  timescale(x) { return this.send(`demo_timescale ${x}`); }
  spectate(name) { return this.quotedCommand('spec_player', name); }
  playDemo(file, tick) {
    if (!Number.isSafeInteger(tick) || tick < 0) return false;
    return this.quotedCommand('playdemo', file, ' start=' + tick);
  }
  quotedCommand(command, value, suffix = '') {
    if (typeof value !== 'string' || !value || /[";\r\n\x00]/.test(value)) return false;
    return this.send(command + ' "' + value + '"' + suffix);
  }
  stop() { this.stopped = true; this.authorize = null; clearTimeout(this.timer); if (this.sock) this.sock.destroy(); }
}

module.exports = { Netcon };
