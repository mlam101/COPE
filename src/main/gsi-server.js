'use strict';
// Minimal HTTP receiver for CS2 Game State Integration POSTs.
const http = require('http');
const { EventEmitter } = require('events');

class GsiServer extends EventEmitter {
  constructor({ port = 3555, token = 'duellens' } = {}) {
    super();
    this.port = port; this.token = token; this.server = null; this.lastAt = 0;
  }
  start() {
    this.server = http.createServer((req, res) => {
      if (req.method !== 'POST') { res.writeHead(200); res.end('DuelLens GSI listener'); return; }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2e6) req.destroy(); });
      req.on('end', () => {
        res.writeHead(200); res.end();
        try {
          const data = JSON.parse(body);
          if (this.token && (!data.auth || data.auth.token !== this.token)) return;
          this.lastAt = Date.now();
          this.emit('state', data, this.lastAt);
        } catch { /* ignore malformed */ }
      });
    });
    this.server.on('error', (e) => this.emit('error', e));
    this.server.listen(this.port, '127.0.0.1');
    return this;
  }
  stop() { if (this.server) this.server.close(); }
}

module.exports = { GsiServer };
