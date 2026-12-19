'use strict';
/* Autopsia de pérdidas: clasifica las 201.576 operaciones por causa de muerte,
   agrupa por similitud de contexto y calcula contrafactuales: qué habría pasado
   con cada filtro (pérdidas evitadas MENOS ganancias eliminadas), por separado
   en descubrimiento y validación. Solo un filtro que mejora en AMBAS mitades es candidato. */
const fs = require('fs'), path = require('path');
const CUTOFF = Date.parse('2026-06-01T00:00:00Z');
const filas = fs.readFileSync(path.join(__dirname, 'mineria-filas.csv'), 'utf8').split('\n').slice(1).filter(l => l.trim());
const R = filas.map(l => { const c = l.split(','); return { sym: c[0], t: Date.parse(c[1]), hora: +c[2], dia: c[3], mes: +c[4], btc7: +c[5], btc30: +c[6], sma: c[7], rsi: c[8] === '' ? null : +c[8], atrR: +c[9], stays: +c[10], modo: c[11], lev: +c[12], hor: +c[13], paso: +c[15], pairs: +c[16], fills: +c[17], pnl: +c[18], fin: c[19] }; });
const desc = R.filter(r => r.t < CUTOFF), val = R.filter(r => r.t >= CUTOFF);
const suma = a => a.reduce((s, r) => s + r.pnl, 0);
const media = a => a.length ? suma(a) / a.length : 0;
const nf = (v, d = 2) => (v >= 0 ? '+' : '') + new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

/* ---- 1. composición de las pérdidas por causa ---- */
function causa(r) {
  if (r.fin === 'liq') return 'liquidación';
  if (r.fin === 'sl') return 'SL (cola)';
  if (r.fin === 'salida-abajo') return 'rango roto por abajo';
  if (r.fin === 'salida-arriba') return 'rango roto por arriba';
  if (r.fin === 'horizonte') {
    if (r.pnl < 0) return r.modo === 'long' ? 'largo contra deriva (horizonte)' : 'corto contra rally (horizonte)';
    return null; // ganador por horizonte: no es pérdida
  }
  return r.fin;
}
console.log(`\n== 1. Dónde murió el dinero == (pérdidas = ops con pnl < 0)`);
console.log('  causa                              | DESC ops | DESC pérdida | DESC media | VAL ops | VAL pérdida | VAL media');
const causas = {};
for (const r of R) { if (r.pnl < 0) { const c = causa(r); if (!c) continue; (causas[c] = causas[c] || { d: [], v: [] })[r.t < CUTOFF ? 'd' : 'v'].push(r); } }
for (const c of Object.keys(causas).sort((a, b) => suma(causas[a].d) - suma(causas[b].d))) {
  const g = causas[c];
  console.log(`  ${c.padEnd(34)} | ${String(g.d.length).padStart(7)} | ${suma(g.d).toFixed(0).padStart(11)} | ${media(g.d).toFixed(2).padStart(9)} | ${String(g.v.length).padStart(6)} | ${suma(g.v).toFixed(0).padStart(10)} | ${media(g.v).toFixed(2)}`);
}
const perdidasDesc = desc.filter(r => r.pnl < 0), perdidasVal = val.filter(r => r.pnl < 0);
console.log(`  ${'TOTAL PÉRDIDAS'.padEnd(34)} | ${String(perdidasDesc.length).padStart(7)} | ${suma(perdidasDesc).toFixed(0).padStart(11)} | ${media(perdidasDesc).toFixed(2).padStart(9)} | ${String(perdidasVal.length).padStart(6)} | ${suma(perdidasVal).toFixed(0).padStart(10)} | ${media(perdidasVal).toFixed(2)}`);
const ganadoresDesc = desc.filter(r => r.pnl > 0), ganadoresVal = val.filter(r => r.pnl > 0);
console.log(`  ${'(ganadores, para comparar)'.padEnd(34)} | ${String(ganadoresDesc.length).padStart(7)} | ${suma(ganadoresDesc).toFixed(0).padStart(11)} | ${media(ganadoresDesc).toFixed(2).padStart(9)} | ${String(ganadoresVal.length).padStart(6)} | ${suma(ganadoresVal).toFixed(0).padStart(10)} | ${media(ganadoresVal).toFixed(2)}`);

/* ---- 2. contrafactuales: filtros y su efecto real en ambas mitades ---- */
console.log(`\n== 2. ¿Qué habría hecho que fuera rentable? Contrafactuales ==`);
console.log('  ("PnL restante" = lo que queda tras quitar las operaciones que el filtro descarta. Mejora solo cuenta si mejora en AMBAS mitades.)\n');
const filtros = [
  { id: 'paso ≥ 2% (comisión no devora el ciclo)', f: r => r.paso >= 2 },
  { id: 'paso ≥ 3%', f: r => r.paso >= 3 },
  { id: 'largo solo con BTC sobre SMA-50', f: r => r.modo !== 'long' || r.sma === 'sobre' },
  { id: 'corto solo con BTC bajo SMA-50', f: r => r.modo !== 'short' || r.sma === 'bajo' },
  { id: 'sin largos (el largo pierde en ambas mitades)', f: r => r.modo !== 'long' },
  { id: 'solo short (el menos malo en ambas mitades)', f: r => r.modo === 'short' },
  { id: 'volatilidad viva: ATR ≥ 1× media 30d', f: r => r.atrR >= 1 },
  { id: 'espiga excluida: ATR ≤ 2× media', f: r => r.atrR <= 2 },
  { id: 'horizonte 5d (pierde menos que 10d)', f: r => r.hor === 5 },
  { id: 'RSI ≥ 30 (no comprar agotados)', f: r => r.rsi === null || r.rsi >= 30 },
  { id: 'combinado: paso ≥ 2% y sin largos', f: r => r.paso >= 2 && r.modo !== 'long' },
  { id: 'combinado: paso ≥ 2%, sin largos, ATR ≥ 1×', f: r => r.paso >= 2 && r.modo !== 'long' && r.atrR >= 1 },
];
console.log('  filtro                                | DESC: ops→restan, PnL total, media/op | VAL: ops→restan, PnL total, media/op | ¿Mejora en ambas?');
const baseDesc = suma(desc), baseVal = suma(val);
console.log(`  ${'(sin filtro: base)'.padEnd(36)} | ${desc.length} → ${desc.length}, ${nf(baseDesc, 0)}, ${nf(media(desc), 2)}/op | ${val.length} → ${val.length}, ${nf(baseVal, 0)}, ${nf(media(val), 2)}/op | —`);
for (const f of filtros) {
  const fd = desc.filter(f.f), fv = val.filter(f.f);
  const mejoraD = suma(fd) > baseDesc, mejoraV = suma(fv) > baseVal;
  const ambas = mejoraD && mejoraV;
  console.log(`  ${f.id.padEnd(36)} | ${desc.length} → ${String(fd.length).padStart(6)}, ${nf(suma(fd), 0).padStart(8)}, ${nf(media(fd), 2).padStart(7)}/op | ${val.length} → ${String(fv.length).padStart(5)}, ${nf(suma(fv), 0).padStart(8)}, ${nf(media(fv), 2).padStart(7)}/op | ${ambas ? '✔ SÍ' : (mejoraD ? 'solo desc' : (mejoraV ? 'solo val' : '✗ ninguna'))}`);
}
console.log(`\n  (desc base ${nf(baseDesc, 0)} · val base ${nf(baseVal, 0)} — un filtro "mejora" si el PnL restante sube; recuerda que también elimina ganadores)`);
