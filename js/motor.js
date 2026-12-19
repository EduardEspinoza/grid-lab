'use strict';
/* Motor puro: simulate(), project(), recommend(), liqBounds, trendStat, estimateBeta, labPre y pruebas de control.
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

/* ================= motor de simulación ================= */
/* idéntico a la lógica validada en el análisis del 12/12/2026 */
function simulate(C, p) {
  if (!C || !C.length || C[0] === undefined) { const er = new Error('simulate: velas vacías (len ' + (C ? C.length : 'null') + ')'); console.error('SIM-DIAG', er.stack); throw er; }
  const M = p.margin, L = p.leverage, N = p.N, fee = p.maker, taker = p.taker, MMR = p.mmr;
  const cpd = CPD[p.itv] || 24;
  const P0 = C[0].o;
  const lo = p.lo, hi = p.hi;
  const step = (hi - lo) / N;
  const lev = Array.from({ length: N + 1 }, (_, i) => lo + i * step);
  const nBelow = lev.filter(x => x < P0).length;
  const nAbove = lev.length - nBelow;
  const q = p.sizing === 'side' ? (M * L) / (Math.max(nBelow, 1) * P0) : (p.sizing === 'binance' ? (M * L) / (2 * N * P0) : (M * L) / (N * P0));
  const ord = lev.map(x => x < P0 ? 1 : -1);
  let ni = 0; for (let i = 1; i < lev.length; i++) if (Math.abs(lev[i] - P0) < Math.abs(lev[ni] - P0)) ni = i;
  ord[ni] = 0;
  const base = p.inicialPos === 'no' ? 0 : (p.mode === 'long' ? nAbove : (p.mode === 'short' ? -nBelow : 0));
  let gpos = 0, pos = base, cash = -base * q * P0, fees = Math.abs(base) * q * P0 * taker, realized = 0, pairs = 0, fills = 0;
  const longs = [], shorts = []; let liq = -1, exIdx = -1, exUp = null, exPnl = null, touchIdx = -1, minEq = M, maxEq = M, auditMax = 0, slIdx = -1, slPnl = null, tpIdx = -1, tpPnl = null;
  const eq = [], trades = [];
  let outRun = 0; // cierres 1h consecutivos fuera del rango (para exitConfirm)
  const equity = P => M + cash + pos * q * P - fees;
  const doBuy = i => {
    const pr = lev[i]; gpos++; pos++; cash -= q * pr; fees += q * pr * fee; fills++; ord[i] = 0; if (i + 1 < lev.length) ord[i + 1] = -1;
    if (gpos > 0) longs.push(pr); else { realized += q * (shorts.pop() - pr); pairs++; } if (p.keepDetail) trades.push({ i, price: pr, side: 1 });
  };
  const doSell = i => {
    const pr = lev[i]; gpos--; pos--; cash += q * pr; fees += q * pr * fee; fills++; ord[i] = 0; if (i - 1 >= 0) ord[i - 1] = 1;
    if (gpos < 0) shorts.push(pr); else { realized += q * (pr - longs.pop()); pairs++; } if (p.keepDetail) trades.push({ i, price: pr, side: -1 });
  };
  const snap = {};
  let fi = 0, fundingPaid = 0;
  for (let idx = 0; idx < C.length; idx++) {
    const c = C[idx];
    const intMsC = INT_MS[p.itv] || 36e5;
    if (p.fund && p.fund.length) {
      // OHLC no revela la posición en settlements intravela; se aproxima al open.
      while (fi < p.fund.length && p.fund[fi].t < c.t + intMsC) {
        const F = p.fund[fi++];
        if (F.t >= c.t && pos !== 0) { const pay = pos * q * c.o * F.r; cash -= pay; fundingPaid += pay; }
      }
    }
    if (touchIdx < 0 && (c.l < lo || c.h > hi)) touchIdx = idx;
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
      if (e < minEq) minEq = e; if (e > maxEq) maxEq = e;
      if (p.audit) {
        let u = 0; for (const b2 of longs) u += (b - b2) * q; for (const s2 of shorts) u += (s2 - b) * q;
        const baseFeeInit = Math.abs(base) * q * P0 * taker;
        const basePnL = base * q * (b - P0) - baseFeeInit;
        const gridFees = fees - baseFeeInit;
        const d = Math.abs((e - M) - (realized - gridFees + u + basePnL - fundingPaid));
        if (d > auditMax) auditMax = d;
      }
      if (pos !== 0 && p.sl > 0 && e <= M * (1 - p.sl)) { slIdx = idx; slPnl = e - M - Math.abs(pos) * q * b * taker; break; }
      if (pos !== 0 && p.tp > 0 && e >= M * (1 + p.tp)) { tpIdx = idx; tpPnl = e - M - Math.abs(pos) * q * b * taker; break; }
      if (pos !== 0 && e <= Math.abs(pos) * q * b * MMR) { liq = idx; break; }
    }
    if (liq >= 0) break;
    if (slIdx >= 0 || tpIdx >= 0) break;
    if (exIdx < 0) {
      // salida por rango: exitConfirm 1 = primer cierre fuera del rango (batería v2 validada);
      // exitConfirm k = k cierres 1h consecutivos fuera (regla del perfil 7d anterior)
      const fuera = c.c < lo || c.c > hi;
      if (fuera) outRun++; else outRun = 0;
      if (fuera && outRun >= (p.exitConfirm || 1)) { exIdx = idx; exUp = c.c > hi; exPnl = equity(c.c) - M - Math.abs(pos) * q * c.c * taker; if (p.closeOnExit) break; }
    }
    if (p.keepDetail) eq.push(equity(c.c));
    for (const d of (p.snapDays || [30, 60])) { const si = Math.round(d * cpd); if (si === idx) snap[d] = liq >= 0 && liq <= idx ? -M : equity(c.c) - M; }
  }
  const getPnL = d => { const si = Math.round(d * cpd); if (liq >= 0 && liq <= si) return -M; if (slIdx >= 0 && slIdx <= si) return slPnl; if (tpIdx >= 0 && tpIdx <= si) return tpPnl; if (snap[d] !== undefined) return snap[d]; if (p.closeOnExit && exIdx >= 0 && exIdx <= si) return exPnl; return null; };
  const pnlAt = {}; for (const d of (p.snapDays || [30, 60])) pnlAt[d] = getPnL(d);
  const lastI = Math.min(C.length - 1, liq >= 0 ? liq : C.length - 1);
  const pnlEnd = liq >= 0 ? -M : (slIdx >= 0 ? slPnl : (tpIdx >= 0 ? tpPnl : (p.closeOnExit && exIdx >= 0 ? exPnl : equity(C[lastI].c) - M - Math.abs(pos) * q * C[lastI].c * taker)));
  // estimación estática de liquidación (todas las órdenes del lado llenas)
  const buys = lev.filter(x => x < P0), sells = lev.filter(x => x > P0);
  const qb = p.sizing === 'side' ? (M * L) / (Math.max(nBelow, 1) * P0) : (p.sizing === 'binance' ? (M * L) / (2 * N * P0) : (M * L) / (N * P0));
  const sumB = buys.reduce((s, x) => s + x, 0), sumS = sells.reduce((s, x) => s + x, 0);
  let lb, avgB, fb;
  if (p.mode === 'long') { lb = qb * N; avgB = (nAbove * P0 + sumB) / N; fb = Math.abs(base) * q * P0 * taker + qb * sumB * fee; }
  else { lb = qb * buys.length; avgB = sumB / Math.max(buys.length, 1); fb = qb * sumB * fee; }
  let ls, avgS, fs;
  if (p.mode === 'short') { ls = qb * N; avgS = (nBelow * P0 + sumS) / N; fs = Math.abs(base) * q * P0 * taker + qb * sumS * fee; }
  else { ls = qb * sells.length; avgS = sumS / Math.max(sells.length, 1); fs = qb * sumS * fee; }
  const liqLong = lb > 0 ? +((lb * avgB - M + fb) / (lb * (1 - MMR))).toFixed(1) : null;
  const liqShort = ls > 0 ? +((ls * avgS + M - fs) / (ls * (1 + MMR))).toFixed(1) : null;
  return {
    P0, lo, hi, step, q, N: p.N, nBelow, nAbove, base, liqIdx: liq, liqDay: liq >= 0 ? +(liq / cpd).toFixed(1) : null,
    exIdx, exDay: exIdx >= 0 ? +(exIdx / cpd).toFixed(1) : null, exUp, exPnl: exPnl !== null ? +exPnl.toFixed(1) : null,
    slIdx, slDay: slIdx >= 0 ? +(slIdx / cpd).toFixed(1) : null, tpIdx, tpDay: tpIdx >= 0 ? +(tpIdx / cpd).toFixed(1) : null,
    endReason: liq >= 0 ? 'liq' : (slIdx >= 0 ? 'sl' : (tpIdx >= 0 ? 'tp' : ((p.closeOnExit && exIdx >= 0) ? 'salida' : 'horizonte'))),
    touchIdx, touchDay: touchIdx >= 0 ? +(touchIdx / cpd).toFixed(1) : null, minEq: +((minEq - M) / M * 100).toFixed(1), maxEq: +((maxEq - M) / M * 100).toFixed(1),
    pnlAt, pnl30: pnlAt[30] !== undefined ? pnlAt[30] : null, pnl60: pnlAt[60] !== undefined ? pnlAt[60] : null, pnlEnd: +pnlEnd.toFixed(1), candles: C.length,
    price30: C.length > Math.round(30 * cpd) ? +(((C[Math.round(30 * cpd)].c / P0) - 1) * 100).toFixed(1) : null,
    price60: C.length > Math.round(60 * cpd) ? +(((C[Math.round(60 * cpd)].c / P0) - 1) * 100).toFixed(1) : null,
    endPrice: C[lastI].c, realized: +realized.toFixed(2), fees: +fees.toFixed(2), fundingPaid: +fundingPaid.toFixed(2), pairs, fills,
    posEnd: +(pos * q).toFixed(2), eq, trades, auditMax, liqLong, liqShort
  };
}

function findEpisodes(D, thr, days, merge, delay) {
  const sig = [];
  for (let i = days; i < D.length; i++) if (D[i].c / D[i - days].c - 1 <= -thr / 100) sig.push(i);
  const cl = [];
  for (const i of sig) { const last = cl[cl.length - 1]; if (last && i - last.end <= merge) last.end = i; else cl.push({ start: i, end: i }); }
  return cl.map(e => ({ ...e, entry: e.end + delay })).filter(e => e.entry < D.length);
}

/* ================= proyección ================= */
function pctile(a, p) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }
function alignedRets(bnb, btc) {
  const map = new Map(); for (let i = 1; i < btc.length; i++) map.set(btc[i].t, Math.log(btc[i].c / btc[i - 1].c));
  const out = []; for (let i = 1; i < bnb.length; i++) { const r = map.get(bnb[i].t); if (r !== undefined) out.push([Math.log(bnb[i].c / bnb[i - 1].c), r]); } return out;
}
function atr14(rows) { let s = 0, n = 0; for (let i = Math.max(1, rows.length - 14); i < rows.length; i++) { const tr = Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - rows[i - 1].c), Math.abs(rows[i].l - rows[i - 1].c)); s += tr; n++; } return n ? s / n : 0; }
function trendStat(past, days) {
  const n = Math.min(past.length, Math.round(24 * days));
  if (n < 24) return { dir: 'flat', t: 0, driftPct: 0 };
  const seg = past.slice(past.length - n);
  const ys = seg.map((c, i) => Math.log(c.c));
  const mx = ys.reduce((s, _, i) => s + i, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, sse = 0;
  for (let i = 0; i < n; i++) { sxy += (i - mx) * (ys[i] - my); sxx += (i - mx) ** 2; }
  const b = sxx > 0 ? sxy / sxx : 0;
  for (let i = 0; i < n; i++) { const r = ys[i] - (my + b * (i - mx)); sse += r * r; }
  const seB = sxx > 0 ? Math.sqrt((sse / Math.max(1, n - 2)) / sxx) : 0;
  const t = seB > 0 ? b / seB : 0;
  return { dir: t >= 2 ? 'up' : (t <= -2 ? 'down' : 'flat'), t: +t.toFixed(2), b, driftPct: +((Math.exp(b * 24 * days) - 1) * 100).toFixed(1) };
}
function estimateBeta(pairs) {
  const n = pairs.length; if (n < 24) return { beta: 0, residuals: pairs.map(x => x[0]) };
  const xs = pairs.map(x => x[1]), ys = pairs.map(x => x[0]);
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const beta = sxx > 0 ? sxy / sxx : 0; const residuals = []; let sr = 0;
  for (let i = 0; i < n; i++) { const r = ys[i] - beta * xs[i]; residuals.push(r); sr += r * r; }
  return { beta, residuals, residStd: Math.sqrt(sr / Math.max(1, n - 1)) };
}
function project(P0, pairs, p) {
  const btcs = pairs.map(x => x[1]), resids = pairs.map(x => x[0] - p.beta * x[1]);
  const std = a => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };
  const rN = Math.min(pairs.length, Math.round(24 * p.volDays));
  const sB = p.volScale ? Math.min(3, Math.max(0.3, std(btcs.slice(-rN)) / (std(btcs) || 1))) : 1;
  const sR = p.volScale ? Math.min(3, Math.max(0.3, std(resids.slice(-rN)) / (std(resids) || 1))) : 1;
  const rnd = mulberry32((p.seed >>> 0) || 1);
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const intH = p.intH || 1;
  const steps = Math.max(1, Math.round(24 * p.days / intH)), S = Math.max(100, p.paths);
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
  const pMin = { p5: pctile(pMinA, .05), p10: pctile(pMinA, .1), p50: pctile(pMinA, .5) };
  const pMax = { p5: pctile(pMaxA, .05), p10: pctile(pMaxA, .1), p50: pctile(pMaxA, .5), p90: pctile(pMaxA, .9), p95: pctile(pMaxA, .95) };
  const end = { p5: pctile(pEndA, .05), p25: pctile(pEndA, .25), p50: pctile(pEndA, .5), p75: pctile(pEndA, .75), p95: pctile(pEndA, .95) };
  const probAbove = pEndA.filter(x => x > P0).length / pEndA.length;
  function probRange(lo, hi) {
    let sR = 0, dn = 0, up = 0;
    for (let i = 0; i < pMinA.length; i++) { if (pMaxA[i] > hi) up++; else if (pMinA[i] < lo) dn++; else sR++; }
    return { stays: sR / pMinA.length, down: dn / pMinA.length, up: up / pMinA.length };
  }
  return { P0, steps, S, bands, pMin, pMax, end, probAbove, probRange };
}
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
  if (p.regFilter === 'long') mode = 'long';
  else if (p.reg && p.regFilter && p.regFilter !== 'none') {
    if (p.reg.dir === 'up') mode = 'long';
    else if (p.reg.dir === 'down') mode = 'short';
    else if (p.regFilter === 'aligned-skip') return { skip: true, reg: p.reg };
  }
  let N = p.N, autoN = false;
  const nAtr = p.atrMul || 1.3;
  if (p.autoN && p.atr > 0) {
    const nMax = Math.max(5, Math.min(490, Math.floor(p.margin * (p.levCap || 12) / (p.sizing === 'binance' ? 10 : 5))));
    N = Math.max(5, Math.min(nMax, Math.round(nAtr * (hi - lo) / p.atr)));
    autoN = true;
  }
  const bounds = L => liqBounds(proj.P0, lo, hi, N, L, p.sizing, p.margin, p.maker, p.taker, p.mmr, mode);
  let levL = 1, levS = 1;
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { if (bounds(L).liqLong <= proj.pMin.p5) { levL = L; break; } }
  for (let L = Math.max(1, Math.floor(p.levCap)); L >= 1; L--) { if (bounds(L).liqShort >= proj.pMax.p95) { levS = L; break; } }
  let leverage = mode === 'long' ? levL : mode === 'short' ? levS : Math.min(levL, levS);
  if (p.levMode === 'fixed') leverage = Math.max(1, p.levCap);
  let conf = null;
  if (p.levMode === 'conf') {
    const staysScore = Math.max(0, Math.min(1, (probs.stays - 0.55) / 0.4));
    const dirScore = p.reg ? Math.max(0, Math.min(1, (Math.abs(p.reg.t) - 2) / 4)) : Math.max(0, Math.min(1, (Math.abs(proj.probAbove - 0.5) - 0.05) / 0.25));
    conf = 0.6 * staysScore + 0.4 * dirScore;
    leverage = Math.max(2, Math.min(leverage, Math.round(2 + conf * (p.levCap - 2))));
  }
  const sigR = v => { const a = Math.abs(v); const d = a >= 100 ? 1 : (a >= 1 ? 2 : (a >= 0.1 ? 4 : 6)); return +v.toFixed(d); };
  return { lo: sigR(lo), hi: sigR(hi), mode, leverage, conf, N, autoN, probs, probUp: proj.probAbove, levL, levS, reg: p.reg || null };
}

/* ================= pruebas de control ================= */
function synthOsc(n = 1501) {
  const out = []; let t = Date.UTC(2026, 0, 1);
  for (let i = 0; i < n; i++) {
    const p = 452 + 12 * Math.sin(i / 5); const o = 452 + 12 * Math.sin((i - 1) / 5);
    out.push({ t: t + i * 36e5, o, c: p, h: Math.max(o, p) + 0.2, l: Math.min(o, p) - 0.2 });
  } return out;
}
function synthWalk(n = 1500, seed = 7) {
  const rnd = mulberry32(seed);
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const out = []; let t = Date.UTC(2026, 0, 1), p = 452;
  for (let i = 0; i < n; i++) {
    const o = p; p = p * (1 + g() * 0.004); const w = Math.abs(g()) * 0.0015 * p;
    out.push({ t: t + i * 36e5, o, c: p, h: Math.max(o, p) + w, l: Math.min(o, p) - w });
  } return out;
}
function synthCrash() {
  const out = []; let t = Date.UTC(2026, 0, 1), p = 452;
  for (let i = 0; i < 1400; i++) {
    const o = p;
    if (i < 200) p = p * (1 + 0.002 * Math.sin(i / 4));
    else if (i < 320) p = p * (1 - 0.0075);
    else p = p * (1 + 0.0004 * Math.sin(i / 6));
    const w = Math.abs(0.0015 * p);
    out.push({ t: t + i * 36e5, o, c: p, h: Math.max(o, p) + w, l: Math.min(o, p) - w });
  } return out;
}

function baseTestP(over = {}) {
  return {
    lo: 405, hi: 520, N: 23, mode: 'neutral', leverage: 3, margin: 200, sizing: 'equal',
    closeOnExit: false, maker: 0.0002, taker: 0.0005, mmr: 0.005, itv: '1h', snapDays: [30, 60], keepDetail: false, audit: false, inicialPos: 'si', ...over
  };
}

function runControlTests() {
  const out = [];
  const add = (name, ok, detail) => out.push({ name, ok, detail });
  // 1. oscilación
  const osc = synthOsc();
  const r1 = simulate(osc, baseTestP({ keepDetail: true }));
  add('Oscilación: el grid neutro a 3x gana', r1.pnl30 > 0 && r1.pnl60 > 0 && r1.pairs > 0 && r1.liqDay === null,
    `P&L 30d ${nf(r1.pnl30, 1)} · 60d ${nf(r1.pnl60, 1)} · ${r1.pairs} pares · liquidación: ${r1.liqDay === null ? 'no' : 'SÍ (⚠)'}`);
  // 2. contabilidad
  const walk = synthWalk();
  const r2 = simulate(walk, baseTestP({ audit: true, keepDetail: true }));
  add('Contabilidad: patrimonio = P&L realizado + abierto + base', r2.auditMax < 1e-6, `desviación máxima ${r2.auditMax.toExponential(2)}`);
  // 3. crash: 3x sobrevive, 12x no
  const cr = synthCrash();
  const r3a = simulate(cr, baseTestP({ leverage: 3, lo: 405, hi: 520 }));
  const r3b = simulate(cr, baseTestP({ leverage: 12, lo: 405, hi: 520 }));
  add('Crash sintético: 3x sobrevive', r3a.liqDay === null, `sin liquidación · peor patrimonio ${nf(r3a.minEq, 0)}%`);
  add('Crash sintético: 12x se liquida', r3b.liqDay !== null && r3b.liqDay < 15, `liquidación el día ${r3b.liqDay ?? '—'}`);
  // 4. determinismo
  const r4a = simulate(walk, baseTestP({ leverage: 5 })), r4b = simulate(walk, baseTestP({ leverage: 5 }));
  add('Determinismo: mismas entradas → mismo resultado', JSON.stringify({ ...r4a, eq: 0, trades: 0 }) === JSON.stringify({ ...r4b, eq: 0, trades: 0 }),
    `P&L final idéntico: ${nf(r4a.pnlEnd, 4)} = ${nf(r4b.pnlEnd, 4)}`);
  // 5. largo = neutro + base (con valores exactos, sin redondeo)
  const rl = simulate(osc, baseTestP({ mode: 'long', keepDetail: true })), rn = simulate(osc, baseTestP({ mode: 'neutral', keepDetail: true }));
  const P0t = osc[0].o, Pend = osc[osc.length - 1].c;
  const difReal = rl.eq[rl.eq.length - 1] - rn.eq[rn.eq.length - 1];
  const esperado = rl.base * rn.q * (Pend - P0t) - rl.base * rn.q * P0t * 0.0005;
  add('Modo largo = grid neutro + posición base', Math.abs(difReal - esperado) < 1e-6,
    `diferencia ${nf(difReal - esperado, 10)} (tolerancia 1e-6)`);
  // 6. corto = neutro + base corta
  const rs = simulate(osc, baseTestP({ mode: 'short', keepDetail: true }));
  const difS = rs.eq[rs.eq.length - 1] - rn.eq[rn.eq.length - 1];
  const esperadoS = rs.base * rn.q * (Pend - P0t) - Math.abs(rs.base) * rn.q * P0t * 0.0005;
  add('Modo corto = grid neutro + posición base corta', Math.abs(difS - esperadoS) < 1e-6,
    `diferencia ${nf(difS - esperadoS, 10)} (tolerancia 1e-6)`);
  // 7. proyección determinista
  const prj1 = project(452, alignedRets(synthWalk(800, 3), synthWalk(800, 4)), { beta: 1, days: 4, paths: 500, seed: 7, volDays: 7, volScale: true });
  const prj2 = project(452, alignedRets(synthWalk(800, 3), synthWalk(800, 4)), { beta: 1, days: 4, paths: 500, seed: 7, volDays: 7, volScale: true });
  add('Proyección determinista (misma semilla → mismas bandas)', JSON.stringify(prj1.bands) === JSON.stringify(prj2.bands), 'bandas idénticas con semilla fija');
  // 8. posición inicial opcional
  const rCon = simulate(osc, baseTestP({ mode: 'long', inicialPos: 'si', keepDetail: true }));
  const rSin = simulate(osc, baseTestP({ mode: 'long', inicialPos: 'no', keepDetail: true }));
  add('Posición inicial: opción no elimina la exposición base', rCon.base > 0 && rSin.base === 0 && rCon.pnlEnd !== rSin.pnlEnd,
    `con posición base ${rCon.base} · sin posición base ${rSin.base} · P&L ${nf(rCon.pnlEnd, 2)} vs ${nf(rSin.pnlEnd, 2)} USDT`);
  // 9. recorrido simple: beneficio exacto = pares × paso × q
  const simple = [{ t: 0, o: 452, c: 434.5, h: 452.5, l: 434 }, { t: 1, o: 434.5, c: 451.5, h: 452, l: 434 }];
  const rt = simulate(simple, baseTestP({ N: 23 }));
  add('Mecánica: compras/ventas en los niveles cruzados, beneficio = pares × paso × q', Math.abs(rt.realized - rt.pairs * rt.q * 5) < 0.006 && rt.pairs === 3,
    `pares ${rt.pairs} · beneficio ${nf(rt.realized, 4)} ≈ ${rt.pairs}×${nf(rt.q * 5, 4)} USDT (3 compras al caer: 445/440/435, 3 ventas al subir; dif. por redondeo a 2 decimales)`);
  return out;
}
$('runTests').addEventListener('click', () => {
  const rows = runControlTests();
  $('testOut').innerHTML = `<table><thead><tr><th>Prueba</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td>${r.name}</td><td class="${r.ok ? 'pos' : 'neg'}">${r.ok ? '✔ correcta' : '✘ falla'}</td><td class="muted" style="text-align:left">${r.detail}</td></tr>`).join('') +
    `</tbody></table><div class="small" style="margin-top:8px">Si todas pasan, el motor reproduce la lógica validada del 12/12/2026. El código está a la vista (Ctrl+U): solo JavaScript, sin IA.</div>`;
});

function lbIdx(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; }

function labPre(H, B, F) {
  if (!H || !H.length || !H[0] || H[0].h === undefined) { const er = new Error('labPre: velas H inválidas (len ' + (H ? H.length : 'null') + ')'); console.error('LABPRE-DIAG', er.stack); throw er; }
  if (!B || B.length < 2) { const er = new Error('labPre: velas B insuficientes (' + (B ? ('len ' + B.length + ' | primera: ' + JSON.stringify(B[0])) : 'null') + ')'); console.error('LABPRE-DIAG', er.stack); throw er; }
  const atr = new Float64Array(H.length); atr[0] = H[0].h - H[0].l;
  for (let i = 1; i < H.length; i++) { const tr = Math.max(H[i].h - H[i].l, Math.abs(H[i].h - H[i - 1].c), Math.abs(H[i].l - H[i - 1].c)); atr[i] = (atr[i - 1] * 13 + tr) / 14; }
  const atrMean30 = new Float64Array(H.length); let s = 0;
  for (let i = 0; i < H.length; i++) { s += atr[i]; if (i >= 720) s -= atr[i - 720]; atrMean30[i] = s / Math.min(i + 1, 720); }
  const map = new Map(); for (let i = 1; i < B.length; i++) map.set(B[i].t, Math.log(B[i].c / B[i - 1].c));
  const pairs = [], pairT = [];
  for (let i = 1; i < H.length; i++) { const r = map.get(H[i].t); if (r !== undefined) { pairs.push([Math.log(H[i].c / H[i - 1].c), r]); pairT.push(H[i].t); } }
  const dayMin = [], dayMax = [], dayRet = [], dayT = [];
  for (let i = 168; i < H.length; i += 24) {
    const a = H[i - 168].c; let mn = Infinity, mx = -Infinity;
    for (let j = i - 167; j <= i; j++) { const r2 = H[j].c / a - 1; if (r2 < mn) mn = r2; if (r2 > mx) mx = r2; }
    dayMin.push(mn); dayMax.push(mx); dayRet.push(H[i].c / a - 1); dayT.push(H[i].t);
  }
  return { atr, atrMean30, pairs, pairT, dayMin, dayMax, dayRet, dayT, bnbT: H.map(c => c.t), fundT: F.map(f => f.t), fund: F };
}
function labPrecompute() { Object.assign(LAB, labPre(LAB.bnb, LAB.btc, LAB.fund)); }
