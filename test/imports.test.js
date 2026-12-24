'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {crc32} = require('node:zlib');
const {Readable} = require('node:stream');
const {prepare,discover,candidates,publicIPv4,request,storeStream} = require('../src/main/imports');
const binary = path.resolve(__dirname,'../vendor/7zip/7z.exe');
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cope-import-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
  return dir;
}
test('only supported local game files are discovered, no unbounded recursion',async t=>{
  const dir = setup(t);
  fs.mkdirSync(path.join(dir,'replays'));
  for (const name of ['replays/demo-mirage.dem','notes.txt','match.zip']) fs.writeFileSync(path.join(dir,name),'test');
  const found = await discover(path.join(dir,'cfg'),path.join(dir,'imports'));
  assert.equal(found.length,2);
  assert.ok(found.find(item=>item.map === 'mirage'));
});
test('network imports reject local addresses and non-HTTPS URLs',async()=>{
  for(const ip of ['0.0.0.0','127.0.0.1','::1','192.168.0.1','169.254.169.254','10.1.1.1','172.16.0.1','100.64.0.1'])
    assert.equal(publicIPv4(ip),false);
  for(const url of ['file:///C:/dummy.dem','http://example.org','https://127.1/a','https://[::1]/','https://x:y@example.org/'])
    await assert.rejects(request(url,AbortSignal.timeout(2000)));
});
test('reject unsafe archive names, encrypted items and excessive output',async t=>{
  for (const name of ['..\\bad.dem','/bad.dem','-bad.dem','@bad.dem','foo:bar.dem','bad.txt'])
    assert.throws(()=>candidates('Path = '+name+'\nSize = 10'));
  assert.throws(()=>candidates('Path = bad.dem\nEncrypted = +'));
  assert.throws(()=>candidates('Path = bad.dem\nSize = 5000000000'));
  await assert.rejects(storeStream(Readable.from(['large']),path.join(setup(t),'part'),0,()=>{},undefined,4));
});
// Minimal uncompressed RAR 4 fixture with CRCs. No archiving software required to produce it.
function storedRar(name,data) {
  const header = (type,flags,body) => {
    const b = Buffer.alloc(body.length+7);
    b[2]=type;b.writeUInt16LE(flags,3);b.writeUInt16LE(b.length,5);body.copy(b,7);
    b.writeUInt16LE(crc32(b.subarray(2))&65535,0);
    return b;
  };
  const entry = Buffer.alloc(25+name.length);
  entry.writeUInt32LE(data.length,0);entry.writeUInt32LE(data.length,4);entry[8]=2;
  entry.writeUInt32LE(crc32(data),9);entry[17]=20;entry[18]=48;entry.writeUInt16LE(name.length,19);
  entry.writeUInt32LE(32,21);entry.write(name,25);
  return Buffer.concat([Buffer.from('526172211a0700','hex'),header(115,0,Buffer.alloc(6)),header(116,32768,entry),data,header(123,0,Buffer.alloc(0))]);
}
test('ZIP, 7z, BZ2 and RAR only extract the selected demo and reuse identical content', {skip:!fs.existsSync(binary)},async t=>{
  const dir = setup(t), directory=path.join(dir,'imports');
  const sample=Buffer.from('PBDEMS2\0fixture');
  fs.writeFileSync(path.join(dir,'match.dem'),sample);
  fs.writeFileSync(path.join(dir,'other.dem'),'PBDEMS2\0other');
  fs.writeFileSync(path.join(dir,'unrelated.txt'),'unrelated');
  for(const ext of ['zip','7z','bz2','rar']) {
    const source=path.join(dir,'match.'+ext);
    if(ext==='rar') fs.writeFileSync(source,storedRar('match.dem',sample));
    else execFileSync(binary,['a',source,'match.dem',...(ext==='bz2'?[]:['other.dem','unrelated.txt'])],{cwd:dir,windowsHide:true});
    const result = await prepare({source,directory,binary,report:()=>{},signal:new AbortController().signal,
      choose:list=>list.findIndex(x=>x.name==='match.dem')});
    assert.deepEqual(fs.readFileSync(result),sample);
  }
  assert.equal(fs.readdirSync(directory).length,1);
  const [file] = fs.readdirSync(directory);
  assert.match(file, /^duellens-/);
  const legacy = path.join(directory, file.replace(/^duellens-/, 'cope-'));
  fs.renameSync(path.join(directory, file), legacy);
  const reused = await prepare({source:path.join(dir,'match.rar'),directory,binary,
    report:()=>{},signal:new AbortController().signal});
  assert.equal(reused,legacy);
  await assert.rejects(prepare({source:path.join(dir,'match.zip'),directory,binary,report:()=>{},signal:new AbortController().signal,choose:()=>-1}),/cancel/);
  assert.equal(fs.readdirSync(directory).length,1);
});
