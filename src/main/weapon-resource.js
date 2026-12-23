'use strict';
// A bounded reader for the two-buffer binary KV3 v5 layout in weapons.vdata_c.
// Format reference: ValveResourceFormat, ResourceTypes/BinaryKV3.cs.
// Reject unknown layouts instead of guessing at weapon values.
const { expandBlock } = require('./radar-assets');

function check(ok) {
  if (!ok) throw Error('Unsupported or incomplete weapon resource');
}

function decode(bytes) {
  const directory = 8 + bytes.readUInt32LE(8);
  const blocks = bytes.readUInt32LE(12);
  check(blocks <= 64 && directory + blocks * 12 <= bytes.length);
  for (let i = 0; i < blocks; i++) {
    const p = directory + i * 12;
    if (bytes.toString('ascii', p, p + 4) !== 'DATA') continue;
    const start = p + 4 + bytes.readUInt32LE(p + 4);
    const end = start + bytes.readUInt32LE(p + 8);
    check(end <= bytes.length);
    return parseKV3(bytes.subarray(start, end));
  }
  throw Error('Missing DATA block');
}

function parseKV3(b) {
  const u32 = offset => b.readUInt32LE(offset);
  check(u32(0) === 0x4b563305 && u32(20) === 1 && u32(56) === 0);
  check(u32(72) + u32(80) === u32(48) && u32(48) <= 4 * 1024 * 1024);
  const split = 120 + u32(76);
  check(split + u32(84) === b.length);
  const aux = expandBlock(b.subarray(120, split), u32(72));
  const main = expandBlock(b.subarray(split), u32(80));
  // Values are stored in separate aligned lanes by width.
  function lanes(buf, start, counts) {
    let pos = start;
    const data = {};
    for (const size of [1, 2, 4, 8]) {
      const count = counts.shift();
      if (count) pos = Math.ceil(pos / size) * size;
      const end = pos + count * size;
      check(end <= buf.length);
      data[size] = { buf: buf.subarray(pos, end), pos: 0 };
      pos = end;
    }
    data.end = pos;
    return data;
  }
  const extra = lanes(aux, 0, [u32(28), u32(64), u32(32), u32(36)]);
  const values = lanes(main, u32(108) * 4, [u32(88), u32(92), u32(96), u32(100)]);
  const types = main.subarray(values.end, values.end + u32(40));
  check(values.end + types.length + 4 === main.length && main.readUInt32LE(main.length - 4) === 0xffeedd00);
  function take(lane, size, method) {
    const pos = lane[size].pos;
    lane[size].pos += size;
    return lane[size].buf[method](pos);
  }
  const int = () => take(values, 4, 'readInt32LE');
  const strings = [];
  const count = take(extra, 4, 'readUInt32LE');
  check(count < 50000);
  for (let i = 0; i < count; i++) {
    const lane = extra[1];
    const end = lane.buf.indexOf(0, lane.pos);
    check(end >= lane.pos);
    strings.push(lane.buf.toString('utf8', lane.pos, end));
    lane.pos = end + 1;
  }
  function string() {
    const id = int();
    check(id >= -1 && id < strings.length);
    return id === -1 ? '' : strings[id];
  }
  let cursor = 0, objects = 0, budget = 200000;
  function type() {
    const tag = types.readUInt8(cursor++);
    if (tag & 128) cursor++;
    if (tag & 64) cursor++;
    return tag & 63;
  }
  function read(tag, lane, depth) {
    check(depth < 24 && --budget >= 0);
    switch (tag) {
      case 1: return null;
      case 2: return !!take(lane, 1, 'readUInt8');
      case 3: return Number(take(lane, 8, 'readBigInt64LE'));
      case 4: return Number(take(lane, 8, 'readBigUInt64LE'));
      case 5: return take(lane, 8, 'readDoubleLE');
      case 6: return string();
      case 9: {
        check(objects < u32(108));
        const length = main.readUInt32LE(objects++ * 4);
        const result = Object.create(null);
        for (let i = 0; i < length; i++) {
          const child = type();
          const name = string();
          result[name] = read(child, values, depth + 1);
        }
        return result;
      }
      case 8: case 10: case 24: case 25: {
        const length = tag >= 24 ? take(values, 1, 'readUInt8') : int();
        check(length >= 0 && length <= 8192);
        const item = tag === 8 ? null : type();
        const items = [];
        for (let i = 0; i < length; i++) items.push(read(item ?? type(), tag === 25 ? extra : values, depth + 1));
        return items;
      }
      case 11: return take(lane, 4, 'readInt32LE');
      case 12: return take(lane, 4, 'readUInt32LE');
      case 13: return true;
      case 14: return false;
      case 15: case 17: case 26: return 0;
      case 16: case 18: case 27: return 1;
      case 19: return take(lane, 4, 'readFloatLE');
      case 20: return take(lane, 2, 'readInt16LE');
      case 21: return take(lane, 2, 'readUInt16LE');
      case 22: return take(lane, 1, 'readInt8');
      case 23: return take(lane, 1, 'readUInt8');
      default: throw Error('Unsupported weapon field type ' + tag);
    }
  }
  const root = read(type(), values, 0);
  check(cursor === types.length && objects === u32(108));
  return root;
}

module.exports = { decode };
