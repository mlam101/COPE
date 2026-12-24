'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { packMovement } = require('../core/movement-samples');
const { movement } = require('../core/native-columns');
const { speedTimelines, TIMELINE_EVERY } = require('../core/demo-loader');

const { file, meta } = workerData;
// Passing the path lets the native parser memory-map the recording for each
// read. The interactive worker already holds the demo for event analysis.
parentPort.on('message', ({ ids, sampleEnd }) => {
  try {
    if (sampleEnd != null) {
      // Cap the native result even for a recording with a long eventless tail.
      const ticks = Array.from({ length: sampleEnd + 1 }, (_, t) => t);
      const groups = movement(file, ids, ticks, meta.buttonsProp);
      const samples = ids.map(id => [id, packMovement(groups[id], meta.buttonsProp)]);
      const buffers = samples.flatMap(([, data]) => Object.values(data)
        .filter(ArrayBuffer.isView).map(view => view.buffer));
      parentPort.postMessage({ samples }, buffers);
      return;
    }
    const timelines = speedTimelines(file, ids, meta.lastTick, TIMELINE_EVERY, meta.buttonsProp, meta.tickrate || 64);
    // Transfer compact JSON bytes instead of cloning millions of nested values.
    const curves = Array.from(timelines, ([id, rows]) => [id, new TextEncoder().encode(JSON.stringify(rows))]);
    parentPort.postMessage({ curves }, curves.map(([, bytes]) => bytes.buffer));
  } catch (error) {
    parentPort.postMessage({ error: error.message || String(error) });
  }
});
