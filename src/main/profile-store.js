'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Keep the original bytes until an exclusive backup succeeds. A read error
// (e.g. sharing violation) must never be treated as a missing profile.
function profileStore(file) {
  let writable = false;
  return {
    load() {
      writable = false;
      let raw;
      try { raw = fs.readFileSync(file); }
      catch (err) { writable = err.code === 'ENOENT'; return {}; }
      try {
        const data = JSON.parse(raw.toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid profile');
        writable = true;
        return data;
      } catch {
        for (let n = 0; n < 1000; n++) {
          try {
            fs.writeFileSync(file + (n ? '.' + n : '') + '.bak', raw, { flag: 'wx', mode: 0o600 });
            writable = true;
            break;
          } catch (err) { if (err.code !== 'EEXIST') break; }
        }
        return {};
      }
    },
    save(data, indent) {
      if (!writable) return false;
      const tmp = file + '.tmp';
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(data, null, indent), { mode: 0o600 });
        fs.renameSync(tmp, file);
        return true;
      } catch { return false; }
    },
  };
}
module.exports = { profileStore };
