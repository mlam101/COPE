'use strict';
// Read overview metadata, map previews, radar textures and equipment icons from the local installation. No game assets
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

function overviewIndex(dir, archive = 'pak01_dir.vpk', weaponsOnly = false) {
  const file = path.join(dir, archive);
  const base = archive.replace(/(?:_dir)?\.vpk$/i, '');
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
    const equipment = ext==='vsvg_c' && folder==='panorama/images/icons/equipment';
    const preview = ext === 'vtex_c' && folder === 'panorama/images/map_icons/screenshots/360p';
    const mapPackage = ext === 'vpk' && folder === 'maps';
    const keep = mapPackage || preview || equipment || (ext==='txt' && folder==='resource/overviews') ||
      (ext==='vtex_c' && folder==='panorama/images/overheadmaps');
    for (let name; (name=word());) {
      const preload = tree.readUInt16LE(i+4);
      check(tree.readUInt16LE(i+16) === 65535 && i+18+preload <= tree.length);
      if (weaponsOnly ? folder === 'scripts' && ext === 'vdata_c' && name === 'weapons' : keep) {
        const part = tree.readUInt16LE(i+6);
        const external = part !== 0x7fff;
        const prefix = mapPackage ? 'map/' : preview ? 'preview/' : equipment ? 'gear/' : '';
        index.set(prefix+name,{
          crc: tree.readUInt32LE(i),
          file: external ? path.join(dir,base+'_'+String(part).padStart(3,'0')+'.vpk') : file,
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

// Keep SVGs in image context, never insert game markup into the dashboard DOM.
function equipmentIcons(index) {
  const icons={};
  for(const name of ('flashbang hegrenade smokegrenade incgrenade molotov decoy ak47 m4a1 m4a1_silencer awp ssg08 galilar famas aug sg556 mac10 mp9 mp7 mp5sd bizon p90 ump45 glock hkp2000 usp_silencer p250 fiveseven tec9 deagle elite revolver cz75a nova xm1014 mag7 sawedoff negev m249 g3sg1 scar20 vest vesthelm defuser c4').split(' ')){
    try{
      const entry=index.get('gear/'+name);
      if(!entry||entry.size>256*1024)continue;
      const buf=asset(entry),start=buf.indexOf('<svg'),end=buf.indexOf('</svg>',start);
      if(start>=0&&end>start)icons[name]='data:image/svg+xml;base64,'+buf.subarray(start,end+6).toString('base64');
    }catch{ /* The dashboard has fallback pictograms. */ }
  }
  return icons;
}
let index, indexedDir;
function gameIndex(dir) {
  if (indexedDir !== dir) {
    index = overviewIndex(dir);
    indexedDir = dir;
  }
  return index;
}

// Workshop packages are named after an item ID, not after the playable map.
// Only inspect their directory trees if the game itself has no matching map.
let workshop;
function workshopMaps(dir) {
  const root = path.resolve(dir, '../../../../workshop/content/730');
  if (workshop?.root === root && Date.now() < workshop.until) return workshop.maps;
  const maps = new Map();
  let items;
  try { items = fs.readdirSync(root); }
  catch (error) {
    if (error.code === 'ENOENT') return maps;
    throw error;
  }
  for (const id of items) {
    if (!/^\d+$/.test(id)) continue;
    const folder = path.join(root, id);
    const archive = fs.existsSync(path.join(folder, id+'_dir.vpk')) ? id+'_dir.vpk' : id+'.vpk';
    try {
      const entries = overviewIndex(folder, archive);
      for (const key of entries.keys()) {
        if (!key.startsWith('map/')) continue;
        const name = key.slice(4);
        const preview = entries.get('preview/'+name+'_png');
        maps.set('workshop/'+id+'/'+name, preview);
        if (!maps.has(name) || preview) maps.set(name, preview);
      }
    } catch { /* An incomplete download must not hide other Workshop items. */ }
  }
  workshop = { root, maps, until: Date.now()+60000 };
  return maps;
}

// Panorama's 360p previews contain a PNG immediately after the resource header.
function previewPng(buf) {
  const offset = buf.readUInt32LE(0);
  check(offset >= 16 && offset + 33 <= buf.length);
  check(buf.toString('hex',offset,offset+16) === '89504e470d0a1a0a0000000d49484452');
  check(buf.readUInt32BE(offset+16) === 640 && buf.readUInt32BE(offset+20) === 360);
  return 'data:image/png;base64,' + buf.subarray(offset).toString('base64');
}

function loadPreview(dir, map) {
  check(/^(?:workshop\/\d{1,20}\/)?[a-z0-9_-]{1,64}$/.test(map));
  if (!dir) return {state:'no-game'};
  const name = path.basename(map);
  let entry, state = 'unknown';
  try {
    const files = gameIndex(dir);
    if (map === name) entry = files.get('preview/'+name+'_png');
    if (map === name && files.has('map/'+name)) state = 'available';
  } catch { /* Map packages may still be accessible without Panorama. */ }
  try {
    const maps = path.join(dir, 'maps');
    if (map === name && fs.statSync(path.join(maps,name+'.vpk'), {throwIfNoEntry:false})?.isFile()) {
      state = 'available';
    } else if (state !== 'available' && fs.statSync(maps).isDirectory()) {
      const items = workshopMaps(dir);
      state = items.has(map) ? 'available' : 'missing';
      entry ??= items.get(map);
    }
  } catch { /* Do not report a missing map when the directory is inaccessible. */ }
  if (entry && entry.size <= 2*1024*1024) {
    try { return {state, url:previewPng(asset(entry))}; }
    catch { /* Preserve availability even when the image format is unsupported. */ }
  }
  return {state};
}

function loadOverview(dir, map) {
  check(/^[\w-]+$/.test(map));
  const index = gameIndex(dir);
  const info=calibration(asset(index.get(map)).toString('utf8').replace(/\/\/[^\n]*/g,''));
  function image(name) {
    return texture(asset(index.get(name+'_radar_psd') || index.get(name+'_radar_tga')));
  }
  return {...info, icons:equipmentIcons(index), upper:image(map), lower:info.split!=null ? image(map+'_lower') : null};
}
module.exports={asset, loadOverview, loadPreview, previewPng, calibration, texture, expandBlock, overviewIndex};
