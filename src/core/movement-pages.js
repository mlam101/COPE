'use strict';

// Keep prepared curves in small, independently readable pages. This avoids
// copying thousands of JS arrays across Electron's bridge on a camera change.
const MovementPages = (() => {
  const size = 256;
  function pack(rows) {
    const pages = {};
    let index = -1, page;
    for (const row of rows) {
      const next = Math.floor(row[0] / size);
      if (next !== index) {
        if (page) pages[index] = JSON.stringify(page);
        index = next;
        page = [];
      }
      page[row[0] % size] = row;
    }
    if (page) pages[index] = JSON.stringify(page);
    return { length: rows.length, pages };
  }

  function reader(timeline) {
    const cache = new Map();
    return tick => {
      const index = Math.floor(tick / size);
      if (!cache.has(index)) {
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        const page = timeline.pages[index];
        cache.set(index, page ? JSON.parse(page) : []);
      }
      return cache.get(index)[tick % size] ?? null;
    };
  }
  return { pack, reader };
})();
if (typeof module !== 'undefined') module.exports = MovementPages;
