'use strict';
/* Análisis v2: descubre patrones en discovery y los contrasta en validación con el
   estándar del revisor: media semanal ponderada por monedas por igual, p10 y peor semana.
   Un patrón solo "sobrevive" si conserva signo y tamaño en ambas mitades. */
const fs = require('fs'), path = require('path');
const SALIDA = process.argv[2] || 'mineria-v2.csv';
const FILTRO = process.argv[3] || ''; // p. ej. "grid-l" para aislar la familia positiva
const CAB = fs.readFileSync(path.join(__dirname, SALIDA), 'utf8').split('\n')[0].split(',');
const R = fs.readFileSync(path.join(__dirname, SALIDA), 'utf8').split('\n').slice(1).filter(l => l.trim()).map(l => { const c = l.split(','); const r = {}; CAB.forEach((k, i) => r[k] = c[i]); r.t = Date.parse(r.entrada_utc); r.pnl = +r.pnl_pct_notional; r.hora = +r.hora; r.mes = +r.mes; return r; }).filter(r => !FILTRO || r.estrategia.startsWith(FILTRO));
if (FILTRO) console.log(`(filtro de estrategia: "${FILTRO}")`);
const CUTOFF = Date.parse('2026-06-01T00:00:00Z');
const disc = R.filter(r => r.t < CUTOFF), val = R.filter(r => r.t >= CUTOFF);
const MIN_OPS = 2000;
const SUM = a => a.reduce((s, r) => s + r.pnl, 0);

function semanas(grupo) {
  const m = new Map();
  for (const r of grupo) { const k = r.entrada_utc.slice(0, 10); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  const porSemana = [...m.values()].map(g => ({ monedas: new Set(g.map(r => r.sym)), media: SUM(g) / new Set(g.map(r => r.sym)).size }));
  const medias = porSemana.map(s => s.media);
  return { semanas: porSemana.length, media: medias.length ? medias.reduce((a, x) => a + x, 0) / medias.length : 0, p10: medias.length ? [...medias].sort((a, b) => a - b)[Math.floor(medias.length * 0.1)] : 0, peor: medias.length ? Math.min(...medias) : 0 };
}
function linea(nombre, gD, gV) {
  const sD = semanas(gD), sV = semanas(gV);
  const positivos = sD.media > 0 && sV.media > 0;
  const signo = Math.sign(sD.media) === Math.sign(sV.media);
  const veredicto = positivos ? '✔ SOBREVIVE (positivo)' : (signo && sD.media < 0 ? '· perdedor consistente' : '✗ muere');
  return `  ${nombre.padEnd(30)} | DESC ${String(sD.semanas).padStart(4)} sem · ${sD.media >= 0 ? '+' : ''}${sD.media.toFixed(2)} sem-pond · p10 ${sD.p10.toFixed(2)} · peor ${sD.peor.toFixed(2)} | VAL ${String(sV.semanas).padStart(3)} sem · ${sV.media >= 0 ? '+' : ''}${sV.media.toFixed(2)} · p10 ${sV.p10.toFixed(2)} · peor ${sV.peor.toFixed(2)} | ${veredicto}`;
}
function dim(nombre, fn, valores) {
  const grupos = new Map();
  const clave = r => { const k = fn(r); if (k === null || k === undefined || (typeof k === 'number' && isNaN(k)) || k === '') return null; let g = grupos.get(k); if (!g) { g = { d: [], v: [] }; grupos.set(k, g); } return g; };
  for (const r of disc) { const g = clave(r); if (g) g.d.push(r); }
  for (const r of val) { const g = clave(r); if (g) g.v.push(r); }
  console.log(`\n== ${nombre} ==`);
  const orden = valores ? valores.filter(v => grupos.has(v)) : [...grupos.keys()].sort((a, b) => typeof a === 'number' ? a - b : String(a).localeCompare(String(b)));
  for (const v of orden) {
    const g = grupos.get(v);
    if (!g || g.d.length < MIN_OPS) continue;
    console.log(linea(String(v), g.d, g.v));
  }
}
const banda = (v, cortes) => { let i = 0; while (i < cortes.length && v > cortes[i]) i++; return ['muy bajo', 'bajo', 'medio', 'alto', 'muy alto'][i] || 'extremo'; };

console.log(`operaciones: ${R.length} · descubrimiento ${disc.length} · validación ${val.length}`);
dim('estrategia', r => r.estrategia);
dim('hora (UTC)', r => r.hora + 'h', ['0h', '8h', '16h']);
dim('día de la semana', r => r.dia);
dim('BTC retorno 7d', r => banda(+r.f_btc_ret7, [-5, 5]));
dim('BTC retorno 30d', r => banda(+r.f_btc_ret30, [-10, 10]));
dim('BTC vs SMA-50', r => r.f_btc_sma50);
dim('BTC RSI-14', r => banda(+r.f_btc_rsi14, [30, 50, 70]));
dim('BTC drawdown 30d', r => banda(+r.f_btc_dd30, [-20, -10]));
dim('moneda: ret 24h', r => banda(+r.f_ret24, [-2, 2]));
dim('moneda: ret 7d', r => banda(+r.f_ret7, [-5, 5]));
dim('moneda: ret 30d', r => banda(+r.f_ret30, [-15, 15]));
dim('moneda: vs SMA-20 (%)', r => banda(+r.f_sma20rel, [-10, 0, 10]));
dim('moneda: pendiente SMA-20', r => banda(+r.f_slope20, [-2, 0, 2]));
dim('moneda: z-score vs SMA-20', r => banda(+r.f_z20, [-2, -1, 1, 2]));
dim('moneda: Bollinger %B', r => banda(+r.f_bb_pb, [0.2, 0.5, 0.8]));
dim('moneda: ancho Bollinger (%)', r => banda(+r.f_bb_w, [10, 25, 50]));
dim('moneda: MACD histograma', r => banda(+r.f_macd_hist, [-0.5, 0, 0.5]));
dim('moneda: RSI-14', r => banda(+r.f_rsi14, [30, 50, 70]));
dim('moneda: RVOL', r => banda(+r.f_rvol, [0.7, 1.5, 3]));
dim('moneda: dist. a máximo 30d', r => banda(+r.f_dist_hi30, [-15, -5]));
dim('moneda: velas consecutivas', r => banda(+r.f_consec, [-10, -3, 3, 10]));
dim('moneda: correlación 30d con BTC', r => banda(+r.f_corr30, [0.3, 0.7]));
dim('moneda: outperformance 7d vs BTC', r => banda(+r.f_outperf7, [-5, 5]));
dim('moneda: funding', r => banda(+r.f_funding, [-0.01, 0.01, 0.05]));
dim('moneda: ATR ratio', r => banda(+r.f_atr_ratio, [1, 1.5, 2]));
