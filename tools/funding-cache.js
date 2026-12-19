'use strict';

const fs = require('fs');
const path = require('path');
const { fetchFunding } = require('../analizar.js');

const CACHE = path.join(__dirname, 'cache-funding');
const EIGHT_HOURS = 8 * 3600000;

async function loadFunding(sym, startMs, endMs) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, `${sym}.json`);
  const cached = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8')).map(row => ({ t: +row[0], r: +row[1] }))
    : [];
  const additions = [];

  if (!cached.length) {
    additions.push(...await fetchFunding(sym, startMs, endMs));
  } else {
    if (cached[0].t > startMs) {
      additions.push(...await fetchFunding(sym, startMs, Math.min(endMs, cached[0].t - 1)));
    }

    const latestExpected = Math.min(endMs, Date.now()) - EIGHT_HOURS;
    const cachedEnd = cached[cached.length - 1].t;
    if (cachedEnd < latestExpected) {
      additions.push(...await fetchFunding(sym, Math.max(startMs, cachedEnd + 1), endMs));
    }
  }

  const byTime = new Map();
  for (const row of [...cached, ...additions]) byTime.set(row.t, row.r);
  const merged = [...byTime.entries()].sort((a, b) => a[0] - b[0]);
  if (!merged.length) throw new Error(`sin historial de funding para ${sym}`);
  fs.writeFileSync(file, JSON.stringify(merged));
  return merged.filter(row => row[0] >= startMs && row[0] < endMs).map(([t, r]) => ({ t, r }));
}

module.exports = { loadFunding };
