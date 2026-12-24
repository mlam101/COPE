'use strict';
// A native parser abort takes down its process, including every worker thread.
// Keep it out of Electron's main process. The relay can update the two atomic
// slots even while a synchronous parse is busy on the worker thread.
const { Worker } = require('node:worker_threads');
const { EventEmitter } = require('node:events');
const versions = require('../core/weapon-versions');
const path = require('node:path');
const slot = () => new Int32Array(new SharedArrayBuffer(4));

if (process.parentPort) {
  const parent = process.parentPort;
  let thread, selection, camera, loadId;
  parent.on('message', ({data}) => {
    if (!thread) {
      versions.install(data.bank);
      const opts = data.opts;
      if (data.analysis) opts.workerData.selection = selection = slot();
      // Keep the DLL resident while child timeline/batch workers come and go.
      if (process.platform === 'win32' && process.arch === 'x64')
        require('../native/demoparser2.win32-x64-msvc.node');
      thread = new Worker(data.entry, opts);
      thread.on('message', value => parent.postMessage({value}));
      thread.once('error', error => parent.postMessage({failure:error.message}));
      thread.once('exit', code => parent.postMessage({end:code}));
      return;
    }
    if (selection) {
      Atomics.store(selection, 0, data.generation);
      if (data.message?.type === 'load') {
        loadId = data.message.id;
        data.message.importCamera = camera = slot();
      }
      if (camera && data.loadId === loadId) Atomics.store(camera, 0, data.index);
    }
    if (data.message) thread.postMessage(data.message);
  });
}

class Reader extends EventEmitter {
  constructor(entry, opts = {}) {
    super();
    const analysis = !!opts.workerData?.selection;
    this.selection = opts.workerData?.selection;
    const child = this.child = require('electron').utilityProcess.fork(__filename, [], {
      env: require('./reader-budget').readerEnv(path.basename(entry, '.js')),
      serviceName: 'DuelLens ' + path.basename(entry, '.js'),
    });
    this.closed = new Promise(resolve => child.once('exit', code => {
      this.child = null;
      resolve(code);
      this.emit('exit', code);
    }));
    child.once('error', error => this.emit('error', error));
    child.on('message', data => {
      if (this.stopping) return;
      if ('failure' in data) this.emit('error', new Error(data.failure));
      else if ('end' in data) this.terminate();
      else this.emit('message', data.value);
    });
    if (analysis) opts = {workerData:{...opts.workerData,selection:undefined}};
    child.postMessage({entry, opts, analysis, bank:versions.active()});
  }
  sync(loadId, index) {
    this.child?.postMessage({generation:Atomics.load(this.selection, 0), loadId, index});
  }
  postMessage(message) {
    if (!this.child || this.stopping) throw Error('Demo reader stopped');
    if (message.importCamera) message = {...message, importCamera:undefined};
    this.child.postMessage({message, generation:this.selection && Atomics.load(this.selection, 0)});
  }
  terminate() {
    this.stopping = true;
    this.child?.kill();
    return this.closed;
  }
}

// Node tools and tests already run outside the desktop process.
module.exports = process.type === 'browser' ? Reader : Worker;
