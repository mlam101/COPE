'use strict';
// Only read installed overview metadata and radar textures. No game assets
// are written to the project, the analysis cache or the installer.
const fs = require('node:fs');
const path = require('node:path');

function check(ok) { if (!ok) throw Error('Unsupported or invalid CS2 radar'); }

function readAt(file, offset, length) {
  check(length >= 0 && length <= 32*1024*1024);
  const fd = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.alloc(length);
    check(fs.readSync(fd,bytes,0,length,offset) === length);
    return bytes;
  } finally { fs.closeSync(fd); }
}

function overviewIndex(dir) {
  const file = path.join(dir,'pak01_dir.vpk');
  const h = readAt(file,0,28);
  check(h.readUInt32LE(0) === 0x55aa1234 && [1,2].includes(h.readUInt32LE(4)));
  const start = h.readUInt32LE(4) === 2 ? 28 : 12;
  const tree = readAt(file,start,h.readUInt32LE(8));
  let i = 0;
  function word() {
    const at = i, end = tree.indexOf(0,i);
    check(end >= at);
    i = end+1;
    return tree.toString('utf8',at,end);
  }
  const index = new Map();
  for (let ext; (ext=word());) for (let folder; (folder=word());) {
    const keep = (ext==='txt' && folder==='resource/overviews') ||
      (ext==='vtex_c' && folder==='panorama/images/overheadmaps');
    for (let name; (name=word());) {
      const preload = tree.readUInt16LE(i+4);
      check(tree.readUInt16LE(i+16) === 65535 && i+18+preload <= tree.length);
      if (keep) {
        const part = tree.readUInt16LE(i+6);
        const external = part !== 0x7fff;
        index.set(name,{
          file: external ? path.join(dir,'pak01_'+String(part).padStart(3,'0')+'.vpk') : file,
          offset: tree.readUInt32LE(i+8) + (external ? 0 : start+tree.length),
          size: tree.readUInt32LE(i+12),
          prefix: Buffer.from(tree.subarray(i+18,i+18+preload)),
        });
      }
      i += 18+preload;
    }
  }
  return index;
}

function asset(entry) {
  check(entry);
  return Buffer.concat([entry.prefix,readAt(entry.file,entry.offset,entry.size)]);
}

function calibration(text) {
  const number = key => Number(new RegExp('"'+key+'"\\s+"?(-?[\\d.]+)','i').exec(text)?.[1]);
  const x = number('pos_x'), y = number('pos_y'), scale = number('scale');
  check(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(scale) && scale > 0);
  const result = { x, y, scale };
  const lower = /"lower"\s*\{([^}]+)\}/i.exec(text);
  if (lower) {
    result.split = Number(/"AltitudeMax"\s*"?(-?[\d.]+)/i.exec(lower[1])?.[1]);
    check(Number.isFinite(result.split));
  }
  return result;
}

// Decode a raw LZ4 block into a fixed-size image. Repeated matches may overlap.
function expandBlock(src, size) {
  const out = Buffer.alloc(size);
  let i=0, j=0;
  function length(n) {
    if (n===15) {
      let b;
      do { check(i<src.length); b=src[i++]; n+=b; } while (b===255);
    }
    return n;
  }
  while (i<src.length) {
    const token=src[i++], literals=length(token>>4);
    check(i+literals<=src.length && j+literals<=size);
    src.copy(out,j,i,i+literals);
    i+=literals; j+=literals;
    if (i===src.length) break;
    const distance=src.readUInt16LE(i); i+=2;
    const end=j+4+length(token&15);
    check(distance>0 && distance<=j && end<=size);
    for (;j<end;j++) out[j]=out[j-distance];
  }
  check(j===size);
  return out;
}

// CS2's current panorama radars are BGRA8888 VTEX resources. The largest
// mip is stored last. Ignore unsupported formats rather than guessing.
function texture(buf) {
  const tail=buf.readUInt32LE(0);
  let block=8+buf.readUInt32LE(8), data;
  const count=buf.readUInt32LE(12);
  check(count<=128 && tail<=buf.length);
  for (let i=0;i<count;i++,block+=12) {
    if (buf.toString('ascii',block,block+4)==='DATA') data=block+4+buf.readUInt32LE(block+4);
  }
  check(data && data+40<=tail && buf.readUInt16LE(data)===1);
  const width=buf.readUInt16LE(data+20), height=buf.readUInt16LE(data+22);
  check(width>0 && width===height && width<=2048 && buf[data+26]===28);
  const bytes=width*height*4;
  let length=bytes;
  const n=buf.readUInt32LE(data+36);
  check(n<=64);
  let p=data+32+buf.readUInt32LE(data+32);
  for (let i=0;i<n;i++,p+=12) {
    if (buf.readUInt32LE(p)!==4) continue;
    const info=p+4+buf.readUInt32LE(p+4);
    const method=buf.readUInt32LE(info);
    check(method<=1 && buf.readUInt32LE(info+8)===buf[data+27]);
    if (method===1) length=buf.readUInt32LE(info+4+buf.readUInt32LE(info+4));
  }
  check(length>0 && length<=bytes && tail+length<=buf.length);
  const mip=buf.subarray(buf.length-length);
  const pixels=length===bytes ? Buffer.from(mip) : expandBlock(mip,bytes);
  for (let i=0;i<bytes;i+=4) {
    const blue=pixels[i]; pixels[i]=pixels[i+2]; pixels[i+2]=blue;
  }
  return { width, height, pixels };
}

let index;
function loadOverview(dir, map) {
  check(/^[\w-]+$/.test(map));
  index ??= overviewIndex(dir);
  const info=calibration(asset(index.get(map)).toString('utf8').replace(/\/\/[^\n]*/g,''));
  function image(name) {
    return texture(asset(index.get(name+'_radar_psd') || index.get(name+'_radar_tga')));
  }
  return {...info, upper:image(map), lower:info.split!=null ? image(map+'_lower') : null};
}
module.exports={loadOverview, calibration, texture, expandBlock, overviewIndex};
