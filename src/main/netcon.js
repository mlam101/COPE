'use strict';
// Client for CS2's telnet console (launch CS2 with  -netconport 2121).
// Lets the app jump the demo to a duel, pause, change speed, spectate a player.
const net = require('net');
const { EventEmitter } = require('events');

class Netcon extends EventEmitter {
  constructor({ port = 2121, host = '127.0.0.1' } = {}) {
    super();
    this.queryId = 0;
    this.port = port; this.host = host; this.sock = null; this.connected = false; this.timer = null;
  }
  connect() {
    if (this.sock || this.stopped) return;
    const s = net.connect(this.port, this.host);
    this.sock = s;
    s.setEncoding('utf8');
    s.on('connect', () => {
      this.connected = true;
      if (process.env.COPE_NETCON_PASSWORD) this.send('PASS ' + process.env.COPE_NETCON_PASSWORD);
      this.emit('status', true);
    });
    let partial = '';
    s.on('data', (data) => {
      if (this.sock !== s) return;
      const lines = (partial + data).split('\n');
      partial = lines.pop().slice(-8192);
      for (const raw of lines) {
        const line = raw.trim();
        const completed = /^Demo Skipping finished at tick (\d+)$/i.exec(line);
        if (completed) this.emit('seek-complete', Number(completed[1]));
        this.emit('line', line);
      }
    });
    const drop = () => {
      if (this.sock !== s) return;
      this.sock = null;
      if (this.connected) this.emit('status', false);
      this.connected = false;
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
    const marker = 'cope_position_' + (++this.queryId);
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
  stop() { this.stopped = true; clearTimeout(this.timer); if (this.sock) this.sock.destroy(); }
}

module.exports = { Netcon };
