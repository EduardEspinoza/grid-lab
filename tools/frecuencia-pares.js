'use strict';
/* ¿cada cuánto empareja un grid así? Repite la vida del bot: cada día abre un grid
   con la config que recomendaría el diario (rango por distribución trailing 180d,
   N = 0.6×ATR) y mide durante los 7 días siguientes: parejas completadas, órdenes
   ejecutadas, días hasta la primera pareja. Uso: node tools/frecuencia-pares.js [SYMBOL] */
const path = require('path');
const { simulate, atr14 } = require('../analizar.js');
const DAY = 86400000;
const cfg = require('../config.json');
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };

(async () => {
  const sym = (process.argv[2] || 'LTCUSDT').toUpperCase();
  const cache = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'cache-decada.json'), 'utf8'));
  const H = cache.activos[sym].H;
  // movimientos de 7 días por día (para el rango por distribución, como el diario)
  const dayMin = [], dayMax = [], dayT = [];
  for (let i = 168; i < H.length; i += 24) { const base = H[i - 168].c; let mn = Infinity, mx = -Infinity; for (let k = i - 167; k <= i; k++) { const r = H[k].c / base - 1; if (r < mn) mn = r; if (r > mx) mx = r; } dayMin.push(mn); dayMax.push(mx); dayT.push(H[i].t); }
  const filas = [];
  const desdeD = Math.max(181, Math.floor(H.length / 24) - 240); // últimos ~240 días
  for (let d = desdeD; d + 7 <= H.length / 24; d++) {
    const i0 = d * 24;
    const C = H.slice(i0, i0 + 7 * 24);
    if (C.length < 7 * 24 * 0.9) continue;
    const past = H.slice(Math.max(0, i0 - 45 * 24), i0);
    const P0 = C[0].o;
    // rango y grids como el diario
    const nD = Math.floor(i0 / 24);
    const wMin = dayMin.slice(Math.max(0, nD - 173), nD - 7), wMax = dayMax.slice(Math.max(0, nD - 173), nD - 7);
    if (wMin.length < 60) continue;
    const lo = P0 * (1 + q(wMin, .10)), hi = P0 * (1 + q(wMax, .90));
    const atr = atr14(past);
    const N = Math.max(5, Math.min(490, Math.round(0.6 * (hi - lo) / Math.max(atr, 1e-9))));
    const pasoPct = ((hi - lo) / N / P0) * 100;
    const params = { lo, hi, N, mode: 'long', leverage: 3, margin: 200, sizing: 'binance', closeOnExit: true, maker: 0.00018, taker: 0.00045, mmr: 0.005, itv: '1h', snapDays: [7], keepDetail: false, audit: false, fund: [], sl: 0.5, tp: 0, inicialPos: 'si' };
    const sim = simulate(C, params);
    // primer día con una pareja completada: simulaciones crecientes día a día
    let primerDia = null;
    for (let dd = 1; dd <= 7 && primerDia === null; dd++) {
      const r = simulate(C.slice(0, dd * 24), params);
      if (r.pairs > 0) primerDia = dd - 1;
    }
    filas.push({ d: new Date(H[i0].t).toISOString().slice(0, 10), pairs: sim.pairs, fills: sim.fills, primerDia, pasoPct: +pasoPct.toFixed(2), diasSinNada: sim.pairs === 0 });
  }
  const n = filas.length;
  const conCero = filas.filter(f => f.pairs === 0).length;
  const conPares = filas.filter(f => f.pairs > 0);
  const primerT = filas.filter(f => f.primerDia !== null).map(f => f.primerDia);
  console.log(`\n== ${sym} · ${n} días de arranque simulados (7 días de vida cada uno) ==`);
  console.log(`paso medio del grid: ${nf(filas.reduce((s, f) => s + f.pasoPct, 0) / n, 2)}%`);
  console.log(`operaciones SIN ninguna pareja completada en 7 días: ${conCero} de ${n} (${nf(conCero / n * 100, 0)}%)`);
  if (conPares.length) {
    const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    console.log(`parejas por operación (cuando empareja): mediana ${med(conPares.map(f => f.pairs))} · media ${nf(conPares.reduce((s, f) => s + f.pairs, 0) / conPares.length, 1)} · máximo ${Math.max(...conPares.map(f => f.pairs))}`);
    console.log(`días hasta la primera pareja: mediana ${med(primerT)} · máximo ${Math.max(...primerT)}`);
  }
  const sinMovimiento = filas.filter(f => f.fills === 0).length;
  console.log(`operaciones donde NI UNA orden se ejecutó en 7 días: ${sinMovimiento} de ${n} (${nf(sinMovimiento / n * 100, 0)}%)`);
  console.log(`\núltimos 12 arranques: `);
  filas.slice(-12).forEach(f => console.log(`  ${f.d}: ${f.pairs} parejas · ${f.fills} ejecuciones · paso ${f.pasoPct}%${f.pairs === 0 ? ' · SIN parejas' : ''}`));
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
