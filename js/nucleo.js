'use strict';
/* Utilidades, estado global, API Binance con reintentos, datos demo y lectura de parámetros comunes.
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

'use strict';
/* ================= utilidades ================= */
const $ = id => document.getElementById(id);
const DAY = 86400000;
const INT_MS = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
const CPD = { '15m': 96, '1h': 24, '4h': 6, '1d': 1 };
const pr = v => nf(v * 100, 0) + '%';
const dmy = t => { const d = new Date(t); return String(d.getUTCDate()).padStart(2, '0') + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + d.getUTCFullYear(); };
const dmyHM = t => dmy(t) + ' ' + String(new Date(t).getUTCHours()).padStart(2, '0') + ':' + String(new Date(t).getUTCMinutes()).padStart(2, '0');
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const fmtU = v => nf(v, 2) + ' USDT';
const iso = t => new Date(t).toISOString().slice(0, 10);
const isoDT = t => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const med = a => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const pctCls = v => v > 0.001 ? 'pos' : (v < -0.001 ? 'neg' : 'muted');
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }; }
const THEME = { mut: '#5b6675', grid: 'rgba(0,0,0,.07)', grid2: 'rgba(0,0,0,.045)', legendTx: '#333c4c', hline: 'rgba(0,0,0,.35)' };
function setStatus(html) { $('status').innerHTML = html; }
function showError(msg) { setStatus('<span class="neg">⚠ ' + msg + '</span>'); }

/* ================= datos ================= */
const state = { demo: false, base: 'https://fapi.binance.com', daily: null, dailySym: '', hourly: new Map() };
let gridConfigPromise = null;

async function loadGridConfig() {
  if (gridConfigPromise) return gridConfigPromise;
  gridConfigPromise = (async () => {
    if (state.demo) return null;
    try {
      const r = await fetch('config.json', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' al cargar config.json');
      return await r.json();
    } catch (e) {
      showError('No se pudo cargar config.json: ' + e.message);
      return null;
    }
  })();
  return gridConfigPromise;
}

async function api(path, tries = 3) {
  for (let k = 0; k < tries; k++) {
    let r;
    try { r = await fetch(state.base + path); }
    catch (e) { if (k === tries - 1) throw new Error('sin conexión: ' + e.message); await sleep(1200); continue; }
    if (r.ok) return r.json();
    if (r.status === 429 || r.status === 418) { await sleep(1500 * (k + 1)); continue; }
    const txt = await r.text().catch(() => '');
    throw new Error('HTTP ' + r.status + (txt ? (' ' + txt.slice(0, 120)) : ''));
  }
  throw new Error('agotados los reintentos (429)');
}
function demoSlice(itv, startMs, endMs) {
  const H = state.demoH || (state.demoH = demoHourly());
  let src = H;
  if (itv !== '1h') {
    const k = Math.round(INT_MS[itv] / 36e5), out = [];
    for (let i = 0; i + k <= H.length; i += k) {
      const s = H.slice(i, i + k);
      out.push({ t: s[0].t, o: s[0].o, h: Math.max(...s.map(x => x.h)), l: Math.min(...s.map(x => x.l)), c: s[s.length - 1].c });
    }
    src = out;
  }
  return src.filter(x => x.t >= startMs && x.t <= endMs);
}
async function fetchRange(sym, itv, startMs, endMs, maxCandles = 20000) {
  if (state.demo) return demoSlice(itv, startMs, endMs);
  const key = sym + '|' + itv + '|' + startMs;
  if (state.hourly.has(key)) return state.hourly.get(key);
  const intMs = INT_MS[itv];
  let out = [], cur = startMs;
  while (cur <= endMs && out.length < maxCandles) {
    const a = await api('/fapi/v1/klines?symbol=' + sym + '&interval=' + itv + '&startTime=' + cur + '&limit=1500');
    if (!Array.isArray(a) || !a.length) break;
    let cut = false;
    for (const k of a) { if (k[0] > endMs || out.length >= maxCandles) { cut = true; break; } out.push({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }); }
    if (cut) break;
    const last = a[a.length - 1][0];
    if (a.length < 1500) break;
    cur = last + intMs;
  }
  state.hourly.set(key, out);
  return out;
}
async function loadDaily(sym) {
  if (state.daily && state.dailySym === sym) return state.daily;
  if (state.demo) { [state.daily, state.dailySym] = demoDaily(); return state.daily; }
  let cached = null;
  try { const raw = localStorage.getItem('gl:daily|' + sym); if (raw) { const o = JSON.parse(raw); if (Date.now() - o.ts < 6 * 3600e3) cached = o.rows; } } catch (e) { }
  if (cached && cached.length) { state.daily = cached; state.dailySym = sym; return cached; }
  let rows = [], cur = Date.UTC(2020, 0, 1);
  let n = 0;
  while (n < 8) {
    n++;
    setStatus('Cargando velas diarias… ' + rows.length);
    const a = await api('/fapi/v1/klines?symbol=' + sym + '&interval=1d&startTime=' + cur + '&limit=1000');
    if (!Array.isArray(a) || !a.length) break;
    for (const k of a) rows.push({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] });
    if (a.length < 1000) break;
    cur = a[a.length - 1][0] + DAY;
  }
  if (!rows.length) throw new Error('sin datos diarios para ' + sym);
  try { localStorage.setItem('gl:daily|' + sym, JSON.stringify({ ts: Date.now(), rows })); } catch (e) { }
  state.daily = rows; state.dailySym = sym;
  return rows;
}

/* --------- datos demo (sintéticos, semilla fija) --------- */
function demoHourly() {
  const rnd = mulberry32(20261213);
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const N = 21600, out = []; let t = Date.now() - N * 36e5; t -= t % 36e5; let p = 300;
  const crashes = [[6000, 36, -0.007], [12000, 30, -0.008], [18000, 40, -0.006]];
  for (let i = 0; i < N; i++) {
    const o = p;
    let r = 0.00012 + g() * 0.0032;
    for (const [s, len, d] of crashes) if (i >= s && i < s + len) r = d + g() * 0.004;
    p = Math.max(1, p * (1 + r));
    const wick = Math.abs(g()) * 0.0025 * p;
    out.push({ t: t + i * 36e5, o, h: Math.max(o, p) + wick, l: Math.min(o, p) - wick, c: p });
  }
  return out;
}
function demoDaily() {
  const H = state.demoH || (state.demoH = demoHourly()), rows = [];
  for (let i = 0; i < H.length; i += 24) {
    const s = H.slice(i, i + 24);
    rows.push({ t: s[0].t, o: s[0].o, h: Math.max(...s.map(x => x.h)), l: Math.min(...s.map(x => x.l)), c: s[s.length - 1].c });
  }
  return [rows, 'DEMO'];
}

/* ================= parámetros ================= */
function readParams() {
  const itv = $('p_itv').value, rmode = $('p_rmode').value;
  return {
    itv, rmode,
    lo: +$('p_lo').value, hi: +$('p_hi').value,
    loPct: +$('p_lopct').value, hiPct: +$('p_hipct').value,
    N: Math.max(2, Math.round(+$('p_n').value || 23)),
    mode: $('p_mode').value,
    leverage: Math.max(1, +$('p_lev').value || 3),
    margin: Math.max(1, +$('p_margin').value || 200),
    sizing: $('p_sizing').value,
    closeOnExit: $('p_close').checked,
    maker: (+$('p_maker').value || 0) / 100,
    taker: (+$('p_taker').value || 0) / 100,
    mmr: (+$('p_mmr').value || 0.5) / 100,
    sl: Math.max(0, Math.min(95, (+$('p_sl').value || 0)) / 100),
    tp: Math.max(0, Math.min(500, (+$('p_tp').value || 0)) / 100)
  };
}
function readBase() {
  if (state.demo) return null;
  const sel = $('baseSel').value;
  state.base = sel === 'custom' ? ($('baseUrl').value.trim() || 'https://fapi.binance.com') : sel;
  return state.base;
}
$('baseSel').addEventListener('change', () => { $('baseUrl').style.display = $('baseSel').value === 'custom' ? '' : 'none'; });
$('p_rmode').addEventListener('change', () => {
  const pct = $('p_rmode').value === 'pct';
  document.querySelectorAll('.absf').forEach(e => e.style.display = pct ? 'none' : '');
  document.querySelectorAll('.pctf').forEach(e => e.style.display = pct ? '' : 'none');
});
function simParams(P, loAbs, hiAbs, opt = {}) {
  return {
    lo: loAbs, hi: hiAbs, N: P.N, mode: P.mode, leverage: P.leverage, margin: P.margin,
    sizing: P.sizing, closeOnExit: P.closeOnExit, maker: P.maker, taker: P.taker, mmr: P.mmr,
    inicialPos: P.inicialPos || 'si',
    itv: P.itv, snapDays: opt.snapDays || [30, 60], keepDetail: !!opt.keepDetail, audit: !!opt.audit, fund: opt.fund || null, sl: P.sl || 0, tp: P.tp || 0
  };
}

function projParams() {
  return {
    itv: $('p_itv').value,
    intH: $('p_itv').value === '15m' ? 0.25 : ($('p_itv').value === '4h' ? 4 : 1),
    days: Math.max(1, Math.min(30, Math.round(+$('p_days').value || 4))),
    look: Math.max(14, Math.round(+$('p_look').value || 60)),
    volDays: Math.max(1, Math.round(+$('p_voldays').value || 7)),
    paths: Math.max(100, Math.min(5000, Math.round(+$('r_paths').value || 2000))),
    seed: Math.round(+$('p_seed').value || 20261213) || 1,
    volScale: $('p_volscale').checked,
    autoN: $('p_auton').checked,
    levMode: $('p_levmode').value,
    regFilter: $('p_reg').value,
    atrmul: +$('p_atrmul').value || 1.3,
    levCap: Math.max(1, Math.min(50, Math.round(+$('r_levcap').value || 12))),
  };
}
function retroParams() {
  const itv = $('r_itv').value; return {
    itv,
    intH: itv === '15m' ? 0.25 : (itv === '4h' ? 4 : 1),
    days: Math.max(1, Math.min(30, Math.round(+$('r_days').value || 4))),
    look: Math.max(7, Math.round(+$('r_look').value || 60)),
    volDays: Math.max(1, Math.round(+$('r_voldays').value || 7)),
    paths: Math.max(100, Math.min(5000, Math.round(+$('r_paths2').value || 2000))),
    seed: Math.round(+$('r_seed2').value || 20261213) || 1,
    volScale: $('r_volscale2').checked,
    autoN: $('r_auton').checked,
    levMode: $('r_levmode').value,
    regFilter: $('r_reg').value,
    atrmul: +$('r_atrmul').value || 1.3,
    levCap: Math.max(1, Math.min(50, Math.round(+$('r_levcap2').value || 12))),
    margin: Math.max(1, +$('r_margin').value || 200),
    Nfix: Math.max(2, Math.round(+$('r_nfix').value || 23)),
    sizing: $('r_sizing').value,
    maker: (+$('r_maker2').value || 0.018) / 100,
    taker: (+$('r_taker2').value || 0.045) / 100,
    mmr: (+$('r_mmr2').value || 0.5) / 100,
    close: $('r_close2').checked,
    sl: Math.max(0, Math.min(95, (+$('r_sl').value || 0)) / 100),
    tp: Math.max(0, Math.min(500, (+$('r_tp').value || 0)) / 100)
  };
} async function ensureBig(sym, itv, fromMs) {
  const key = 'big|' + sym + '|' + itv + '|' + fromMs;
  if (state.hourly.has(key)) return state.hourly.get(key);
  const C = await fetchRange(sym, itv, fromMs, Date.now(), 120000);
  state.hourly.set(key, C); return C;
}
async function fetchFunding(sym, startMs, endMs) {
  if (state.demo) return [];
  const key = 'fund|' + sym + '|' + startMs;
  if (state.hourly.has(key)) return state.hourly.get(key);
  let out = [], cur = startMs;
  while (cur <= endMs) {
    const a = await api('/fapi/v1/fundingRate?symbol=' + sym + '&startTime=' + cur + '&limit=1000');
    if (!Array.isArray(a) || !a.length) break;
    let cut = false;
    for (const f of a) { const tt = +f.fundingTime; if (tt > endMs) { cut = true; break; } out.push({ t: tt, r: +f.fundingRate }); }
    if (cut) break;
    const last = +a[a.length - 1].fundingTime;
    if (a.length < 1000) break;
    cur = last + 1;
  }
  state.hourly.set(key, out); return out;
}
function sliceByTime(C, t0, t1) {
  let lo = 0, hi = C.length; while (lo < hi) { const m = (lo + hi) >> 1; if (C[m].t < t0) lo = m + 1; else hi = m; } const i0 = lo;
  lo = i0; hi = C.length; while (lo < hi) { const m = (lo + hi) >> 1; if (C[m].t <= t1) lo = m + 1; else hi = m; } return C.slice(i0, lo);
}
