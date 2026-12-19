'use strict';
/* Informe de escenarios: por cada estado de mercado (tendencia × BTC vs SMA-50),
   ¿cuál fue la mejor estrategia en DESCUBRIMIENTO y sobrevivió en VALIDACIÓN?
   Genera tools/informe-escenarios.md y lo imprime. */
const fs = require('fs'), path = require('path');
const CUTOFF = Date.parse('2025-12-01T00:00:00Z');
const MIN_OPS = 25;

const filas = fs.readFileSync(path.join(__dirname, 'escenarios-filas.csv'), 'utf8').split('\n').slice(1).filter(l => l.trim());
const R = filas.map(l => { const c = l.split(','); return { sym: c[0], t: Date.parse(c[1]), hora: c[2], dia: c[3], mes: +c[4], tendencia: c[5], sma: c[6], btc7: +c[7], btc30: +c[8], rsi: c[9] === '' ? null : +c[9], ret24: +c[10], ret7: +c[11], atrR: +c[12], est: c[14], pnl: +c[15] }; });
const disc = R.filter(r => r.t < CUTOFF), val = R.filter(r => r.t >= CUTOFF);
const media = a => a.length ? a.reduce((s, r) => s + r.pnl, 0) / a.length : NaN;
const wins = a => a.length ? a.filter(r => r.pnl > 0).length / a.length * 100 : 0;

function celda(grupo, est) { const a = grupo.filter(r => r.est === est); return { n: a.length, media: media(a), wins: wins(a) }; }

const estados = [...new Set(disc.map(r => r.tendencia + '|' + r.sma))];
const lineas = [];
lineas.push('# Informe de escenarios — 500 entradas aleatorias de la década\n');
lineas.push(`Entradas: ${disc.length} en descubrimiento (< 2025-12-01) y ${val.length} en validación (≥), sobre ${new Set(R.map(r => r.sym)).size} monedas con ≥ 2 años de historial.`);
lineas.push(`Batería: 6 variantes de grid (5d/10d × long/short/neutro) y 10 estrategias direccionales con cierre en 24h/48h/72h/7d — incluidas las contrarias al movimiento. PnL expresado en **% del notional desplegado**, neto de las comisiones taker de entrada y salida; sin funding ni slippage (sesgo optimista).\n`);

// 1) vista global por estrategia
lineas.push('## 1. Cada estrategia, sin condiciones\n');
lineas.push('| Estrategia | DESC ops | DESC media/op | DESC acierto | VAL ops | VAL media/op | VAL acierto | Sobrevive |');
lineas.push('|---|---|---|---|---|---|---|---|');
const estrategias = [...new Set(R.map(r => r.est))];
const global = [];
for (const e of estrategias) {
  const cd = celda(disc, e), cv = celda(val, e);
  if (cd.n < MIN_OPS) continue;
  const sobrevive = Math.sign(cd.media) === Math.sign(cv.media) && cd.media > 0.05 && cv.media > 0.05;
  global.push({ e, cd, cv, sobrevive });
  lineas.push(`| ${e} | ${cd.n} | ${cd.media >= 0 ? '+' : ''}${cd.media.toFixed(2)}% | ${cd.wins.toFixed(0)}% | ${cv.n} | ${cv.media >= 0 ? '+' : ''}${cv.media.toFixed(2)}% | ${cv.wins.toFixed(0)}% | ${sobrevive ? '✔' : '✗'} |`);
}
lineas.push('');

// 2) mejor estrategia por estado
lineas.push('## 2. La mejor estrategia por estado de mercado\n');
lineas.push('La mejor de descubrimiento y lo que hizo en validación. Las etiquetas positivas solo identifican candidatas para una prueba walk-forward pre-registrada; no autorizan operar.\n');
lineas.push('| Estado (tendencia 7d · BTC/SMA50) | Mejor en DESC | DESC ops | DESC media | DESC acierto | Misma estrategia en VAL | VAL media | VAL acierto | Veredicto |');
lineas.push('|---|---|---|---|---|---|---|---|---|');
for (const est of estados) {
  const [tend, sma] = est.split('|');
  const gD = disc.filter(r => r.tendencia === tend && r.sma === sma), gV = val.filter(r => r.tendencia === tend && r.sma === sma);
  if (gD.length < MIN_OPS) { lineas.push(`| ${tend} · ${sma} | (sin ops suficientes: ${gD.length}) | — | — | — | — | — | — | — |`); continue; }
  const porEst = estrategias.map(e => ({ e, ...celda(gD, e) })).filter(x => x.n >= 15).sort((a, b) => b.media - a.media);
  if (!porEst.length) { lineas.push(`| ${tend} · ${sma} | (ninguna estrategia con ≥15 ops: ${gD.length} ops totales) | — | — | — | — | — | — | — |`); continue; }
  const mejor = porEst[0];
  const cv = celda(gV, mejor.e);
  const sobrevive = cv.n >= 10 && mejor.media > 0.05 && cv.media > 0.05;
  lineas.push(`| ${tend} · ${sma} | ${mejor.e} | ${mejor.n} | ${mejor.media >= 0 ? '+' : ''}${mejor.media.toFixed(2)}% | ${mejor.wins.toFixed(0)}% | ${cv.n} ops | ${cv.media >= 0 ? '+' : ''}${cv.media.toFixed(2)}% | ${cv.wins.toFixed(0)}% | ${sobrevive ? '✔ positiva (exploratoria)' : '✗ no positiva / insuficiente'} |`);
}
lineas.push('');

// 3) la lectura honesta
lineas.push('## 3. Lectura honesta\n');
const positivos = global.filter(g => g.sobrevive);
if (positivos.length) {
  lineas.push(`Estrategias que sobreviven sin condiciones (${positivos.length} de ${global.length}): ${positivos.map(g => `${g.e} (DESC ${g.cd.media >= 0 ? '+' : ''}${g.cd.media.toFixed(2)}% → VAL ${g.cv.media >= 0 ? '+' : ''}${g.cv.media.toFixed(2)}%)`).join(' · ')}.`);
  lineas.push('Estas son las únicas candidatas a hipótesis walk-forward — y aun así deben pasar su protocolo pre-registrado en periodo nuevo antes de tocar dinero real.');
} else {
  lineas.push('Ninguna estrategia supera la validación sin condiciones. La búsqueda de "la combinación que funciona" sobre este histórico no la hay, en muestra total: la ventaja, si existe, será condicional y más débil que el coste total.');
}
lineas.push('');
lineas.push('Recordatorios de método: las etiquetas de estado se calculan con datos del momento de apertura (sin look-ahead); los resultados en validación usan el mismo motor corregido y auditado; y cualquier candidata que sobreviva sigue necesitando su protocolo pre-registrado antes de dinero real.');

fs.writeFileSync(path.join(__dirname, 'informe-escenarios.md'), lineas.join('\n'));
console.log(lineas.join('\n'));
console.log('\ninforme guardado en tools/informe-escenarios.md');
