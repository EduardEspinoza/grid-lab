'use strict';
/* analizar.js — motor del diario automático de Grid Lab
   Corre sin navegador (GitHub Actions o local). Lee config.json y estado/operaciones.json,
   descarga velas de Binance Futures, aplica el perfil validado, abre/cierra operaciones
   con datos reales, y escribe el estado + cerradas.csv. Sin dependencias. */

const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const DAY = 86400000;

/* ---------- utilidades ---------- */
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pctile(a, p) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }
function atr14(rows) { let s = 0, n = 0; for (let i = Math.max(1, rows.length - 14); i < rows.length; i++) { const tr = Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - rows[i - 1].c), Math.abs(rows[i].l - rows[i - 1].c)); s += tr; n++; } return n ? s / n : 0; }
function trendStat(past, days) { const n = Math.min(past.length, Math.round(24 * days)); if (n < 24) return { dir: 'flat', t: 0 };
  const seg = past.slice(past.length - n); const ys = seg.map(c => Math.log(c.c));
  const mx = ys.reduce((s, _, i) => s + i, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, sse = 0; for (let i = 0; i < n; i++) { sxy += (i - mx) * (ys[i] - my); sxx += (i - mx) ** 2; }
  const b = sxx > 0 ? sxy / sxx : 0; for (let i = 0; i < n; i++) { const r = ys[i] - (my + b * (i - mx)); sse += r * r; }
  const seB = sxx > 0 ? Math.sqrt((sse / Math.max(1, n - 2)) / sxx) : 0; const t = seB > 0 ? b / seB : 0;
  return { dir: t >= 2 ? 'up' : (t <= -2 ? 'down' : 'flat'), t: +t.toFixed(2) }; }
function estimateBeta(pairs) { const n = pairs.length; if (n < 24) return { beta: 0.5 };
  const xs = pairs.map(x => x[1]), ys = pairs.map(x => x[0]);
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  return { beta: sxx > 0 ? sxy / sxx : 0.5 }; }
function lbIdx(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; }

/* ---------- API Binance ---------- */
async function j(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u.slice(0, 90)); return r.json(); }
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
  const bands = band.map(col => { const s2 = [...col].sort((x, y) => x - y); const q = p2 => s2[Math.min(s2.length - 1, Math.round(p2 * (s2.length - 1)))];
    return { p5: q(.05), p25: q(.25), p50: q(.5), p75: q(.75), p95: q(.95) }; });
  const end = { p5: pctile(pEndA, .05), p25: pctile(pEndA, .25), p50: pctile(pEndA, .5), p75: pctile(pEndA, .75), p95: pctile(pEndA, .95) };
  const pMin = { p5: pctile(pMinA, .05), p10: pctile(pMinA, .1), p50: pctile(pMinA, .5) };
  const pMax = { p5: pctile(pMaxA, .05), p10: pctile(pMaxA, .1), p50: pctile(pMaxA, .5), p90: pctile(pMaxA, .9), p95: pctile(pMaxA, .95) };
  const probAbove = pEndA.filter(x => x > P0).length / pEndA.length;
  function probRange(l2, h2) { let sR = 0, dn = 0, up = 0;
    for (let i = 0; i < pMinA.length; i++) { if (pMaxA[i] > h2) up++; else if (pMinA[i] < l2) dn++; else sR++; }
    return { stays: sR / pMinA.length, down: dn / pMinA.length, up: up / pMinA.length }; }
  return { P0, steps, S, bands, end, pMin, pMax, probAbove, probRange };
}

/* ---------- motor: recomendación ---------- */
function liqBounds(P0, lo, hi, N, L, sizing, M, fee, taker, mmr, mode) {
  const step = (hi - lo) / N, levels = Array.from({ length: N + 1 }, (_, i) => lo + i * step);
  const buys = levels.filter(x => x < P0), sells = levels.filter(x => x > P0);
  const q = sizing === 'binance' ? (M * L) / (2 * N * P0) : (M * L) / (N * P0);
  const sumB = buys.reduce((s, x) => s + x, 0), sumS = sells.reduce((s, x) => s + x, 0);
  let lb, avgB, fb;
  if (mode === 'long') { lb = q * N; avgB = (N - buys.length) * P0 / N + sumB / N; fb = (N - buys.length) * q * P0 * taker + q * sumB * fee; }
  else { lb = q * buys.length; avgB = sumB / Math.max(buys.length, 1); fb = q * sumB * fee; }
  let ls, avgS, fs;
  if (mode === 'short') { ls = q * N; avgS = (N - sells.length) * P0 / N + sumS / N; fs = (N - sells.length) * q * P0 * taker + q * sumS * fee; }
  else { ls = q * sells.length; avgS = sumS / Math.max(sells.length, 1); fs = q * sumS * fee; }
  return { liqLong: lb > 0 ? (lb * avgB - M + fb) / (lb * (1 - mmr)) : -Infinity,
           liqShort: ls > 0 ? (ls * avgS + M - fs) / (ls * (1 + mmr)) : Infinity };
}
function recommend(proj, p) {
  const lo = proj.pMin.p10, hi = proj.pMax.p90;
  const probs = proj.probRange(lo, hi);
  let mode = proj.probAbove >= 0.55 ? 'long' : (proj.probAbove <= 0.45 ? 'short' : 'neutral');
  const nAtr = p.atrMul || 1.3;
  const nMax = Math.max(5, Math.min(490, Math.floor(p.margin * (p.levCap || 12) / 10)));
  let N = p.N;
  if (p.autoN && p.atr > 0) N = Math.max(5, Math.min(nMax, Math.round(nAtr * (hi - lo) / p.atr)));
  let levL = 1, levS = 1;
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { const b2 = liqBounds(proj.P0, lo, hi, N, L, p.sizing, p.margin, 0.00018, 0.00045, p.mmr, mode); if (b2.liqLong <= proj.pMin.p5) { levL = L; break; } }
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { const b2 = liqBounds(proj.P0, lo, hi, N, L, p.sizing, p.margin, 0.00018, 0.00045, p.mmr, mode); if (b2.liqShort >= proj.pMax.p95) { levS = L; break; } }
  let leverage = mode === 'long' ? levL : (mode === 'short' ? levS : Math.min(levL, levS));
  const staysScore = Math.max(0, Math.min(1, (probs.stays - 0.55) / 0.4));
  const dirScore = Math.max(0, Math.min(1, (Math.abs(proj.probAbove - 0.5) - 0.05) / 0.25));
  const conf = 0.6 * staysScore + 0.4 * dirScore;
  leverage = Math.max(2, Math.min(leverage, Math.round(2 + conf * ((p.levCap || 12) - 2))));
  return { lo: +lo.toFixed(1), hi: +hi.toFixed(1), mode, leverage, N, probs, probUp: proj.probAbove, conf: +conf.toFixed(2) };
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
  const q = (M * L) / (2 * N * P0);
  const ord = lev.map(x => x < P0 ? 1 : -1);
  let ni = 0; for (let i = 1; i < lev.length; i++) if (Math.abs(lev[i] - P0) < Math.abs(lev[ni] - P0)) ni = i;
  ord[ni] = 0;
  const base = p.mode === 'long' ? nAbove : (p.mode === 'short' ? -nBelow : 0);
  let gpos = 0, pos = base, cash = -base * q * P0, fees = Math.abs(base) * q * P0 * taker, fundingPaid = 0, minEq = M;
  let liq = -1, exIdx = -1, exUp = null, exPnl = null, slIdx = -1, slPnl = null, tpIdx = -1, tpPnl = null;
  let fi = 0;
  const equity = P => M + cash + pos * q * P - fees;
  const doBuy = i => { const pr = lev[i]; gpos++; pos++; cash -= q * pr; fees += q * pr * fee; ord[i] = 0; if (i + 1 < lev.length) ord[i + 1] = -1; };
  const doSell = i => { const pr = lev[i]; gpos--; pos--; cash += q * pr; fees += q * pr * fee; ord[i] = 0; if (i - 1 >= 0) ord[i - 1] = 1; };
  for (let idx = 0; idx < C.length; idx++) {
    const c = C[idx];
    const bear = c.c < c.o;
    const seq = bear ? [[c.o, c.h], [c.h, c.l], [c.l, c.c]] : [[c.o, c.l], [c.l, c.h], [c.h, c.c]];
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
    if (exIdx < 0 && (c.c < lo || c.c > hi)) { exIdx = idx; exUp = c.c > hi; exPnl = equity(c.c) - M - Math.abs(pos) * q * c.c * taker; if (p.closeOnExit) break; }
    if (p.fund && p.fund.length) { while (fi < p.fund.length && p.fund[fi].t < c.t + 3600000) { const F2 = p.fund[fi]; fi++; if (F2.t >= c.t && pos !== 0) { const pay = pos * q * c.c * F2.r; cash -= pay; fundingPaid += pay; } } }
  }
  const pnlEnd = liq >= 0 ? -M : (slIdx >= 0 ? slPnl : (tpIdx >= 0 ? tpPnl : (p.closeOnExit && exIdx >= 0 ? exPnl : equity(C[C.length - 1].c) - M)));
  const endReason = liq >= 0 ? 'liq' : (slIdx >= 0 ? 'sl' : (tpIdx >= 0 ? 'tp' : ((p.closeOnExit && exIdx >= 0) ? (exUp ? 'salida-arriba' : 'salida-abajo') : 'horizonte')));
  const horCompleto = C.length >= Math.round(p.horDias * 24 * 0.8);
  return { pnlEnd: +pnlEnd.toFixed(2), minEq: +((minEq - M) / M * 100).toFixed(1), endReason, horCompleto, cerrada: liq >= 0 || slIdx >= 0 || tpIdx >= 0 || (p.closeOnExit && exIdx >= 0) || (C.length >= Math.round(p.horDias * 24 * 0.8)) };
}

/* ---------- main ---------- */
async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const estPath = path.join(ROOT, 'estado', 'operaciones.json');
  let estado = { version: 1, actualizado: null, abiertas: [], cerradas: [] };
  try { estado = JSON.parse(fs.readFileSync(estPath, 'utf8')); } catch (e) { }
  estado.abiertas = estado.abiertas || []; estado.cerradas = estado.cerradas || [];

  const nowH = Date.now(); let base = nowH; base -= base % 3600000;

  // cerrar abiertas vencidas o por salir, con velas reales
  const needSyms = new Set([...estado.abiertas.map(t2 => t2.sym), ...cfg.activos]);
  const datos = {};
  for (const sym of needSyms) {
    const tMin = Math.min(base - (cfg.lookbackDias) * DAY, ...estado.abiertas.filter(t3 => t3.sym === sym).map(t3 => t3.tApertura - DAY));
    setStatus(`descargando ${sym}…`);
    datos[sym] = { H: await fetchRange(sym, Math.max(0, tMin), base), F: await fetchFunding(sym, Math.max(0, tMin), base).catch(() => []) };
  }

  // 1) cerrar abiertas
  const aunAbiertas = [];
  for (const op of estado.abiertas) {
    const d2 = datos[op.sym]; if (!d2) { aunAbiertas.push(op); continue; }
    const i0 = lbIdx(d2.H.map(c => c.t), op.tApertura);
    const C = d2.H.slice(i0, d2.H.length);
    if (C.length < 24) { aunAbiertas.push(op); continue; }
    const res = simulate(C, { lo: op.lo, hi: op.hi, N: op.N, mode: op.mode || 'long', leverage: op.lev, margin: cfg.margen, sizing: 'binance', closeOnExit: true, maker: cfg.comisionMaker / 100, taker: cfg.comisionTaker / 100, mmr: cfg.mmr / 100, itv: '1h', horDias: op.horizonteDias || cfg.horizonteDias, fund: d2.F, sl: op.sl / 100, tp: 0 });
    if (res.error) { aunAbiertas.push(op); continue; }
    const cubre = C.length >= Math.round((op.horizonteDias || cfg.horizonteDias) * 24 * 0.8);
    if (!res.cerrada && !cubre && res.endReason === 'horizonte') { op.pnlActual = res.pnlEnd; op.diasActual = +((C[C.length - 1].t - op.tApertura) / DAY).toFixed(1); aunAbiertas.push(op); continue; }
    if (!res.cerrada && res.endReason === 'horizonte' && C.length < (op.horizonteDias || cfg.horizonteDias) * 24) { op.pnlActual = res.pnlEnd; op.diasActual = +((C[C.length - 1].t - op.tApertura) / DAY).toFixed(1); aunAbiertas.push(op); continue; }
    const pnl = res.pnlEnd, res2 = pnl > 0 ? 'éxito' : 'fracaso';
    estado.cerradas.push({ ...op, tCierre: C[C.length - 1].t, pnl, pnlPct: +(pnl / cfg.margen * 100).toFixed(2), minEq: res.minEq, fin: res.endReason, resultado: res2, dias: +((C[C.length - 1].t - op.tApertura) / DAY).toFixed(1) });
    console.log(`cerrada ${op.sym}: ${pnl > 0 ? '+' : ''}${nf(pnl, 2)} USDT (${res.endReason})`);
  }

  // 2) evaluar entradas nuevas (activos sin operación abierta)
  const abiertasSym = new Set(aunAbiertas.map(o => o.sym));
  for (const sym of cfg.activos) {
    if (abiertasSym.has(sym)) continue;
    const d2 = datos[sym]; if (!d2 || d2.H.length < (cfg.lookbackDias + 2) * 24 * 0.8) continue;
    const past = d2.H.slice(Math.max(0, d2.H.length - cfg.lookbackDias * 24));
    const pw = [];
    // pares alineados con BTC (se descarga si falta)
    if (!datos['BTCUSDT']) { setStatus('descargando BTCUSDT…'); datos['BTCUSDT'] = { H: await fetchRange('BTCUSDT', base - (cfg.lookbackDias) * DAY, base), F: [] }; }
    const map2 = new Map(); const BH = datos['BTCUSDT'].H;
    for (let i = 1; i < BH.length; i++) map2.set(BH[i].t, Math.log(BH[i].c / BH[i - 1].c));
    for (let i = 1; i < past.length; i++) { const r = map2.get(past[i].t); if (r !== undefined) pw.push([Math.log(past[i].c / past[i - 1].c), r]); }
    if (pw.length < 200) continue;
    const bt = estimateBeta(pw);
    const P0 = past[past.length - 1].c;
    const atrN = atr14(past);
    // puerta de volatilidad: ATR actual vs media ATR de 30 días
    const atrArr = [];
    for (let i = 1; i < past.length; i++) { const tr = Math.max(past[i].h - past[i].l, Math.abs(past[i].h - past[i - 1].c), Math.abs(past[i].l - past[i - 1].c)); atrArr.push(tr); }
    const ult720 = atrArr.slice(-720);
    const atrMedia = ult720.reduce((s, v) => s + v, 0) / Math.max(1, ult720.length);
    if (!(atrN > atrMedia)) { console.log(`${sym}: puerta de volatilidad NO pasa (ATR ${nf(atrN, 2)} vs media ${nf(atrMedia,2)}) — no abre`); continue; }
    const reg = trendStat(past, 7);
    const proj = project(P0, pw, { beta: bt.beta, days: cfg.horizonteDias, paths: 800, seed: 20261213, volDays: 7, volScale: true });
    const rec = recommend(proj, { margin: cfg.margen, levCap: cfg.apalancamiento, atr: atrN, atrMul: cfg.atrMul, regFilter: 'none', autoN: true, N: 20 });
    if (rec.probs.stays < 0.55) { console.log(`${sym}: P(se mantiene) ${nf(rec.probs.stays * 100, 0)}% — débil, no abre`); continue; }
    const f0 = lbIdx(d2.F.map(f => f.t), base - 7 * DAY), f1 = d2.F.length;
    const fW = d2.F.slice(f0, f1);
    const simC = d2.H.slice(lbIdx(d2.H.map(c => c.t), base), d2.H.length);
    const sim = simulate(simC, { lo: rec.lo, hi: rec.hi, N: rec.N, mode: rec.mode, leverage: rec.leverage, margin: cfg.margen, sizing: 'binance', closeOnExit: true, maker: cfg.comisionMaker / 100, taker: cfg.comisionTaker / 100, mmr: cfg.mmr / 100, itv: '1h', horDias: cfg.horizonteDias, fund: fW, sl: cfg.slPct / 100, tp: 0 });
    if (sim.error) continue;
    if (sim.cerrada) { console.log(`${sym}: la recomendación se habría cerrado ya en paper — no abre`); continue; }
    const op = { sym, mode: rec.mode, tApertura: base, P0: +P0.toFixed(4), lo: rec.lo, hi: rec.hi, N: rec.N, lev: rec.leverage, sl: cfg.slPct, horizonteDias: cfg.horizonteDias,
      tFin: base + cfg.horizonteDias * DAY, staysP: +(rec.probs.stays * 100).toFixed(0), probUp: +(rec.probUp * 100).toFixed(0), beta: +bt.beta.toFixed(2), regime: reg.dir };
    aunAbiertas.push(op);
    console.log(`🟢 abierta ${sym}: ${rec.mode} ${rec.leverage}x, rango ${nf(rec.lo,1)}–${nf(rec.hi,1)}, ${rec.N} grids, P(se mantiene) ${nf(rec.probs.stays*100,0)}%`);
  }
  estado.abiertas = aunAbiertas;
  estado.actualizado = new Date().toISOString();

  // guardar
  fs.mkdirSync(path.join(ROOT, 'estado'), { recursive: true });
  fs.writeFileSync(estPath, JSON.stringify(estado, null, 2));
  // cerradas.csv
  const head = 'sym,apertura,cierre,dias,P0,lo,hi,N,lev,fin,pnl_usdt,pnl_pct,resultado,peor_patrimonio_pct';
  const csv = [head].concat(estado.cerradas.map(c => [c.sym, new Date(c.tApertura).toISOString(), new Date(c.tCierre).toISOString(), c.dias, c.P0, c.lo, c.hi, c.N, c.lev, c.fin, c.pnl, c.pnlPct, c.resultado, c.minEq].join(','))).join('\n');
  fs.writeFileSync(path.join(ROOT, 'estado', 'cerradas.csv'), csv);
  console.log('estado guardado: ' + estado.abiertas.length + ' abiertas, ' + estado.cerradas.length + ' cerradas');
}
function setStatus(s) { console.log('  ' + s); }
main().then(() => { console.log('✔ diario completado'); process.exit(0); }).catch(e => { console.error('ERROR:', e.message, '\n', (e.stack || '').split('\n')[1] || ''); process.exit(1); });
