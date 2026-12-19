'use strict';
/* Fase 1 de la minería 50K: descarga y cachea 1h de las 100 perps USDT con más volumen.
   Reanudable: guarda un fichero por moneda en tools/cache-top100/ y salta las ya hechas. */
const fs = require('fs'), path = require('path');
const DAY = 86400000;
const DIR = path.join(__dirname, 'cache-v3');
fs.mkdirSync(DIR, { recursive: true });

async function j(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u.slice(0, 80)); return r.json(); }
async function velas(sym, desde, hasta) {
  let out = [], cur = desde;
  while (cur <= hasta && out.length < 40000) {
    const a = await j(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1h&startTime=${cur}&limit=1500`);
    if (!Array.isArray(a) || !a.length) break;
    for (const k of a) { if (k[0] > hasta) { cur = hasta + 1; break; } out.push([k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]); }
    if (a.length < 1500) break;
    cur = a[a.length - 1][0] + 3600000;
  }
  return out;
}

(async () => {
  const tick = await j('https://fapi.binance.com/fapi/v1/ticker/24hr');
  const mal = /(USDC|TUSD|FDUSD|DAI|EUR|BUSD|USDP|SUSD|AEUR)/i;
  const top = tick.filter(t => t.symbol.endsWith('USDT') && !mal.test(t.symbol)).sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, 100);
  fs.writeFileSync(path.join(DIR, 'lista.json'), JSON.stringify(top.map(t => t.symbol)));
  let hechos = 0, saltados = 0;
  for (const sym of top.map(t => t.symbol)) {
    const fichero = path.join(DIR, sym + '.json');
    if (fs.existsSync(fichero) && JSON.parse(fs.readFileSync(fichero, 'utf8')).length > 2000) { saltados++; continue; }
    try {
      const velas100 = await velas(sym, Date.now() - 1150 * DAY, Date.now());
      fs.writeFileSync(fichero, JSON.stringify(velas100));
      hechos++;
      console.log(`✓ ${sym}: ${velas100.length} velas (${hechos} nuevas, ${saltados} en caché, ${hechos + saltados}/100)`);
    } catch (e) { console.log(`✗ ${sym}: ${e.message}`); }
    await new Promise(r => setTimeout(r, 120));
  }
  console.log(`descarga completa: ${hechos} nuevas, ${saltados} ya en caché`);
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
