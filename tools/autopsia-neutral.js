'use strict';
/* Autopsia dedicada a los grids NEUTRALES: las 66.984 operaciones de modo neutral
   de la minería. Causas de muerte propias + contrafactuales dentro de los neutrales. */
const fs = require('fs'), path = require('path');
const CUTOFF = Date.parse('2026-06-01T00:00:00Z');
const filas = fs.readFileSync(path.join(__dirname, 'mineria-filas.csv'), 'utf8').split('\n').slice(1).filter(l => l.trim());
const R = filas.map(l => { const c = l.split(','); return { sym: c[0], t: Date.parse(c[1]), btc7: +c[5], btc30: +c[6], sma: c[7], rsi: c[8] === '' ? null : +c[8], atrR: +c[9], stays: +c[10], modo: c[11], hor: +c[13], paso: +c[15], pairs: +c[16], fills: +c[17], pnl: +c[18], fin: c[19] }; });
const N = R.filter(r => r.modo === 'neutral');
const desc = N.filter(r => r.t < CUTOFF), val = N.filter(r => r.t >= CUTOFF);
const suma = a => a.reduce((s, r) => s + r.pnl, 0);
const media = a => a.length ? suma(a) / a.length : 0;
const nf = (v, d = 2) => (v >= 0 ? '+' : '') + new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

console.log(`== grids NEUTRALES == ${N.length} ops · DESC ${desc.length} (${nf(suma(desc), 0)}) · VAL ${val.length} (${nf(suma(val), 0)}) · media ${nf(media(desc), 2)}/op → ${nf(media(val), 2)}/op\n`);
console.log('  causa de muerte (neutral)          | DESC ops | DESC pérdida | media | VAL ops | VAL pérdida | media');
function causa(r) {
  if (r.fin === 'sl') return 'SL (cola)';
  if (r.fin === 'liq') return 'liquidación';
  if (r.fin === 'salida-abajo') return 'rango roto por abajo';
  if (r.fin === 'salida-arriba') return 'rango roto por arriba';
  if (r.fin === 'horizonte' && r.pnl < 0) return 'neutral con deriva (horizonte)';
  return null;
}
const causas = {};
for (const r of N) { if (r.pnl < 0) { const c = causa(r); if (c) (causas[c] = causas[c] || { d: [], v: [] })[r.t < CUTOFF ? 'd' : 'v'].push(r); } }
for (const c of Object.keys(causas).sort((a, b) => suma(causas[a].d) - suma(causas[b].d))) {
  const g = causas[c];
  console.log(`  ${c.padEnd(34)} | ${String(g.d.length).padStart(7)} | ${suma(g.d).toFixed(0).padStart(11)} | ${media(g.d).toFixed(2).padStart(5)} | ${String(g.v.length).padStart(6)} | ${suma(g.v).toFixed(0).padStart(10)} | ${media(g.v).toFixed(2)}`);
}
const pd = desc.filter(r => r.pnl < 0), pv = val.filter(r => r.pnl < 0);
console.log(`  ${'TOTAL PÉRDIDAS'.padEnd(34)} | ${String(pd.length).padStart(7)} | ${suma(pd).toFixed(0).padStart(11)} | ${media(pd).toFixed(2).padStart(5)} | ${String(pv.length).padStart(6)} | ${suma(pv).toFixed(0).padStart(10)} | ${media(pv).toFixed(2)}`);
const gd = desc.filter(r => r.pnl > 0), gv = val.filter(r => r.pnl > 0);
console.log(`  ${'(ganadores, para comparar)'.padEnd(34)} | ${String(gd.length).padStart(7)} | ${suma(gd).toFixed(0).padStart(11)} | ${media(gd).toFixed(2).padStart(5)} | ${String(gv.length).padStart(6)} | ${suma(gv).toFixed(0).padStart(10)} | ${media(gv).toFixed(2)}`);

console.log('\n  contrafactuales DENTRO de los neutrales:');
const filtros = [
  { id: 'paso ≥ 2%', f: r => r.paso >= 2 },
  { id: 'paso ≥ 3%', f: r => r.paso >= 3 },
  { id: 'paso ≥ 4%', f: r => r.paso >= 4 },
  { id: 'ATR ≥ 1× media 30d', f: r => r.atrR >= 1 },
  { id: 'ATR entre 1× y 2×', f: r => r.atrR >= 1 && r.atrR <= 2 },
  { id: 'P(se mantiene) ≥ 55', f: r => r.stays >= 55 },
  { id: 'BTC 30d ≥ -10% (evitar oso profundo)', f: r => r.btc30 >= -10 },
  { id: 'combinado: paso ≥ 3% y ATR ≥ 1×', f: r => r.paso >= 3 && r.atrR >= 1 },
  { id: 'combinado: paso ≥ 3%, ATR 1-2×, P ≥ 55', f: r => r.paso >= 3 && r.atrR >= 1 && r.atrR <= 2 && r.stays >= 55 },
];
const baseD = suma(desc), baseV = suma(val);
console.log(`  ${'(sin filtro: base)'.padEnd(38)} | ${desc.length} → ${desc.length}, ${nf(baseD, 0)} total, ${nf(media(desc), 2)}/op | ${val.length} → ${val.length}, ${nf(baseV, 0)}, ${nf(media(val), 2)}/op`);
for (const f of filtros) {
  const fd = desc.filter(f.f), fv = val.filter(f.f);
  if (!fd.length && !fv.length) continue;
  const ambas = suma(fd) > baseD && suma(fv) > baseV;
  console.log(`  ${f.id.padEnd(38)} | ${desc.length} → ${String(fd.length).padStart(5)}, ${nf(suma(fd), 0).padStart(8)}, ${nf(media(fd), 2).padStart(7)}/op | ${val.length} → ${String(fv.length).padStart(5)}, ${nf(suma(fv), 0).padStart(8)}, ${nf(media(fv), 2).padStart(7)}/op | ${ambas ? '✔ SÍ' : (suma(fd) > baseD ? 'solo desc' : (suma(fv) > baseV ? 'solo val' : '✗'))}`);
}
console.log(`\n  (¿cruza a positivo? DESC base ${nf(baseD, 0)} · VAL base ${nf(baseV, 0)})`);
