const fs = require('fs'),
  path = require('path'),
  dp = require('../src/native/demoparser2.win32-x64-msvc.node'),
  read = require('../src/main/review-worker');
const dir = process.argv[2],
  id = '76561198386265483';
for (const f of process.argv.slice(3)) {
  let p = dp.parsePlayerInfo(f).find((p) => p.name === 'donk');
  let name = path.basename(f);
  console.log(name, p?.steamid);
  if (p?.steamid !== id) continue;
  let x = read(f, id);
  console.log(x.duels.length, 'duels');
  fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(x));
}
