'use strict';
/* Fase 3: análisis de patrones. Cada dimensión se mide en DESCUBRIMIENTO (< 2026-06-01)
   y se contrasta en VALIDACIÓN (≥). Las etiquetas distinguen rentabilidad de pérdidas
   persistentes; son descriptivas y no corrigen la dependencia ni las pruebas múltiples. */
const fs = require('fs'), path = require('path');
const MIN_OPS = 400;
const CUTOFF = Date.parse('2026-06-01T00:00:00Z');

const filas = fs.readFileSync(path.join(__dirname, 'mineria-filas.csv'), 'utf8').split('\n').slice(1).filter(l => l.trim());
const R = filas.map(l => {
  const c = l.split(',');
  return { sym: c[0], t: Date.parse(c[1]), hora: +c[2], dia: c[3], mes: +c[4], btc7: +c[5], btc30: +c[6], sma: c[7], rsi: c[8] === '' ? null : +c[8], atrR: +c[9], stays: +c[10], modo: c[11], lev: +c[12], hor: +c[13], paso: +c[15], pairs: +c[16], fills: +c[17], pnl: +c[18] };
});
const descubrimiento = R.filter(r => r.t < CUTOFF), validacion = R.filter(r => r.t >= CUTOFF);
console.log(`operaciones: ${R.length} · descubrimiento ${descubrimiento.length} · validación ${validacion.length}`);
const media = a => a.length ? a.reduce((s, r) => s + r.pnl, 0) / a.length : 0;
const wins = a => a.length ? a.filter(r => r.pnl > 0).length / a.length * 100 : 0;

function dim(nombre, fn, valores) {
  const grupos = new Map();
  const clave = r => { const k = fn(r); let g = grupos.get(k); if (!g) { g = { d: [], v: [] }; grupos.set(k, g); } return g; };
  for (const r of descubrimiento) clave(r).d.push(r);
  for (const r of validacion) clave(r).v.push(r);
  console.log(`\n== ${nombre} == (cubetas con < ${MIN_OPS} ops en descubrimiento se omiten)`);
  const orden = valores ? valores.filter(v => grupos.has(v)) : [...grupos.keys()].sort((a, b) => typeof a === 'number' ? a - b : String(a).localeCompare(String(b)));
  for (const v of orden) {
    const g = grupos.get(v);
    if (!g || g.d.length < MIN_OPS) continue;
    const md = media(g.d), mv = media(g.v), wd = wins(g.d), wv = wins(g.v);
    const etiqueta = md > 0.1 && mv > 0.1
      ? 'POSITIVO EN AMBAS'
      : md < -0.1 && mv < -0.1
        ? 'NEGATIVO EN AMBAS'
        : 'SIN EDGE ESTABLE';
    console.log(`  ${String(v).padEnd(9)} | DESC: ${String(g.d.length).padStart(6)} ops · ${md >= 0 ? '+' : ''}${md.toFixed(2)}/op · ${wd.toFixed(0)}% | VALID: ${String(g.v.length).padStart(5)} ops · ${mv >= 0 ? '+' : ''}${mv.toFixed(2)}/op · ${wv.toFixed(0)}% | ${etiqueta}`);
  }
}
const b = (v, cortes) => { let i = 0; while (i < cortes.length && v > cortes[i]) i++; return ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto'][i] || 'extremo'; };

dim('hora de entrada (UTC)', r => r.hora + 'h', ['0h', '8h', '16h']);
dim('día de la semana', r => r.dia, ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']);
dim('mes del año', r => r.mes, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
dim('BTC retorno 7d (%)', r => b(r.btc7, [-5, 5]), ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto']);
dim('BTC retorno 30d (%)', r => b(r.btc30, [-10, 10]), ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto']);
dim('BTC vs SMA-50', r => r.sma, ['sobre', 'bajo']);
dim('RSI-14 de la moneda', r => r.rsi === null ? 'sin dato' : b(r.rsi, [30, 50, 70]), ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto']);
dim('expansión ATR (x media 30d)', r => b(r.atrR, [1, 1.5]), ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto']);
dim('P(se mantiene)', r => r.stays >= 55 ? '≥55' : '<55', ['<55', '≥55']);
dim('modo', r => r.modo, ['long', 'short', 'neutral']);
dim('apalancamiento', r => r.lev + 'x', ['2x', '3x']);
dim('horizonte (días)', r => r.hor + 'd', ['5d', '10d']);
dim('ancho de paso (%)', r => b(r.paso, [1, 2, 4]), ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto']);

console.log('\n=== totales ===');
for (const [n, g] of [['DESCUBRIMIENTO', descubrimiento], ['VALIDACIÓN', validacion]]) console.log(`${n}: ${g.length} ops · media ${media(g) >= 0 ? '+' : ''}${media(g).toFixed(3)}/op · ${wins(g).toFixed(1)}% éxitos`);
