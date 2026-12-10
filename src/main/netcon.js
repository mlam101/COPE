'use strict';
// Client for CS2's telnet console (launch CS2 with  -netconport 2121).
// Lets the app jump the demo to a duel, pause, change speed, spectate a player.
const net = require('net');
const { EventEmitter } = require('events');

class Netcon extends EventEmitter {
  constructor({ port = 2121, host = '127.0.0.1' } = {}) {
    super();
    this.port = port; this.host = host; this.sock = null; this.connected = false; this.timer = null;
  }
  connect() {
    if (this.sock || this.stopped) return;
    const s = net.connect(this.port, this.host);
    this.sock = s;
    s.setEncoding('utf8');
    s.on('connect', () => { this.connected = true; this.emit('status', true); });
    s.on('data', (d) => this.emit('output', d));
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
  gotoTick(tick) { return this.send(`demo_gototick ${Math.max(0, Math.round(tick))}`); }
  pause() { return this.send('demo_pause'); }
  resume() { return this.send('demo_resume'); }
  togglePause() { return this.send('demo_togglepause'); }
  timescale(x) { return this.send(`demo_timescale ${x}`); }
  spectate(name) { return this.send(`spec_player "${String(name).replace(/"/g, '')}"`); }
  stop() { this.stopped = true; clearTimeout(this.timer); if (this.sock) this.sock.destroy(); }
}

module.exports = { Netcon };
