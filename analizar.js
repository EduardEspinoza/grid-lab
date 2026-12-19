'use strict';
/* analizar.js — motor del diario automático de Grid Lab
   Corre sin navegador (GitHub Actions o local). Lee config.json y estado/operaciones.json,
   descarga velas de Binance Futures, aplica el perfil validado, abre/cierra operaciones
   con datos reales, y escribe el estado + cerradas.csv. Sin dependencias.

   Modos:
     node analizar.js                      → pasada diaria (hoy)
     node analizar.js --backfill=2026-09-01 → recorre día a día desde esa fecha hasta hoy,
                                              decidiendo cada día solo con datos anteriores
                                              (sin mirar el futuro). Se corre una sola vez. */

const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const DAY = 86400000;

/* ---------- utilidades ---------- */
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pctile(a, p) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }
function atr14(rows) { let s = 0, n = 0; for (let i = Math.max(1, rows.length - 14); i < rows.length; i++) { const tr = Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - rows[i - 1].c), Math.abs(rows[i].l - rows[i - 1].c)); s += tr; n++; } return n ? s / n : 0; }
function trendStat(past, days) {
  const n = Math.min(past.length, Math.round(24 * days)); if (n < 24) return { dir: 'flat', t: 0 };
  const seg = past.slice(past.length - n); const ys = seg.map(c => Math.log(c.c));
  const mx = ys.reduce((s, _, i) => s + i, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, sse = 0; for (let i = 0; i < n; i++) { sxy += (i - mx) * (ys[i] - my); sxx += (i - mx) ** 2; }
  const b = sxx > 0 ? sxy / sxx : 0; for (let i = 0; i < n; i++) { const r = ys[i] - (my + b * (i - mx)); sse += r * r; }
  const seB = sxx > 0 ? Math.sqrt((sse / Math.max(1, n - 2)) / sxx) : 0; const t = seB > 0 ? b / seB : 0;
  return { dir: t >= 2 ? 'up' : (t <= -2 ? 'down' : 'flat'), t: +t.toFixed(2) };
}
function estimateBeta(pairs) {
  const n = pairs.length; if (n < 24) return { beta: 0.5 };
  const xs = pairs.map(x => x[1]), ys = pairs.map(x => x[0]);
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  return { beta: sxx > 0 ? sxy / sxx : 0.5 };
}
function lbIdx(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; }
function symSeed(sym) { let h = 0; for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) | 0; return h >>> 0; }
/* redondeo adaptativo: 1 decimal para precios ≥100, 2 para ≥1, 4 para ≥0,1, 6 por debajo */
function sig(v) { const a = Math.abs(v); const d = a >= 100 ? 1 : (a >= 1 ? 2 : (a >= 0.1 ? 4 : 6)); return +v.toFixed(d); }

/* ---------- API Binance ---------- */
async function j(u) {
  let ultimo = null;
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u.slice(0, 90));
      const data = await r.json();
      if (!Array.isArray(data)) throw new Error('respuesta no es un array: ' + u.slice(0, 90));
      return data;
    } catch (error) {
      ultimo = error;
      if (intento < 3) await new Promise(resolve => setTimeout(resolve, 1500 * intento));
    }
  }
  throw ultimo;
}
async function fetchRange(sym, startMs, endMs) {
  let out = [], cur = startMs;
  while (cur <= endMs && out.length < 100000) {
    const a = await j(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1h&startTime=${cur}&limit=1500`);
    if (!Array.isArray(a) || a.length === 0) break;
    for (const k of a) { if (k[0] > endMs) { cur = endMs + 1; break; } out.push({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }); }
    if (a.length < 1500) break;
    cur = a[a.length - 1][0] + 3600000;
  }
  return out;
}
async function fetchFunding(sym, startMs, endMs) {
  let out = [], cur = startMs;
  while (cur <= endMs) {
    const a = await j(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}&startTime=${cur}&limit=1000`);
    if (!Array.isArray(a) || a.length === 0) break;
    for (const f of a) { const tt = +f.fundingTime; if (tt > endMs) break; out.push({ t: tt, r: +f.fundingRate }); }
    if (a.length < 1000) break;
    cur = +a[a.length - 1].fundingTime + 1;
  }
  return out;
}

/* ---------- motor: proyección ---------- */
function project(P0, pairs, p) {
  const btcs = pairs.map(x => x[1]), resids = pairs.map(x => x[0] - p.beta * x[1]);
  const std = a => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };
  const rN = Math.min(pairs.length, Math.round(24 * p.volDays));
  const sB = p.volScale ? Math.min(3, Math.max(0.3, std(btcs.slice(-rN)) / (std(btcs) || 1))) : 1;
  const sR = p.volScale ? Math.min(3, Math.max(0.3, std(resids.slice(-rN)) / (std(resids) || 1))) : 1;
  const rnd = mulberry32((p.seed >>> 0) || 1);
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const steps = Math.max(1, Math.round(24 * p.days)), S = Math.max(100, p.paths);
  const band = Array.from({ length: steps }, () => []), pMinA = [], pMaxA = [], pEndA = [];
  for (let s = 0; s < S; s++) {
    let x = P0, mn = x, mx = x;
    for (let k = 0; k < steps; k++) {
      const j2 = (rnd() * pairs.length) | 0;
      const rb = btcs[j2] * sB, rr = resids[j2] * sR;
      x *= Math.exp(p.beta * rb + rr);
      band[k].push(x); if (x < mn) mn = x; if (x > mx) mx = x;
    }
    pMinA.push(mn); pMaxA.push(mx); pEndA.push(x);
  }
  const bands = band.map(col => {
    const s2 = [...col].sort((x, y) => x - y); const q = p2 => s2[Math.min(s2.length - 1, Math.round(p2 * (s2.length - 1)))];
    return { p5: q(.05), p25: q(.25), p50: q(.5), p75: q(.75), p95: q(.95) };
  });
  const end = { p5: pctile(pEndA, .05), p25: pctile(pEndA, .25), p50: pctile(pEndA, .5), p75: pctile(pEndA, .75), p95: pctile(pEndA, .95) };
  const pMin = { p5: pctile(pMinA, .05), p10: pctile(pMinA, .1), p50: pctile(pMinA, .5) };
  const pMax = { p5: pctile(pMaxA, .05), p10: pctile(pMaxA, .1), p50: pctile(pMaxA, .5), p90: pctile(pMaxA, .9), p95: pctile(pMaxA, .95) };
  const probAbove = pEndA.filter(x => x > P0).length / pEndA.length;
  function probRange(l2, h2) {
    let sR = 0, dn = 0, up = 0;
    for (let i = 0; i < pMinA.length; i++) { if (pMaxA[i] > h2) up++; else if (pMinA[i] < l2) dn++; else sR++; }
    return { stays: sR / pMinA.length, down: dn / pMinA.length, up: up / pMinA.length };
  }
  return { P0, steps, S, bands, end, pMin, pMax, probAbove, probRange };
}

/* ---------- motor: recomendación ---------- */
function liqBounds(P0, lo, hi, N, L, sizing, M, fee, taker, mmr, mode) {
  const step = (hi - lo) / N, levels = Array.from({ length: N + 1 }, (_, i) => lo + i * step);
  const buys = levels.filter(x => x < P0), sells = levels.filter(x => x > P0);
  const q = sizing === 'side' ? (M * L) / (Math.max(buys.length, 1) * P0) : (sizing === 'binance' ? (M * L) / (2 * N * P0) : (M * L) / (N * P0));
  const sumB = buys.reduce((s, x) => s + x, 0), sumS = sells.reduce((s, x) => s + x, 0);
  let lb, avgB, fb;
  if (mode === 'long') { lb = q * N; avgB = (N - buys.length) * P0 / N + sumB / N; fb = (N - buys.length) * q * P0 * taker + q * sumB * fee; }
  else { lb = q * buys.length; avgB = sumB / Math.max(buys.length, 1); fb = q * sumB * fee; }
  let ls, avgS, fs;
  if (mode === 'short') { ls = q * N; avgS = (N - sells.length) * P0 / N + sumS / N; fs = (N - sells.length) * q * P0 * taker + q * sumS * fee; }
  else { ls = q * sells.length; avgS = sumS / Math.max(sells.length, 1); fs = q * sumS * fee; }
  return {
    liqLong: lb > 0 ? (lb * avgB - M + fb) / (lb * (1 - mmr)) : -Infinity,
    liqShort: ls > 0 ? (ls * avgS + M - fs) / (ls * (1 + mmr)) : Infinity
  };
}
function recommend(proj, p) {
  const lo = proj.pMin.p10, hi = proj.pMax.p90;
  const probs = proj.probRange(lo, hi);
  let mode = proj.probAbove >= 0.55 ? 'long' : (proj.probAbove <= 0.45 ? 'short' : 'neutral');
  const nAtr = p.atrMul || 1.3;
  let nMax = p.capN ? Math.max(2, Math.min(490, p.capN)) : 490;
  let N = p.N;
  if (p.autoN && p.atr > 0) N = Math.max(5, Math.min(nMax, Math.round(nAtr * (hi - lo) / p.atr)));
  // margen mínimo viable: (N+1) niveles × notional mínimo del exchange × factor 1.6 (calibrado con Binance) / apalancamiento, +2% holgura
  const Mfor = L => p.minNot ? Math.ceil(p.minNot * (p.minFactor || 1.6) * (N + 1) / L * 1.02) : p.margin;
  let levL = 1, levS = 1;
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { const b2 = liqBounds(proj.P0, lo, hi, N, L, p.sizing, Mfor(L), 0.00018, 0.00045, p.mmr, mode); if (b2.liqLong <= proj.pMin.p5) { levL = L; break; } }
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { const b2 = liqBounds(proj.P0, lo, hi, N, L, p.sizing, Mfor(L), 0.00018, 0.00045, p.mmr, mode); if (b2.liqShort >= proj.pMax.p95) { levS = L; break; } }
  let leverage = mode === 'long' ? levL : (mode === 'short' ? levS : Math.min(levL, levS));
  const staysScore = Math.max(0, Math.min(1, (probs.stays - 0.55) / 0.4));
  const dirScore = Math.max(0, Math.min(1, (Math.abs(proj.probAbove - 0.5) - 0.05) / 0.25));
  const conf = 0.6 * staysScore + 0.4 * dirScore;
  leverage = Math.max(2, Math.min(leverage, Math.round(2 + conf * ((p.levCap || 12) - 2))));
  return { lo: sig(lo), hi: sig(hi), mode, leverage, N, margen: Mfor(leverage), mn: p.minNot || null, probs, probUp: proj.probAbove, conf: +conf.toFixed(2) };
}

/* ---------- motor: simulación (llenado paper a niveles, velas 1h) ---------- */
function simulate(C, p) {
  if (!C || !C.length || C[0] === undefined) return { error: 'velas vacías' };
  const M = p.margin, L = p.leverage, N = p.N, fee = p.maker, taker = p.taker, MMR = p.mmr;
  const P0 = C[0].o, lo = p.lo, hi = p.hi;
  const step = (hi - lo) / N;
  const lev = Array.from({ length: N + 1 }, (_, i) => lo + i * step);
  const nBelow = lev.filter(x => x < P0).length;
  const nAbove = lev.length - nBelow;
  const q = p.sizing === 'side' ? (M * L) / (Math.max(nBelow, 1) * P0) : (p.sizing === 'binance' ? (M * L) / (2 * N * P0) : (M * L) / (N * P0));
  const ord = lev.map(x => x < P0 ? 1 : -1);
  let ni = 0; for (let i = 1; i < lev.length; i++) if (Math.abs(lev[i] - P0) < Math.abs(lev[ni] - P0)) ni = i;
  ord[ni] = 0;
  const base = p.inicialPos === 'no' ? 0 : (p.mode === 'long' ? nAbove : (p.mode === 'short' ? -nBelow : 0));
  let gpos = 0, pos = base, cash = -base * q * P0, fees = Math.abs(base) * q * P0 * taker, fundingPaid = 0, minEq = M;
  let liq = -1, exIdx = -1, exUp = null, exPnl = null, slIdx = -1, slPnl = null, tpIdx = -1, tpPnl = null, exOut = 0;
  let fi = 0, pairs = 0, fills = 0;
  const longs = [], shorts = [];
  const equity = P => M + cash + pos * q * P - fees;
  const doBuy = i => { const pr = lev[i]; gpos++; pos++; cash -= q * pr; fees += q * pr * fee; fills++; ord[i] = 0; if (i + 1 < lev.length) ord[i + 1] = -1; if (gpos > 0) longs.push(pr); else if (shorts.length) { shorts.pop(); pairs++; } };
  const doSell = i => { const pr = lev[i]; gpos--; pos--; cash += q * pr; fees += q * pr * fee; fills++; ord[i] = 0; if (i - 1 >= 0) ord[i - 1] = 1; if (gpos < 0) shorts.push(pr); else if (longs.length) { longs.pop(); pairs++; } };
  for (let idx = 0; idx < C.length; idx++) {
    const c = C[idx];
    if (p.fund && p.fund.length) {
      // OHLC no revela la posición en settlements intravela; se aproxima al open.
      while (fi < p.fund.length && p.fund[fi].t < c.t + 3600000) {
        const F = p.fund[fi++];
        if (F.t >= c.t && pos !== 0) { const pay = pos * q * c.o * F.r; cash -= pay; fundingPaid += pay; }
      }
    }
    const bear = c.c < c.o;
    const seq = p.pathMode === 'high-first'
      ? [[c.o, c.h], [c.h, c.l], [c.l, c.c]]
      : (p.pathMode === 'low-first'
        ? [[c.o, c.l], [c.l, c.h], [c.h, c.c]]
        : (bear ? [[c.o, c.h], [c.h, c.l], [c.l, c.c]] : [[c.o, c.l], [c.l, c.h], [c.h, c.c]]));
    for (const [a, b] of seq) {
      if (b < a) { for (let g2 = lev.length - 1; g2 >= 0; g2--) { const x = lev[g2]; if (x < a && x >= b && ord[g2] === 1) doBuy(g2); } }
      else if (b > a) { for (let g2 = 0; g2 < lev.length; g2++) { const x = lev[g2]; if (x > a && x <= b && ord[g2] === -1) doSell(g2); } }
      const e = equity(b);
      if (e < minEq) minEq = e;
      if (pos !== 0 && p.tp > 0 && e >= M * (1 + p.tp)) { tpIdx = idx; tpPnl = e - M - Math.abs(pos) * q * b * taker; break; }
      if (pos !== 0 && p.sl > 0 && e <= M * (1 - p.sl)) { slIdx = idx; slPnl = e - M - Math.abs(pos) * q * b * taker; break; }
      if (pos !== 0 && e <= Math.abs(pos) * q * b * MMR) { liq = idx; break; }
    }
    if (liq >= 0 || slIdx >= 0 || tpIdx >= 0) break;
    if (p.closeOnExit) {
      if (c.c < lo || c.c > hi) exOut++; else exOut = 0;
      if (exIdx < 0 && exOut >= (p.exitConfirm || 1)) { exIdx = idx; exUp = c.c > hi; exPnl = equity(c.c) - M - Math.abs(pos) * q * c.c * taker; break; }
    } else if (exIdx < 0 && (c.c < lo || c.c > hi)) { exIdx = idx; exUp = c.c > hi; }
  }
  const lastC = C[C.length - 1];
  const endIdx = liq >= 0 ? liq : (slIdx >= 0 ? slIdx : (tpIdx >= 0 ? tpIdx : ((p.closeOnExit && exIdx >= 0) ? exIdx : C.length - 1)));
  // el cierre por horizonte paga taker sobre la posición, igual que las salidas por SL/rango
  const pnlEnd = liq >= 0 ? -M : (slIdx >= 0 ? slPnl : (tpIdx >= 0 ? tpPnl : (p.closeOnExit && exIdx >= 0 ? exPnl : equity(lastC.c) - M - Math.abs(pos) * q * lastC.c * taker)));
  const endReason = liq >= 0 ? 'liq' : (slIdx >= 0 ? 'sl' : (tpIdx >= 0 ? 'tp' : ((p.closeOnExit && exIdx >= 0) ? (exUp ? 'salida-arriba' : 'salida-abajo') : 'horizonte')));
  // horizonte por tiempo transcurrido completo (no por nº de velas, que puede cerrar antes de tiempo)
  const horCompleto = lastC.t + 3600000 - C[0].t >= p.horDias * DAY;
  return {
    pnlEnd: +pnlEnd.toFixed(2), minEq: +((minEq - M) / M * 100).toFixed(1), endReason, horCompleto,
    cerrada: liq >= 0 || slIdx >= 0 || tpIdx >= 0 || (p.closeOnExit && exIdx >= 0) || horCompleto,
    exitT: C[endIdx].t, exitP: +C[endIdx].c.toFixed(4), funding: +fundingPaid.toFixed(2), pairs, fills, q, posEnd: +(pos * q).toFixed(2), fees: +fees.toFixed(2)
  };
}

/* ---------- estado ---------- */
function leerEstado() {
  const estPath = path.join(ROOT, 'estado', 'operaciones.json');
  let estado = { version: 1, actualizado: null, curva: [], abiertas: [], cerradas: [] };
  try { estado = JSON.parse(fs.readFileSync(estPath, 'utf8')); } catch (e) { }
  estado.abiertas = estado.abiertas || []; estado.cerradas = estado.cerradas || []; estado.curva = estado.curva || [];
  return estado;
}
function validarEstado(estado) {
  for (const key of ['curva', 'abiertas', 'cerradas']) {
    if (!Array.isArray(estado[key])) throw new Error('estado inválido: falta ' + key);
  }
  for (const op of [...estado.abiertas, ...estado.cerradas]) {
    if (!op.sym || !Number.isFinite(op.P0) || !Number.isFinite(op.margen)) throw new Error('operación inválida en estado');
  }
  for (const p of estado.curva) {
    if (!Number.isFinite(p.t) || !Number.isFinite(p.realizado) || !Number.isFinite(p.capital)) throw new Error('punto de curva inválido');
  }
}
function guardarEstado(estado, cfg) {
  fs.mkdirSync(path.join(ROOT, 'estado'), { recursive: true });
  estado.actualizado = new Date().toISOString();
  validarEstado(estado);
  const estadoPath = path.join(ROOT, 'estado', 'operaciones.json');
  const tmpPath = estadoPath + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(estado, null, 2));
  fs.renameSync(tmpPath, estadoPath);
  const head = 'sym,apertura,cierre,dias,modo,margen_usdt,P0,rango_inf,rango_sup,grids,apalancamiento,sl_pct,fin,salida_precio,pnl_usdt,pnl_pct,funding_usdt,peor_patrimonio_pct,p_stays,prob_up,beta,regimen,resultado';
  const csv = [head].concat(estado.cerradas.map(c => [c.sym, new Date(c.tApertura).toISOString(), new Date(c.tCierre).toISOString(), c.dias, c.mode || 'long', c.margen ?? '', c.P0, c.lo, c.hi, c.N, c.lev, c.sl, c.fin, c.exitP, c.pnl, c.pnlPct, c.funding ?? '', c.minEq, c.staysP ?? '', c.probUp ?? '', c.beta ?? '', c.regime ?? '', c.pnl > 0 ? 'exito' : 'fracaso'].join(','))).join('\n');
  fs.writeFileSync(path.join(ROOT, 'estado', 'cerradas.csv'), csv);
}

/* guarda experimentos: acumula periodos por 'desde' sin duplicar */
function guardarExperimento(file, obj) {
  let prev = null; try { prev = JSON.parse(fs.readFileSync(path.join(ROOT, 'estado', file), 'utf8')); } catch (e) { }
  const periodos = [];
  const put = (desde, resultados) => { if (!resultados || !resultados.length) return; const i = periodos.findIndex(p => p.desde === desde); const e = { desde, resultados }; if (i >= 0) periodos[i] = e; else periodos.push(e); };
  if (prev && prev.periodos) prev.periodos.forEach(p => put(p.desde, p.resultados));
  else if (prev) { put(prev.desde, prev.resultados); (prev.otrosPeriodos || []).forEach(p => put(p.desde, p.resultados)); }
  put(obj.desde, obj.resultados);
  periodos.sort((a, b) => a.desde < b.desde ? -1 : 1);
  fs.mkdirSync(path.join(ROOT, 'estado'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'estado', file), JSON.stringify({ generado: obj.generado, margen: obj.margen, activos: obj.activos, horizonteDias: obj.horizonteDias, periodos }, null, 2));
}

/* ---------- un día de decisión (sin mirar el futuro) ---------- */
/* view: {H,F} de CADA activo recortados a `base` (velas con t < base). Mutará estado. */
function procesarDia(estado, view, base, cfg, log) {
  const say = log || (() => { });
  // esquema de capital: 'minimo-viable' (por defecto) = margen mínimo del exchange para el
  // apalancamiento recomendado; 'capital-fijo' = margen fijo por operación (opción secundaria).
  // En ambos el apalancamiento se escala por la confianza del caso: 2x–apalancamientoClaro.
  const esquemaFijo = cfg.esquema === 'capital-fijo';
  // 1) cerrar abiertas cuya salida ocurrió con velas hasta `base`
  const aunAbiertas = [];
  for (const op of estado.abiertas) {
    const v = view[op.sym]; if (!v) { aunAbiertas.push(op); continue; }
    const i0 = lbIdx(v.H.map(c => c.t), op.tApertura);
    const C = v.H.slice(i0, v.H.length);
    if (C.length < 24) { aunAbiertas.push(op); continue; }
    const f0 = lbIdx(v.F.map(f => f.t), op.tApertura);
    const exMode = cfg.exitMode || 'rango';
    const res = simulate(C, { lo: op.lo, hi: op.hi, N: op.N, mode: op.mode || 'long', leverage: op.lev, margin: op.margen || 200, sizing: cfg.sizing || 'binance', closeOnExit: exMode !== 'solo-horizonte', exitConfirm: exMode === 'rango-2h' ? 2 : (exMode === 'rango-4h' ? 4 : 1), maker: cfg.comisionMaker / 100, taker: cfg.comisionTaker / 100, mmr: cfg.mmr / 100, itv: '1h', horDias: op.horizonteDias || cfg.horizonteDias, fund: v.F.slice(f0, v.F.length), sl: op.sl / 100, tp: 0, inicialPos: op.conPos === false ? 'no' : 'si' });
    if (res.error) { aunAbiertas.push(op); continue; }
    if (!res.cerrada) { op.pnlActual = res.pnlEnd; op.minEqActual = res.minEq; op.diasActual = +((C[C.length - 1].t + 3600000 - op.tApertura) / DAY).toFixed(1); aunAbiertas.push(op); continue; }
    const pnl = res.pnlEnd, mgOp = op.margen || 200;
    estado.cerradas.push({ ...op, tCierre: res.exitT, exitP: res.exitP, funding: res.funding, pnl, pnlPct: +(pnl / mgOp * 100).toFixed(2), minEq: res.minEq, fin: res.endReason, dias: +((res.exitT - op.tApertura) / DAY).toFixed(1) });
    say(`  ✖ cerrada ${op.sym}: ${pnl > 0 ? '+' : ''}${nf(pnl, 2)} USDT (${res.endReason}, ${nf(res.exitP, 4)})`);
  }
  // 2) evaluar entradas nuevas (activos sin operación abierta), solo con datos ≤ base
  const abiertasSym = new Set(aunAbiertas.map(o => o.sym));
  const BH = view['BTCUSDT'] ? view['BTCUSDT'].H : null;
  const cands = [];
  for (const sym of cfg.activos) {
    if (abiertasSym.has(sym)) { estado.rachas = estado.rachas || {}; estado.rachas[sym] = 0; continue; }
    const v = view[sym]; if (!v || v.H.length < (cfg.lookbackDias * 24) * 0.8) continue;
    const past = v.H.slice(Math.max(0, v.H.length - cfg.lookbackDias * 24));
    const P0 = past[past.length - 1].c;
    const atrN = atr14(past);
    // puerta de volatilidad: ATR actual vs media de 30 días (720 velas)
    // (la llevaba el método de proyección MC del perfil 7d; la batería v2 con rango por
    // distribución no la tuvo — la espiga se excluye por la trampa ATR dentro de contextoV2)
    const trs = []; for (let i = 1; i < past.length; i++) { const tr = Math.max(past[i].h - past[i].l, Math.abs(past[i].h - past[i - 1].c), Math.abs(past[i].l - past[i - 1].c)); trs.push(tr); }
    const atrMedia = trs.slice(-720).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(720, trs.length));
    if (cfg.rangoMetodo !== 'distribucion' && !(atrN > atrMedia)) { estado.rachas = estado.rachas || {}; estado.rachas[sym] = 0; say(`  · ${sym}: puerta de volatilidad NO pasa (ATR ${nf(atrN, 4)} vs media ${nf(atrMedia, 4)})`); continue; }
    // pares alineados con BTC para la proyección
    if (!BH || BH.length < 200) continue;
    const map2 = new Map(); for (let i = 1; i < BH.length; i++) map2.set(BH[i].t, Math.log(BH[i].c / BH[i - 1].c));
    const pw = []; for (let i = 1; i < past.length; i++) { const r = map2.get(past[i].t); if (r !== undefined) pw.push([Math.log(past[i].c / past[i - 1].c), r]); }
    if (pw.length < 200) continue;
    const bt = estimateBeta(pw);
    const reg = trendStat(past, 7);
    // edad del movimiento al entrar: expansión de volatilidad, recorrido ya hecho,
    // posición del precio en su rango y días que lleva la tendencia en marcha
    const minPast = Math.min(...past.map(c => c.l)), maxPast = Math.max(...past.map(c => c.h));
    const atrRatio = atrMedia > 0 ? atrN / atrMedia : 0;
    const runUp = (P0 / minPast - 1) * 100, runDown = (1 - P0 / maxPast) * 100;
    const rangoPos = maxPast > minPast ? (P0 - minPast) / (maxPast - minPast) * 100 : 50;
    let trendDias = 0;
    for (let d = 1; d <= 30; d++) {
      const seg = past.slice(0, past.length - d * 24);
      if (seg.length < 24 * 7) break;
      if (reg.dir !== 'flat' && trendStat(seg, 7).dir === reg.dir) trendDias = d; else break;
    }
    const tarde = { atrRatio: +atrRatio.toFixed(2), runUp: +runUp.toFixed(1), runDown: +runDown.toFixed(1), rangoPos: +rangoPos.toFixed(0), trendDias };
    // notional mínimo de Binance por intervalo de grid → margen mínimo viable para la config calculada
    const mn = (cfg.minNotional && (cfg.minNotional[sym] ?? cfg.minNotional._default)) || 5;
    const proj = project(P0, pw, { beta: bt.beta, days: cfg.horizonteDias, paths: 800, seed: (symSeed(sym) ^ ((base / DAY) | 0)) >>> 0, volDays: 7, volScale: true });
    const rec = recommend(proj, { margin: 200, levCap: cfg.apalancamientoClaro || cfg.apalancamiento || 3, atr: atrN, atrMul: cfg.atrMul, regFilter: 'none', autoN: true, N: 20, sizing: cfg.sizing || 'binance', mmr: cfg.mmr / 100, minNot: mn, minFactor: cfg.minFactor });
    // rango por distribución (protocolo walk-forward v2): p10/p90 de los movimientos de
    // horizonteDias sobre los últimos 180 días — el mismo método que la batería validada
    if (cfg.rangoMetodo === 'distribucion') {
      const hV = cfg.horizonteDias * 24;
      const mnM = [], mxM = [];
      for (let i = hV; i < past.length; i += 24) { const base2 = past[i - hV].c; let a = Infinity, b = -Infinity; for (let k = i - hV + 1; k <= i; k++) { const r2 = past[k].c / base2 - 1; if (r2 < a) a = r2; if (r2 > b) b = r2; } mnM.push(a); mxM.push(b); }
      if (mnM.length < 120) { say(`  · ${sym}: historial insuficiente para el rango por distribución`); continue; }
      const qde = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
      rec.lo = +(P0 * (1 + qde(mnM.slice(-180), 0.10))).toFixed(4);
      rec.hi = +(P0 * (1 + qde(mxM.slice(-180), 0.90))).toFixed(4);
      if (rec.hi <= rec.lo) { say(`  · ${sym}: rango degenerado`); continue; }
      rec.N = Math.max(5, Math.min(490, Math.round((cfg.atrMul || 0.6) * (rec.hi - rec.lo) / Math.max(atrN, 1e-9))));
      rec.margen = Math.ceil(mn * (cfg.minFactor || 1.6) * (rec.N + 1) / Math.max(rec.leverage, 1) * 1.02);
    }
    // puerta de R(se mantiene): solo aplica al método de proyección MC (la batería v2
    // validada con rango por distribución no llevaba esta puerta)
    if (cfg.rangoMetodo !== 'distribucion' && rec.probs.stays < 0.55) { estado.rachas = estado.rachas || {}; estado.rachas[sym] = 0; say(`  · ${sym}: P(se mantiene) ${nf(rec.probs.stays * 100, 0)}% — débil, no abre`); continue; }
    // puerta de entrada tardía: el movimiento ya está maduro, el grid entra donde no le queda recorrido
    const PT = cfg.puertaTardia || null;
    if (PT) {
      const dirLate = rec.mode === 'short' ? tarde.runDown : (rec.mode === 'long' ? tarde.runUp : Math.max(tarde.runUp, tarde.runDown));
      const posAdj = rec.mode === 'long' ? tarde.rangoPos : Math.max(tarde.rangoPos, 100 - tarde.rangoPos);
      const motivos = [];
      if (PT.atrRatioMax && atrRatio > PT.atrRatioMax) motivos.push(`ATR ${nf(atrRatio, 2)}x su media 30d (> ${PT.atrRatioMax}x) — espiga, no expansión`);
      if (PT.avanceMaxPct && dirLate > PT.avanceMaxPct) motivos.push(`el precio ya recorrió ${nf(dirLate, 0)}% del movimiento (máx ${PT.avanceMaxPct}%)`);
      if (PT.rangoPosMax && posAdj > PT.rangoPosMax) motivos.push(`precio pegado al extremo favorable del rango (${nf(posAdj, 0)}%, máx ${PT.rangoPosMax}%)`);
      if (PT.trendDiasMax && trendDias > PT.trendDiasMax) motivos.push(`tendencia previa de ${trendDias} días (máx ${PT.trendDiasMax}) — cerca del giro`);
      if (motivos.length) { say(`  · ${sym}: entrada tardía, no abre → ${motivos.join('; ')}`); estado.bloqueadasTardia = (estado.bloqueadasTardia || 0) + 1; estado.rachas = estado.rachas || {}; estado.rachas[sym] = 0; continue; }
    }
    // El diario solo simula operaciones: sin aval OOS positivo, tampoco abre en paper.
    if (cfg.soloValidados) {
      const aval = cfg.avalOOS ? cfg.avalOOS[sym] : undefined;
      if (!(aval > 0)) { say(`  · ${sym}: sin aval OOS positivo (${aval === undefined ? 'sin registro' : nf(aval, 2)}) → no abre`); continue; }
    }
    // contexto v2 pre-registrado (docs/PREREGISTRO-WALKFORWARD.md): la moneda debe estar
    // sobreextendida o en compresión de volatilidad, y sin las trampas validadas
    const CV2 = cfg.contextoV2 || null;
    if (CV2) {
      const diasV2 = Math.floor(past.length / 24) - 1;
      if (diasV2 < 35) { say(`  · ${sym}: historial insuficiente para el contexto v2`); continue; }
      const cV2 = []; for (let j = diasV2 - 20; j <= diasV2; j++) cV2.push(past[j * 24 + 23].c);
      const sma20v = cV2.slice(-20).reduce((s, x) => s + x, 0) / 20;
      const v20 = cV2.slice(-20);
      const sd20v = Math.sqrt(v20.reduce((s, x) => s + (x - v20.reduce((a, y) => a + y, 0) / 20) ** 2, 0) / 20);
      const pcierre = past[past.length - 1].c;
      const bbpbv = (4 * sd20v) > 0 ? (pcierre - (sma20v - 2 * sd20v)) / (4 * sd20v) : null;
      let subv = 0, bajv = 0; const nv2 = 14;
      for (let k = diasV2 - nv2 + 1; k <= diasV2; k++) { const d2 = past[k * 24 + 23].c - past[(k - 1) * 24 + 23].c; if (d2 > 0) subv += d2; else bajv -= d2; }
      const rsiV = bajv === 0 ? 100 : 100 - 100 / (1 + (subv / nv2) / (bajv / nv2));
      let sTrV = 0, nTrV = 0;
      for (let k = Math.max(1, diasV2 - 13); k <= diasV2; k++) { const cV = past[k * 24 + 23]; const tr = Math.max(cV.h - cV.l, Math.abs(cV.h - past[(k - 1) * 24 + 23].c), Math.abs(cV.l - past[(k - 1) * 24 + 23].c)); sTrV += tr; nTrV++; }
      const atrDV = nTrV ? sTrV / nTrV : 0;
      const zV = atrDV > 0 ? (pcierre - sma20v) / atrDV : null;
      const bbWv = sma20v > 0 ? (4 * sd20v) / sma20v * 100 : null;
      const ret24v = (pcierre / past[past.length - 25].c - 1) * 100;
      const enContexto = (bbpbv !== null && bbpbv > (CV2.bb_pb_min ?? 0.8)) || (rsiV > (CV2.rsi_min ?? 70)) || (zV !== null && zV > (CV2.z_min ?? 2)) || (bbWv !== null && bbWv < (CV2.squeeze_w_max ?? 10));
      const sinTrampaV2 = atrRatio <= (CV2.atr_ratio_max ?? 1.5) && ret24v > (CV2.ret24_min ?? -2);
      estado.rachas = estado.rachas || {};
      if (!enContexto || !sinTrampaV2) {
        estado.rachas[sym] = 0;
        say(`  · ${sym}: contexto v2 no presente (BB %B ${bbpbv === null ? '—' : nf(bbpbv, 2)}, RSI ${nf(rsiV, 0)}, ATR ${nf(atrRatio, 2)}x, ret24 ${nf(ret24v, 1)}%) → no abre`);
        continue;
      }
    }
    // estabilidad: los criterios deben cumplirse diasEstables días seguidos antes de entrar
    // (las puertas cambian de estado cada ~4 días: un día suelto no es señal, es ruido)
    estado.rachas = estado.rachas || {};
    const racha = (estado.rachas[sym] || 0) + 1;
    estado.rachas[sym] = racha;
    if (racha < (cfg.diasEstables || 0)) { say(`  · ${sym}: criterios al día ${racha}/${cfg.diasEstables} — esperando estabilidad`); continue; }
    cands.push({ sym, rec, P0, bt, reg, margen: rec.margen, mn, tarde });
  }
  // cupo paralelo: abrir las de mayor confianza hasta el tope
  cands.sort((a, b) => b.rec.conf - a.rec.conf);
  const cupo = Math.max(0, (cfg.maxParalelas || 10) - aunAbiertas.length);
  for (const c of cands.slice(0, cupo)) {
    const rec = c.rec;
    // posición inicial al crear el grid: 'si' abre mercado junto al grid, 'no' arranca en base
    // cero (solo grid), 'auto' abre solo si el borde direccional (|probUp−0.5|) supera posUmbral
    const borde = Math.abs(rec.probUp - 0.5);
    const conPos = cfg.posInicial === 'no' ? false : (cfg.posInicial === 'auto' ? borde >= (cfg.posUmbral || 0.1) : true);
    // en capital-fijo: N acotado para que cada nivel respete el notional mínimo con ese margen
    const margenOp = esquemaFijo ? (cfg.capitalPorOperacion || 100) : rec.margen;
    const nop = esquemaFijo ? Math.max(5, Math.min(rec.N, Math.floor(margenOp * rec.leverage / (c.mn * (cfg.minFactor || 1.6) * 1.02)) - 1)) : rec.N;
    const op = {
      sym: c.sym, mode: rec.mode, margen: margenOp, mn: c.mn, tApertura: base, P0: +c.P0.toFixed(4), lo: rec.lo, hi: rec.hi, N: nop, lev: rec.leverage, sl: cfg.slPct, horizonteDias: cfg.horizonteDias,
      tFin: base + cfg.horizonteDias * DAY, staysP: +(rec.probs.stays * 100).toFixed(0), probUp: +(rec.probUp * 100).toFixed(0), beta: +c.bt.beta.toFixed(2), regime: c.reg.dir, conf: rec.conf, tarde: c.tarde, conPos, borde: +(borde * 100).toFixed(0)
    };
    aunAbiertas.push(op);
    say(`  🟠 abierta en paper ${c.sym}: ${rec.mode} ${rec.leverage}x, rango ${nf(rec.lo, 1)}–${nf(rec.hi, 1)}, ${nop} grids, margen ${nf(margenOp, 0)} USDT${esquemaFijo ? ' (capital fijo, confianza ' + nf(rec.conf * 100, 0) + '%)' : ' (mínimo viable)'}, P(se mantiene) ${nf(rec.probs.stays * 100, 0)}%, ${conPos ? 'con posición inicial' : 'solo grid'}`);
  }
  for (const c of cands.slice(cupo)) say(`  · ${c.sym}: pasa la puerta pero cupo paralelo lleno (${cfg.maxParalelas}) — no abre`);
  estado.abiertas = aunAbiertas;
  // 3) punto de la curva diaria (capital = suma de márgenes de las abiertas)
  const realized = estado.cerradas.reduce((s, c) => s + c.pnl, 0);
  const floating = estado.abiertas.reduce((s, o) => s + (o.pnlActual || 0), 0);
  const capital = estado.abiertas.reduce((s, o) => s + (o.margen || 0), 0);
  estado.curva.push({ t: base, realizado: +realized.toFixed(2), flotante: +floating.toFixed(2), capital, abiertas: estado.abiertas.length, cerradas: estado.cerradas.length });
}

/* ---------- main ---------- */
async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const argBackfill = process.argv.find(a => a.startsWith('--backfill'));
  const backfillFrom = argBackfill ? argBackfill.split('=')[1] : null;

  if (process.argv.some(a => a.startsWith('--validar-decada'))) { await validarDecada(cfg); return; }

  if (!backfillFrom) {
    /* ===== pasada diaria (hoy) ===== */
    const estado = leerEstado();
    const nowH = Date.now(); let base = nowH; base -= base % 3600000;
    const tMin = Math.min(base - cfg.lookbackDias * DAY, ...estado.abiertas.map(o => o.tApertura - DAY).filter(Number.isFinite));
    const syms = [...new Set([...estado.abiertas.map(o => o.sym), ...cfg.activos, 'BTCUSDT'])];
    const datos = {};
    for (const sym of syms) {
      console.log(`  descargando ${sym}…`);
      datos[sym] = { H: await fetchRange(sym, Math.max(0, tMin), base), F: await fetchFunding(sym, Math.max(0, tMin), base) };
    }
    procesarDia(estado, datos, base, cfg, console.log);
    guardarEstado(estado, cfg);
    console.log(`estado guardado: ${estado.abiertas.length} abiertas, ${estado.cerradas.length} cerradas`);
    return;
  }

  /* ===== backfill: día a día desde `backfillFrom` hasta hoy, sin mirar el futuro ===== */
  let t0 = Date.parse(backfillFrom + 'T13:00:00Z');
  if (!Number.isFinite(t0)) throw new Error('fecha inválida: ' + backfillFrom);
  const nowH = Date.now(); let hoy = nowH; hoy -= hoy % 3600000;
  const from = t0 - (cfg.lookbackDias + 2) * DAY;
  const syms = [...new Set([...cfg.activos, 'BTCUSDT'])];
  const datos = {};
  for (const sym of syms) {
    console.log(`descargando ${sym} (${new Date(from).toISOString().slice(0, 10)} → hoy)…`);
    datos[sym] = { H: await fetchRange(sym, Math.max(0, from), hoy), F: await fetchFunding(sym, Math.max(0, from), hoy) };
    console.log(`  ${datos[sym].H.length} velas, ${datos[sym].F.length} fundings`);
  }
  const argHor = process.argv.find(a => a.startsWith('--horizontes'));
  if (argHor) {
    /* experimento: repetir el recorrido completo con distintos límites de horizonte */
    const hs = argHor.split('=')[1].split(',').map(x => +x.trim()).filter(x => x > 0 && x <= 60);
    const resultados = [];
    for (const H of hs) {
      const cfgH = { ...cfg, horizonteDias: H };
      console.log(`\n■■■ horizonte ${H} días ■■■`);
      const est = replay(cfgH, datos, syms, t0, hoy, () => { });
      const m = metrics(est, cfgH);
      resultados.push(m);
      console.log(`horizonte ${H}d: ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, media ${m.media > 0 ? '+' : ''}${nf(m.media, 2)}/op, ${nf(m.pnlDiaOp, 2)} USDT/día-op, peor ${nf(m.peor, 1)}`);
    }
    resultados.sort((a, b) => b.pnl - a.pnl);
    guardarExperimento('experimento-horizonte.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable por operación', activos: cfg.activos, resultados });
    console.log('\n=== comparativa (ordenada por PnL) ===');
    console.log('horizonte | cerradas | éxitos | PnL | media/op | USDT por día-op | peor op');
    for (const m of resultados) console.log(`${m.horizonteDias}d | ${m.cerradas} | ${m.winPct}% | ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)} | ${m.media > 0 ? '+' : ''}${nf(m.media, 2)} | ${nf(m.pnlDiaOp, 3)} | ${nf(m.peor, 1)}`);
    console.log('guardado en estado/experimento-horizonte.json (el diario real no se toca)');
    return;
  }
  const argSal = process.argv.find(a => a.startsWith('--salidas'));
  if (argSal) {
    /* experimento: gestión de la salida — cierre por rango inmediato/confirmado, sin cierre, SL */
    const variantes = [
      { id: 'cierre al salir del rango (actual)', exitMode: 'rango', slPct: cfg.slPct },
      { id: 'salir tras 2 h consecutivas fuera', exitMode: 'rango-2h', slPct: cfg.slPct },
      { id: 'salir tras 4 h consecutivas fuera', exitMode: 'rango-4h', slPct: cfg.slPct },
      { id: 'sin cierre por rango (solo SL y horizonte)', exitMode: 'solo-horizonte', slPct: cfg.slPct },
      { id: 'SL −25% + cierre al salir', exitMode: 'rango', slPct: 25 },
    ];
    const resultados = [];
    for (const v of variantes) {
      const cfgV = { ...cfg, exitMode: v.exitMode, slPct: v.slPct, horizonteDias: cfg.horizonteDias };
      console.log(`\n■■■ ${v.id} ■■■`);
      const est = replay(cfgV, datos, syms, t0, hoy, () => { });
      const m = metrics(est, cfgV);
      resultados.push({ variante: v.id, exitMode: v.exitMode, slPct: v.slPct, ...m });
      delete resultados[resultados.length - 1].horizonteDias;
      console.log(`${v.id}: ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, media ${m.media > 0 ? '+' : ''}${nf(m.media, 2)}/op, peor ${nf(m.peor, 1)}`);
    }
    resultados.sort((a, b) => b.pnl - a.pnl);
    guardarExperimento('experimento-salidas.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, resultados });
    console.log('\n=== comparativa de salidas (ordenada por PnL) ===');
    for (const m of resultados) console.log(`${m.variante} | ${m.cerradas} | ${m.winPct}% | ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)} | media ${m.media > 0 ? '+' : ''}${nf(m.media, 2)} | peor ${nf(m.peor, 1)}`);
    console.log('guardado en estado/experimento-salidas.json (el diario real no se toca)');
    return;
  }
  const argApa = process.argv.find(a => a.startsWith('--apalancamientos'));
  if (argApa) {
    /* experimento: tope de apalancamiento — el motor sube el apalancamiento por caso
       según confianza y seguridad de liquidación; el margen es siempre el mínimo viable */
    const Ls = argApa.split('=')[1].split(',').map(x => +x.trim()).filter(x => x >= 1 && x <= 20);
    const resultados = [];
    for (const L of Ls) {
      const cfgL = { ...cfg, apalancamiento: L, apalancamientoClaro: L };
      console.log(`■■■ apalancamiento máx ${L}x ■■■`);
      const est = replay(cfgL, datos, syms, t0, hoy, () => { });
      const m = metrics(est, cfgL);
      const C = est.cerradas;
      m.apalancamiento = L;
      m.levMedia = C.length ? +(C.reduce((s, c) => s + (c.lev || 2), 0) / C.length).toFixed(2) : 0;
      m.levMaxUsada = Math.max(0, ...C.map(c => c.lev || 0));
      m.liqs = (m.fins && m.fins.liq) || 0;
      m.pctMed = m.pctMed || 0;
      resultados.push(m);
      console.log(`  → ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, lev media ${m.levMedia}x, liq ${m.liqs}, peor ${nf(m.peor, 1)}`);
    }
    resultados.sort((a, b) => a.apalancamiento - b.apalancamiento);
    guardarExperimento('experimento-apalancamiento.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, resultados });
    console.log('\n=== comparativa de apalancamiento ===');
    for (const m of resultados) console.log(`${m.apalancamiento}x máx | lev media ${m.levMedia}x | liq ${m.liqs} | ${m.cerradas} | ${m.winPct}% | ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)} | media ${m.media > 0 ? '+' : ''}${nf(m.media, 2)} | peor ${nf(m.peor, 1)}`);
    console.log('guardado en estado/experimento-apalancamiento.json (el diario real no se toca)');
    return;
  }
  const argAnios = process.argv.find(a => a.startsWith('--validar-anios'));
  if (argAnios) {
    /* validación en escenarios variados: ventanas aleatorias de 90 días por 2021-2026 */
    const K = +argAnios.split('=')[1] || 10;
    const diasWin = 90;
    const rnd = mulberry32(20261215); // semilla fija: reproducible
    const tMinStart = Date.UTC(2021, 5, 1); // jun-2021: cobertura de la mayoría de perps
    const spanEnd = hoy - diasWin * DAY;
    const spanLen = spanEnd - tMinStart;
    const resultados = [];
    for (let k = 0; k < K; k++) {
      const t0 = tMinStart + Math.floor(rnd() * spanLen);
      const from = t0 - (cfg.lookbackDias + 2) * DAY;
      const winEnd = t0 + diasWin * DAY;
      console.log(`■■■ ventana ${k + 1}/${K} desde ${new Date(t0).toISOString().slice(0, 10)} ■■■`);
      const datos = {};
      for (const sym of syms) {
        console.log(`  descargando ${sym}…`);
        datos[sym] = { H: await fetchRange(sym, Math.max(0, from), winEnd), F: await fetchFunding(sym, Math.max(0, from), winEnd) };
      }
      const cfgW = { ...cfg };
      const est = replay(cfgW, datos, syms, t0, winEnd, () => { });
      const m = metrics(est, cfgW);
      m.desde = new Date(t0).toISOString().slice(0, 10);
      m.hasta = new Date(winEnd).toISOString().slice(0, 10);
      resultados.push(m);
      console.log(`  → ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, peor op ${nf(m.peor, 1)}`);
    }
    resultados.sort((a, b) => a.desde < b.desde ? -1 : 1);
    guardarExperimento('experimento-anios.json', { generado: new Date().toISOString(), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, desde: 'ventanas aleatorias 2021-2026', resultados });
    const tot = resultados.reduce((s, m) => s + m.pnl, 0);
    const totOp = resultados.reduce((s, m) => s + m.cerradas, 0);
    const totWin = resultados.reduce((s, m) => s + m.exitos, 0);
    console.log(`\n=== RESUMEN ${K} ventanas de ${diasWin} días (2021-2026) ===`);
    console.log(`PnL total ${tot > 0 ? '+' : ''}${nf(tot, 2)} USDT · ${totOp} operaciones · ${nf(totOp ? totWin / totOp * 100 : 0, 0)}% éxitos`);
    console.log('guardado en estado/experimento-anios.json (el diario real no se toca)');
    return;
  }
  const argTarde = process.argv.find(a => a.startsWith('--tarde'));
  if (argTarde) {
    /* experimento: entradas tardías — ¿se abre el grid cuando el movimiento ya está maduro
       y por eso va a salir mal? Pasada 1: recorrido completo SIN puerta, con desglose de los
       resultados por edad del movimiento al abrir. Pasada 2 (si config.json trae
       "puertaTardia"): mismo recorrido CON la puerta y comparativa directa.
       Uso: node analizar.js --backfill=2026-09-01 --tarde[=2025-06-20] (fecha fin opcional). */
    const finArg = argTarde.includes('=') ? Date.parse(argTarde.split('=')[1].trim() + 'T13:00:00Z') : hoy;
    if (!Number.isFinite(finArg)) throw new Error('fecha inválida en --tarde: ' + argTarde);
    const cfgSin = { ...cfg }; delete cfgSin.puertaTardia;
    console.log('\n■■■ PASADA 1 · sin puerta de entradas tardías ■■■');
    const est0 = replay(cfgSin, datos, syms, t0, finArg, console.log);
    const m0 = metrics(est0, cfgSin);
    console.log(`sin puerta: ${m0.cerradas} cerradas, ${m0.winPct}% éxitos, PnL ${m0.pnl > 0 ? '+' : ''}${nf(m0.pnl, 2)}, media ${nf(m0.media, 2)}/op, peor ${nf(m0.peor, 1)}`);
    desgloseTarde(est0.cerradas, console.log);
    if (!cfg.puertaTardia) { console.log('\nconfig.json no trae "puertaTardia": solo desglose. Usa la tabla para fijar umbrales.'); return; }
    console.log('\n■■■ PASADA 2 · con puerta de entradas tardías ■■■');
    const est1 = replay(cfg, datos, syms, t0, finArg, () => { });
    const m1 = metrics(est1, cfg);
    console.log(`con puerta: ${m1.cerradas} cerradas (−${m0.cerradas - m1.cerradas} entradas evitadas), ${m1.winPct}% éxitos, PnL ${m1.pnl > 0 ? '+' : ''}${nf(m1.pnl, 2)}, media ${nf(m1.media, 2)}/op, peor ${nf(m1.peor, 1)}`);
    console.log('\n=== comparativa sin → con puerta ===');
    console.log(`PnL ${m0.pnl > 0 ? '+' : ''}${nf(m0.pnl, 2)} → ${m1.pnl > 0 ? '+' : ''}${nf(m1.pnl, 2)} | éxitos ${m0.winPct}% → ${m1.winPct}% | media/op ${nf(m0.media, 2)} → ${nf(m1.media, 2)} | peor op ${nf(m0.peor, 1)} → ${nf(m1.peor, 1)}`);
    guardarExperimento('experimento-tarde.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, resultados: [{ puerta: 'sin', ...m0 }, { puerta: 'con', bloqueadas: est1.bloqueadasTardia || 0, ...m1 }] });
    console.log('guardado en estado/experimento-tarde.json (el diario real no se toca)');
    return;
  }
  const argIni = process.argv.find(a => a.startsWith('--inicial'));
  if (argIni) {
    /* experimento: posición inicial al crear el grid — ¿abrir mercado junto al grid o arrancar
       en base cero? Pasada 1 y 2 repiten el mismo recorrido con y sin posición inicial y
       emparejan las operaciones para ver cuándo conviene una u otra según el resto de valores.
       Pasada 3 (si config.json trae posInicial: 'auto'): valida la regla automática.
       Uso: node analizar.js --backfill=2026-09-01 --inicial[=2025-06-20] (fecha fin opcional). */
    const finArg = argIni.includes('=') ? Date.parse(argIni.split('=')[1].trim() + 'T13:00:00Z') : hoy;
    if (!Number.isFinite(finArg)) throw new Error('fecha inválida en --inicial: ' + argIni);
    const cfgSi = { ...cfg, posInicial: 'si' }, cfgNo = { ...cfg, posInicial: 'no' };
    console.log('\n■■■ PASADA 1 · con posición inicial (abrir mercado al crear) ■■■');
    const estSi = replay(cfgSi, datos, syms, t0, finArg, () => { });
    const mSi = metrics(estSi, cfgSi);
    console.log(`con posición: ${mSi.cerradas} cerradas, ${mSi.winPct}% éxitos, PnL ${mSi.pnl > 0 ? '+' : ''}${nf(mSi.pnl, 2)}, media ${nf(mSi.media, 2)}/op, peor ${nf(mSi.peor, 1)}`);
    console.log('\n■■■ PASADA 2 · sin posición inicial (solo grid, base cero) ■■■');
    const estNo = replay(cfgNo, datos, syms, t0, finArg, () => { });
    const mNo = metrics(estNo, cfgNo);
    console.log(`solo grid:    ${mNo.cerradas} cerradas, ${mNo.winPct}% éxitos, PnL ${mNo.pnl > 0 ? '+' : ''}${nf(mNo.pnl, 2)}, media ${nf(mNo.media, 2)}/op, peor ${nf(mNo.peor, 1)}`);
    const res = [{ pos: 'con posición inicial', ...mSi }, { pos: 'solo grid', ...mNo }];
    const emparejadas = desgloseInicial(estSi.cerradas, estNo.cerradas, console.log);
    if (cfg.posInicial === 'auto') {
      console.log('\n■■■ PASADA 3 · regla automática (posInicial: auto, umbral ' + (cfg.posUmbral || 0.1) + ') ■■■');
      const estAuto = replay(cfg, datos, syms, t0, finArg, () => { });
      const mAuto = metrics(estAuto, cfg);
      console.log(`auto:         ${mAuto.cerradas} cerradas, ${mAuto.winPct}% éxitos, PnL ${mAuto.pnl > 0 ? '+' : ''}${nf(mAuto.pnl, 2)}, media ${nf(mAuto.media, 2)}/op, peor ${nf(mAuto.peor, 1)}`);
      res.push({ pos: 'auto', ...mAuto });
    }
    guardarExperimento('experimento-inicial.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, resultados: res });
    console.log('guardado en estado/experimento-inicial.json (el diario real no se toca)');
    return;
  }
  const argEsq = process.argv.find(a => a.startsWith('--esquemas'));
  if (argEsq) {
    /* experimento: esquema de capital — "mínimo viable" (margen mínimo del exchange; el
       apalancamiento solo libera margen) frente a "capital fijo" (mismo margen por operación,
       apalancamiento 2x–apalancamientoClaro escalado por confianza: operación muy clara →
       más notional con el mismo capital). Uso: node analizar.js --backfill=FECHA --esquemas[=fecha_fin] */
    const finArg = argEsq.includes('=') ? Date.parse(argEsq.split('=')[1].trim() + 'T13:00:00Z') : hoy;
    if (!Number.isFinite(finArg)) throw new Error('fecha inválida en --esquemas: ' + argEsq);
    const cfgMin = { ...cfg }; delete cfgMin.esquema;
    const cfgFijo = { ...cfg, esquema: 'capital-fijo', capitalPorOperacion: cfg.capitalPorOperacion || 100, apalancamientoClaro: cfg.apalancamientoClaro || 6 };
    const linea = (m, tag) => `${tag}: ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, media ${nf(m.media, 2)}/op, margen medio ${nf(m.margenMed, 0)}, capital máx ${nf(m.capMax, 0)}, peor op ${nf(m.peor, 1)}, liq ${(m.fins && m.fins.liq) || 0}`;
    console.log('\n■■■ PASADA 1 · margen mínimo viable (actual) ■■■');
    const estMin = replay(cfgMin, datos, syms, t0, finArg, () => { });
    const mMin = metrics(estMin, cfgMin);
    console.log(linea(mMin, 'mínimo viable'));
    console.log('\n■■■ PASADA 2 · capital fijo + apalancamiento por confianza ■■■');
    const estFij = replay(cfgFijo, datos, syms, t0, finArg, () => { });
    const mFij = metrics(estFij, cfgFijo);
    console.log(linea(mFij, 'capital fijo'));
    console.log('\n=== comparativa mínimo viable → capital fijo ===');
    console.log(`PnL ${mMin.pnl > 0 ? '+' : ''}${nf(mMin.pnl, 2)} → ${mFij.pnl > 0 ? '+' : ''}${nf(mFij.pnl, 2)} | éxitos ${mMin.winPct}% → ${mFij.winPct}% | media/op ${nf(mMin.media, 2)} → ${nf(mFij.media, 2)} | peor op ${nf(mMin.peor, 1)} → ${nf(mFij.peor, 1)} | liq ${(mMin.fins && mMin.fins.liq) || 0} → ${(mFij.fins && mFij.fins.liq) || 0}`);
    guardarExperimento('experimento-esquemas.json', { generado: new Date().toISOString(), desde: new Date(t0).toISOString().slice(0, 10), margen: 'mínimo viable vs capital fijo ' + cfgFijo.capitalPorOperacion + ' USDT (apal. claro ' + cfgFijo.apalancamientoClaro + 'x)', horizonteDias: cfg.horizonteDias, activos: cfg.activos, resultados: [{ esquema: 'minimo-viable', ...mMin }, { esquema: 'capital-fijo', ...mFij }] });
    console.log('guardado en estado/experimento-esquemas.json (el diario real no se toca)');
    return;
  }
  const estado = replay(cfg, datos, syms, t0, hoy, console.log);
  guardarEstado(estado, cfg);
  const realized = estado.cerradas.reduce((s, c) => s + c.pnl, 0);
  console.log(`\nbackfill completo: ${estado.cerradas.length} cerradas, ${estado.abiertas.length} abiertas, PnL realizado ${realized > 0 ? '+' : ''}${nf(realized, 2)} USDT`);
}
async function validarDecada(cfg) {
  const argDec = process.argv.find(a => a.startsWith('--validar-decada'));
  if (argDec) {
    /* validación por década: ventanas aleatorias de 90 días sobre TODO el histórico
       disponible de los perps (2019-09 → hoy; antes no hay futuros USDT en Binance),
       con el perfil congelado. Cada ventana se clasifica por escenario de mercado
       (crash / oso / alcista / lateral) y se marca fresca si su periodo nunca se usó
       en el ajuste de parámetros. Uso: node analizar.js --validar-decada=10:BLOQUE
       (BLOQUE = entero que cambia la semilla para cubrir ventanas nuevas sin repetir).
       Guardado incremental: cada ventana se añade a estado/experimento-decada.json. */
    const syms = [...new Set([...cfg.activos, 'BTCUSDT'])];
    let hoy = Date.now(); hoy -= hoy % 3600000;
    const partes = argDec.split('=')[1].split(':').map(x => +x.trim());
    const K = partes[0] > 0 ? partes[0] : 10;
    const bloque = partes[1] || 0;
    const diasWin = 90;
    const rnd = mulberry32((20261217 + bloque * 7919) >>> 0);
    const tInicio = Date.UTC(2019, 8, 8); // primer perp USDT de Binance (BTCUSDT)
    const from = tInicio - (cfg.lookbackDias + 2) * DAY;
    const cachePath = path.join(ROOT, 'tools', 'cache-decada.json');
    let datos = null, cacheTs = 0;
    try { const c = JSON.parse(fs.readFileSync(cachePath, 'utf8')); if (c && c.activos && c.ts > Date.now() - 36 * 3600e3 && syms.every(s => c.activos[s] && c.activos[s].H.length)) { datos = c.activos; cacheTs = c.ts; } } catch (e) { }
    if (datos) console.log(`caché de velas de la década cargada (${new Date(cacheTs).toISOString().slice(0, 16)})`);
    else {
      console.log(`descargando el histórico completo ${new Date(from).toISOString().slice(0, 7)} → hoy de ${syms.length} activos (una sola vez, luego queda en caché local)…`);
      datos = {};
      for (const sym of syms) {
        console.log(`  ${sym}…`);
        datos[sym] = { H: await fetchRange(sym, from, hoy).catch(e => { console.log('    ' + e.message); return []; }), F: await fetchFunding(sym, from, hoy).catch(() => []) };
        console.log(`    ${datos[sym].H.length} velas, ${datos[sym].F.length} fundings`);
      }
      try { fs.mkdirSync(path.join(ROOT, 'tools'), { recursive: true }); fs.writeFileSync(cachePath, JSON.stringify({ ts: Date.now(), activos: datos })); console.log('caché de velas guardada en tools/cache-decada.json (local, no subir al repo)'); } catch (e) { console.log('  (caché no guardada: ' + e.message + ')'); }
    }
    const conDatos = syms.filter(s => datos[s].H.length);
    const tPrimerDato = Math.min(...conDatos.map(s => datos[s].H[0].t));
    const tMinStart = Math.max(tInicio, tPrimerDato + cfg.lookbackDias * DAY);
    const spanEnd = hoy - diasWin * DAY;
    const spanLen = spanEnd - tMinStart;
    console.log(`primer dato disponible: ${new Date(tPrimerDato).toISOString().slice(0, 10)} · ventanas aleatorias desde ${new Date(tMinStart).toISOString().slice(0, 10)} (antes de los futuros USDT no hay nada que validar)`);
    /* periodos ya usados en el ajuste de parámetros (horizontes, salidas, apalancamiento,
       tarde, inicial, años): una ventana es FRESCA si no solapa con ninguno */
    const usadas = ['2022-03-21', '2022-04-28', '2023-03-16', '2023-07-29', '2024-04-05', '2024-11-08', '2025-03-22', '2025-11-04', '2025-12-01', '2025-12-04', '2026-01-04', '2026-09-06', '2026-09-01'].map(s => Date.parse(s + 'T13:00:00Z'));
    const esFresca = t0 => !usadas.some(u => Math.abs(t0 - u) < diasWin * DAY);
    const resultados = [];
    for (let k = 0; k < K; k++) {
      const t0 = tMinStart + Math.floor(rnd() * spanLen);
      const winEnd = t0 + diasWin * DAY;
      const esc = clasificaEscenario(datos['BTCUSDT'].H, t0, winEnd);
      const fresca = esFresca(t0);
      console.log(`■■■ ventana ${k + 1}/${K} desde ${new Date(t0).toISOString().slice(0, 10)} · ${esc.escenario} (BTC ${nf(esc.retBTC, 0)}%, DD máx ${nf(esc.ddBTC * 100, 0)}%) · ${fresca ? 'FRESCA' : 'periodo ya usado en el ajuste'} ■■■`);
      const cfgW = { ...cfg };
      const est = replay(cfgW, datos, syms, t0, winEnd, () => { });
      const m = metrics(est, cfgW);
      m.desde = new Date(t0).toISOString().slice(0, 10);
      m.hasta = new Date(winEnd).toISOString().slice(0, 10);
      m.escenario = esc.escenario;
      m.retBTC = +(esc.retBTC).toFixed(1);
      m.ddBTC = +(esc.ddBTC * 100).toFixed(1);
      m.fresca = fresca;
      resultados.push(m);
      console.log(`  → ${m.cerradas} cerradas, ${m.winPct}% éxitos, PnL ${m.pnl > 0 ? '+' : ''}${nf(m.pnl, 2)}, peor op ${nf(m.peor, 1)}, liq ${(m.fins && m.fins.liq) || 0}`);
      guardarExperimento('experimento-decada.json', { generado: new Date().toISOString(), margen: 'mínimo viable por operación', horizonteDias: cfg.horizonteDias, activos: cfg.activos, desde: m.desde, resultados: [m] });
    }
    const fila = g => `${String(g.length).padStart(3)} ventanas | ${nf(g.reduce((s, m) => s + m.pnl, 0), 2).padStart(9)} USDT | ${nf(g.reduce((s, m) => s + m.pnl, 0) / g.length, 2)} media/ventana | ${nf(g.reduce((s, m) => s + m.cerradas, 0), 0)} ops | ${nf(g.reduce((s, m) => s + m.exitos, 0) / Math.max(1, g.reduce((s, m) => s + m.cerradas, 0)) * 100, 0)}% éxitos | peor op ${nf(Math.min(...g.map(m => m.peor)), 1)}`;
    const orden = ['alcista', 'lateral', 'oso', 'crash', 'sin datos'];
    console.log('\n=== por escenario de mercado ===');
    for (const e2 of orden) { const g = resultados.filter(m => m.escenario === e2); if (g.length) console.log(`${e2.padEnd(9)} ${fila(g)}`); }
    console.log('\n=== fresca (valida de verdad) vs reutilizada ===');
    for (const clave of [true, false]) { const g = resultados.filter(m => m.fresca === clave); if (g.length) console.log(`${(clave ? 'fresca' : 'reutilizada').padEnd(11)} ${fila(g)}`); }
    const tot = resultados.reduce((s, m) => s + m.pnl, 0), totOp = resultados.reduce((s, m) => s + m.cerradas, 0), totWin = resultados.reduce((s, m) => s + m.exitos, 0);
    const positivas = resultados.filter(m => m.pnl > 0).length;
    console.log(`\n=== RESUMEN ${resultados.length} ventanas de ${diasWin} días (bloque ${bloque}) ===`);
    console.log(`PnL total ${tot > 0 ? '+' : ''}${nf(tot, 2)} USDT · ${totOp} operaciones · ${nf(totOp ? totWin / totOp * 100 : 0, 0)}% éxitos · ${positivas}/${resultados.length} ventanas en positivo · media por ventana ${nf(tot / Math.max(1, resultados.length), 2)}`);
    console.log('guardado incremental en estado/experimento-decada.json (el diario real no se toca)');
    return;
  }
}

/* replay limpio del periodo [t0, hoy] con el cfg dado (estado nuevo) */
function replay(cfg, datos, syms, t0, hoy, log) {
  const estado = { version: 1, actualizado: null, curva: [], abiertas: [], cerradas: [] };
  const diasTot = Math.floor((hoy - t0) / DAY) + 1;
  const tIndex = new Map(); for (const sym of syms) tIndex.set(sym, datos[sym].H.map(c => c.t));
  for (let d = 0; d < diasTot; d++) {
    const base = t0 + d * DAY;
    if (base > hoy) break;
    const view = {};
    for (const sym of syms) {
      const H = datos[sym].H, F = datos[sym].F, ts = tIndex.get(sym);
      const iH = lbIdx(ts, base), iF = lbIdx(F.map(f => f.t), base);
      view[sym] = { H: H.slice(0, iH), F: F.slice(0, iF) };
    }
    log(`=== ${new Date(base).toISOString().slice(0, 10)} ===`);
    procesarDia(estado, view, base, cfg, log);
  }
  return estado;
}
function metrics(est, cfg) {
  const C = est.cerradas;
  const pnl = C.reduce((s, c) => s + c.pnl, 0);
  const dias = C.reduce((s, c) => s + (c.dias || 0), 0);
  const wins = C.filter(c => c.pnl > 0).length;
  const maxPar = Math.max(0, ...est.curva.map(p => p.abiertas));
  const capMax = Math.max(0, ...est.curva.map(p => p.capital || 0));
  const margenMed = C.length ? C.reduce((s, c) => s + (c.margen || cfg.margen || 200), 0) / C.length : 0;
  const pctMed = C.length ? C.reduce((s, c) => s + (c.pnlPct || 0), 0) / C.length : 0;
  return {
    horizonteDias: cfg.horizonteDias, cerradas: C.length, exitos: wins, winPct: C.length ? +(wins / C.length * 100).toFixed(1) : 0,
    pnl: +pnl.toFixed(2), media: C.length ? +(pnl / C.length).toFixed(2) : 0, pctMed: +pctMed.toFixed(2), margenMed: +margenMed.toFixed(0), capMax,
    diasOp: +dias.toFixed(0), pnlDiaOp: dias ? +(pnl / dias).toFixed(3) : 0, maxPar,
    peor: C.length ? Math.min(...C.map(c => c.pnl)) : 0, mejor: C.length ? Math.max(...C.map(c => c.pnl)) : 0,
    fins: C.reduce((m, c) => { m[c.fin] = (m[c.fin] || 0) + 1; return m; }, {})
  };
}
/* clasifica una ventana por escenario de mercado según BTC (cierre → cierre y caída máxima) */
function clasificaEscenario(H, t0, t1) {
  const C = H.filter(c => c.t >= t0 && c.t <= t1);
  if (C.length < 30 * 24 * 0.8) return { escenario: 'sin datos', retBTC: 0, ddBTC: 0 };
  const ret = (C[C.length - 1].c / C[0].c - 1) * 100;
  let pico = C[0].c, dd = 0;
  for (const c of C) { if (c.c > pico) pico = c.c; const d2 = c.c / pico - 1; if (d2 < dd) dd = d2; }
  const escenario = dd <= -0.20 ? 'crash' : (ret <= -15 ? 'oso' : (ret >= 15 ? 'alcista' : 'lateral'));
  return { escenario, retBTC: ret, ddBTC: dd };
}
/* desglose de cerradas por edad del movimiento al entrar (experimento --tarde) */
function desgloseTarde(C, log) {
  if (!C.length) { log('  sin operaciones cerradas'); return; }
  const dims = [
    { id: 'expansión ATR al entrar (x media 30d)', v: t => t.atrRatio, cortes: [1, 1.25, 1.5, 2] },
    { id: 'recorrido ya hecho en la dirección de la operación (%)', v: (t, c) => c.mode === 'short' ? t.runDown : (c.mode === 'long' ? t.runUp : Math.max(t.runUp, t.runDown)), cortes: [5, 10, 20, 35] },
    { id: 'posición del precio en su rango 45d, en la dirección de la operación (%)', v: (t, c) => c.mode === 'short' ? 100 - t.rangoPos : (c.mode === 'long' ? t.rangoPos : Math.max(t.rangoPos, 100 - t.rangoPos)), cortes: [10, 25, 75, 90] },
    { id: 'días que lleva la tendencia en marcha', v: t => t.trendDias, cortes: [3, 7, 14, 30] },
  ];
  for (const d of dims) {
    log(`\n== ${d.id} ==`);
    log('  rango      | ops  | éxitos | PnL | media/op | peor');
    const edges = [-Infinity, ...d.cortes, Infinity];
    for (let i = 0; i < edges.length - 1; i++) {
      const sel = C.filter(c => c.tarde && d.v(c.tarde, c) > edges[i] && d.v(c.tarde, c) <= edges[i + 1]);
      if (!sel.length) continue;
      const pnl = sel.reduce((s, x) => s + x.pnl, 0), wins = sel.filter(x => x.pnl > 0).length;
      const rango = i === 0 ? `≤ ${d.cortes[0]}` : (i === edges.length - 2 ? `> ${edges[i]}` : `${edges[i]}–${edges[i + 1]}`);
      log(`  ${String(rango).padEnd(10)} | ${String(sel.length).padStart(4)} | ${String(+(wins / sel.length * 100).toFixed(0)).padStart(3)}% | ${(pnl > 0 ? '+' : '') + pnl.toFixed(2).padStart(8)} | ${(pnl / sel.length > 0 ? '+' : '') + (pnl / sel.length).toFixed(2).padStart(7)} | ${Math.min(...sel.map(x => x.pnl)).toFixed(1)}`);
    }
  }
}
/* desglose de cuándo conviene posición inicial: empareja las operaciones abiertas en el
   mismo día y activo en los dos recorridos y compara su PnL (Δ = con − sin posición) */
function desgloseInicial(A, B, log) {
  const map = new Map(B.map(o => [o.sym + '|' + o.tApertura, o]));
  const pares = A.filter(a => map.has(a.sym + '|' + a.tApertura)).map(a => { const b = map.get(a.sym + '|' + a.tApertura); return { mode: a.mode, regime: a.regime, borde: a.borde ?? Math.abs((a.probUp ?? 50) - 50), tarde: a.tarde, pnlSi: a.pnl, pnlNo: b.pnl, d: a.pnl - b.pnl }; });
  log(`\n${pares.length} operaciones emparejadas de ${A.length}: PnL con posición ${pares.reduce((s, p) => s + p.pnlSi, 0).toFixed(2)} vs solo grid ${pares.reduce((s, p) => s + p.pnlNo, 0).toFixed(2)} (Δ ${(pares.reduce((s, p) => s + p.d, 0) > 0 ? '+' : '') + pares.reduce((s, p) => s + p.d, 0).toFixed(2)})`);
  const dims = [
    { id: 'modo', v: p => p.mode, cortes: null },
    { id: 'régimen previo (7d)', v: p => p.regime, cortes: null },
    { id: 'borde direccional |probUp−50| (puntos)', v: p => p.borde, cortes: [5, 10, 15, 25] },
    { id: 'días que lleva la tendencia en marcha', v: p => p.tarde ? p.tarde.trendDias : 0, cortes: [3, 7, 14, 30] },
  ];
  for (const d of dims) {
    log(`\n== Δ posición − grid por ${d.id} ==`);
    log('  rango      | parejas | PnL con | PnL sin | Δ | conviene');
    let grupos;
    if (d.cortes) {
      const edges = [-Infinity, ...d.cortes, Infinity];
      grupos = edges.slice(0, -1).map((e, i) => ({ k: i === 0 ? `≤ ${d.cortes[0]}` : (i === edges.length - 2 ? `> ${edges[i]}` : `${edges[i]}–${edges[i + 1]}`), sel: pares.filter(p => d.v(p) > e && d.v(p) <= edges[i + 1]) }));
    } else grupos = [...new Set(pares.map(d.v))].map(k => ({ k: String(k), sel: pares.filter(p => d.v(p) === k) }));
    for (const g of grupos) {
      if (!g.sel.length) continue;
      const sSi = g.sel.reduce((s, p) => s + p.pnlSi, 0), sNo = g.sel.reduce((s, p) => s + p.pnlNo, 0), dPnl = sSi - sNo;
      log(`  ${String(g.k).padEnd(10)} | ${String(g.sel.length).padStart(7)} | ${(sSi > 0 ? '+' : '') + sSi.toFixed(2).padStart(7)} | ${(sNo > 0 ? '+' : '') + sNo.toFixed(2).padStart(7)} | ${(dPnl > 0 ? '+' : '') + dPnl.toFixed(2).padStart(7)} | ${dPnl > 0 ? 'posición' : 'grid'}`);
    }
  }
  return pares.length;
}
if (require.main === module) {
  main().then(() => { console.log('✔ completado'); process.exit(0); }).catch(e => { console.error('ERROR:', e.message, '\n', (e.stack || '').split('\n').slice(1, 4).join('\n')); process.exit(1); });
}

module.exports = { atr14, trendStat, estimateBeta, project, liqBounds, recommend, simulate, replay, metrics, validarEstado, guardarEstado, fetchFunding };
