'use strict';
const fs = require('node:fs');
const http = require('node:https');
const dns = require('node:dns/promises');
const { isIPv4 } = require('node:net');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const LIMIT = 2 ** 31 - 1;
function publicIPv4(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return !([0,10,127].includes(a) || a >= 224 || a === 169 && b === 254 ||
    a === 100 && b >= 64 && b < 128 || a === 172 && b >= 16 && b < 32 ||
    a === 192 && [0,168,88].includes(b) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) ||
    a === 203 && b === 0 && c === 113);
}
async function request(url, signal, hops = 0) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || hops > 4 || u.hostname.includes(':'))
    throw Error('https');
  // Validate and pin the resolved address for each hop. No cookies or ambient credentials.
  const ip = (await dns.lookup(u.hostname, { family: 4 })).address;
  if (!publicIPv4(ip)) throw Error('https');
  const res = await new Promise((resolve, reject) => {
    const req = http.get(u, { signal, family: 4, agent: false, lookup: (_, opts, cb) => cb(null, ip, 4) }, resolve);
    req.setTimeout(30000, () => req.destroy(Error('timeout')));
    req.on('error', reject);
  });
  if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
    res.destroy();
    return request(new URL(res.headers.location, u), signal, hops + 1);
  }
  if (res.statusCode !== 200) { res.destroy(); throw Error('download'); }
  return res;
}
async function storeStream(stream, target, total, progress, signal, limit = LIMIT) {
  let n = 0, last = 0;
  if (total > limit) { stream.destroy(); throw Error('size'); }
  const meter = new Transform({ transform(buf, encoding, cb) {
    n += buf.length;
    if (n > limit) return cb(Error('size'));
    if (Date.now() - last >= 200) { progress(n, total); last = Date.now(); }
    cb(null, buf);
  } });
  await pipeline(stream, meter, fs.createWriteStream(target, { flags: 'wx' }), {signal});
  if (!n || total && total !== n) throw Error('truncated');
  progress(n, n);
}
module.exports = {request, storeStream, publicIPv4, LIMIT};
