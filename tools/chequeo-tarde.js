'use strict';
/* chequeo puntual de "ventana de oportunidad": ¿cuánto recorrido lleva el activo
   y qué dice la evidencia de entradas con esta edad? Uso: node tools/chequeo-tarde.js LTCUSDT */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { atr14, trendStat, estimateBeta, project } = require('../analizar.js');
const DAY = 86400000;

async function j(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function velas(sym, desde, hasta) {
  let out = [], cur = desde;
  while (cur <= hasta && out.length < 20000) {
    const a = await j(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1h&startTime=${cur}&limit=1500`);
    if (!Array.isArray(a) || !a.length) break;
    for (const k of a) { if (k[0] > hasta) { cur = hasta + 1; break; } out.push({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }); }
    if (a.length < 1500) break;
    cur = a[a.length - 1][0] + 3600000;
  }
  return out;
}
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);

(async () => {
  const sym = (process.argv[2] || 'LTCUSDT').toUpperCase();
  let ahora = Date.now(); ahora -= ahora % 3600000;
  const past = await velas(sym, ahora - 200 * DAY, ahora);
  const btc = await velas('BTCUSDT', ahora - 200 * DAY, ahora);
  const P0 = past[past.length - 1].c;
  // edad del movimiento (igual que el diario)
  const past45 = past.slice(-45 * 24);
  const min45 = Math.min(...past45.map(c => c.l)), max45 = Math.max(...past45.map(c => c.h));
  const runUp = (P0 / min45 - 1) * 100, runDown = (1 - P0 / max45) * 100;
  const rangoPos = (P0 - min45) / (max45 - min45) * 100;
  const atrN = atr14(past45);
  const trs = []; for (let i = 1; i < past45.length; i++) { const tr = Math.max(past45[i].h - past45[i].l, Math.abs(past45[i].h - past45[i - 1].c), Math.abs(past45[i].l - past45[i - 1].c)); trs.push(tr); }
  const atrMedia = trs.slice(-720).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(720, trs.length));
  const atrRatio = atrN / atrMedia;
  const reg = trendStat(past45, 7);
  let trendDias = 0;
  for (let d = 1; d <= 30; d++) { const seg = past45.slice(0, past45.length - d * 24); if (seg.length < 168) break; if (reg.dir !== 'flat' && trendStat(seg, 7).dir === reg.dir) trendDias = d; else break; }
  // rango y P(se mantiene) como el diario (distribución trailing 180d del horizonte 7d)
  const dT = btc.map(c => c.t); // solo para alinear por tiempo con LTC
  const mapB = new Map(); for (let i = 1; i < btc.length; i++) mapB.set(btc[i].t, Math.log(btc[i].c / btc[i - 1].c));
  const pairs = []; for (let i = 1; i < past.length; i++) { const r = mapB.get(past[i].t); if (r !== undefined) pairs.push([Math.log(past[i].c / past[i - 1].c), r]); }
  const proj = project(P0, pairs, { beta: estimateBeta(pairs).beta, days: 7, paths: 800, seed: 20261217, volDays: 7, volScale: true });
  const dMin = [], dMax = [];
  for (let i = 168; i < past.length; i += 24) { const base = past[i - 168].c; let mn = Infinity, mx = -Infinity; for (let k = i - 167; k <= i; k++) { const r = past[k].c / base - 1; if (r < mn) mn = r; if (r > mx) mx = r; } dMin.push(mn); dMax.push(mx); }
  const tFin = ahora - 7 * DAY;
  const i0 = dT.length ? 0 : 0; // no usado
  const dias = Math.floor((past[past.length - 1].t - ahora - 200 * DAY) / DAY);
  // cortes de la distribución por día (past ordenado por t)
  const dMinW = [], dMaxW = [];
  for (let i = 168; i < past.length; i += 24) { if (past[i].t > tFin) break; const base = past[i - 168].c; let mn = Infinity, mx = -Infinity; for (let k = i - 167; k <= i; k++) { const r = past[k].c / base - 1; if (r < mn) mn = r; if (r > mx) mx = r; } dMinW.push(mn); dMaxW.push(mx); }
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
  const loF = q(dMinW, .10), hiF = q(dMaxW, .90);
  let stays = 0; for (let k = 0; k < dMinW.length; k++) if (dMinW[k] >= loF && dMaxW[k] <= hiF) stays++;
  const staysP = stays / dMinW.length;
  const probs = proj.probRange(P0 * (1 + loF), P0 * (1 + hiF));
  // evidencia de entradas tardías (experimento --tarde, ventana 2026-09: recorrido ya hecho)
  console.log(`\n== ${sym} · ahora (${new Date(ahora).toISOString().slice(0, 16)} UTC) ==`);
  console.log(`precio ${nf(P0, 2)} · ATR ${nf(atrRatio, 2)}x su media 30d (puerta: pasa < 2x)`);
  console.log(`recorrido en 45 días: subiendo ${nf(runUp, 1)}% desde el mínimo · bajando ${nf(runDown, 1)}% desde el máximo · posición en rango ${nf(rangoPos, 0)}%`);
  console.log(`tendencia 7d: ${reg.dir} (t=${nf(reg.t, 1)}) · días en marcha: ${trendDias} (puerta: pasa ≤ 7)`);
  console.log(`P(se mantiene rango 7d) ${nf(staysP * 100, 0)}% · P(alza al cierre) ${nf(proj.probAbove * 100, 0)}%`);
  console.log(`recorrido restante proyectado: P50 ${nf((proj.end.p50 / P0 - 1) * 100, 1)}% · P75 ${nf((proj.end.p75 / P0 - 1) * 100, 1)}% · tope P90 de máximos ${nf((proj.pMax.p90 / P0 - 1) * 100, 1)}%`);
  console.log(`\nreferencia del experimento --tarde (entradas por % de recorrido ya hecho, ventana 2026-09):`);
  console.log(`  10–20%: 77% éxitos, +2,06/op · 20–35%: 86% éxitos, +6,54/op (zona buena) · >35%: 54% éxitos, −0,51/op (tarde)`);
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
