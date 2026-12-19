'use strict';
/* 500 fechas/horas aleatorias de la última década. En cada una se corre la batería completa
   de escenarios — grid (6 variantes) y direccional con cierres en horas o semanas (10),
   incluidos los escenarios CONTRARIOS al movimiento reciente. Cada estrategia tiene
   apertura y cierre mecánicos explícitos. Salida: CSV con estado de mercado + resultado
   de cada estrategia por entrada. Split: descubrimiento (< 2025-12-01) / validación (≥). */
const fs = require('fs'), path = require('path');
const { simulate, atr14, trendStat } = require('../analizar.js');
const DAY = 86400000;
const cfg = require('../config.json');
const CUTOFF = Date.parse('2025-12-01T00:00:00Z');
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 14, t >>> 0) >>> 0; return t / 4294967296; }; }

/* operación direccional: entrada y cierre a mercado (taker), tras `horas` velas
   o al tocar el stop (±stopPct del notional). Devuelve PnL neto de comisiones. */
function direccional(C, lado, horas, stopPct, feeRate) {
  const P0 = C[0].o;
  let cierre = Math.min(C.length - 1, horas), precio = null, razon = 'tiempo';
  for (let i = 0; i <= cierre; i++) {
    const c = C[i];
    if (lado === 'long' && c.l <= P0 * (1 - stopPct)) { cierre = i; precio = P0 * (1 - stopPct); razon = 'stop'; break; }
    if (lado === 'short' && c.h >= P0 * (1 + stopPct)) { cierre = i; precio = P0 * (1 + stopPct); razon = 'stop'; break; }
  }
  if (precio === null) precio = C[cierre].c;
  const pnlBruto = (lado === 'long' ? 1 : -1) * (precio - P0) / P0 * 100;
  const comisiones = feeRate * (1 + precio / P0) * 100;
  const pnl = pnlBruto - comisiones;
  return { pnl, razon };
}

(async () => {
  // universo: monedas con ≥ 730 días de historial (de cache-decada.json si existe, si no cache-larga)
  const candidatos = [];
  try {
    const decada = JSON.parse(fs.readFileSync(path.join(__dirname, 'cache-decada.json'), 'utf8'));
    for (const [sym, d] of Object.entries(decada.activos)) candidatos.push({ sym, fichero: null, H: d.H.map(r => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c })) });
  } catch (e) { }
  for (const f of fs.readdirSync(path.join(__dirname, 'cache-larga')).filter(f => f.endsWith('.json') && f !== 'lista.json')) {
    const sym = f.replace('.json', '');
    if (!candidatos.some(c => c.sym === sym)) candidatos.push({ sym, fichero: path.join(__dirname, 'cache-larga', f) });
  }
  const BTC = (() => { const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'cache-decada.json'), 'utf8')).activos.BTCUSDT; return d.H.map(r => ({ t: r.t, c: r.c })); })();
  const universo = [];
  for (const c of candidatos) {
    if (!c.H) c.H = JSON.parse(fs.readFileSync(c.fichero, 'utf8')).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
    if (c.H.length >= 730 * 24) universo.push({ sym: c.sym, H: c.H });
  }
  console.log(`universo: ${universo.length} monedas con ≥ 2 años de historial`);
  // 500 entradas aleatorias (semilla fija, reproducible)
  const rnd = mulberry32(20261219);
  const entradas = [];
  for (let k = 0; k < 500; k++) {
    const mon = universo[Math.floor(rnd() * universo.length)];
    const inicio = Math.floor(mon.H.length * 0.35); // deja lookback 210d para features y rango
    const fin = mon.H.length - 10 * 24 - 1;
    const i0 = inicio + Math.floor(rnd() * (fin - inicio));
    entradas.push({ mon, i0 });
  }
  const salida = fs.createWriteStream(path.join(__dirname, 'escenarios-filas.csv'));
  salida.write('sym,entrada_utc,hora_utc,dia_semana,mes,tendencia7d,btc_sma50,btc_ret7d,btc_ret30d,rsi14,ret24h,ret7d,atr_ratio,staysp,estrategia,pnl_pct_notional,razon_cierre\n');
  let filas = 0, disc = 0, val = 0;
  for (const { mon, i0 } of entradas) {
    const H = mon.H;
    const past = H.slice(Math.max(0, i0 - 180 * 24), i0);
    const P0 = H[i0].o;
    const dUTC = new Date(H[i0].t);
    // features de estado
    const atr = atr14(past);
    const atrRatio = atrD(H, i0) / Math.max(atrMedia30(H, i0), 1e-12);
    const reg = trendStat(past, 7);
    const ret24 = (H[i0].c / H[i0 - 24].c - 1) * 100;
    const ret7 = (H[i0].c / H[i0 - 7 * 24].c - 1) * 100;
    const iB = BTC.findIndex(c => c.t >= H[i0].t);
    const btc7 = iB > 7 * 24 ? (BTC[iB].c / BTC[iB - 7 * 24].c - 1) * 100 : NaN;
    const btc30 = iB > 30 * 24 ? (BTC[iB].c / BTC[iB - 30 * 24].c - 1) * 100 : NaN;
    const sma = iB > 50 * 24 ? (BTC[iB].c > BTC.slice(iB - 50 * 24, iB + 1).reduce((a, c) => a + c.c, 0) / (50 * 24 + 1) ? 'sobre' : 'bajo') : '';
    const rsi = rsiDiario(H, Math.floor(i0 / 24));
    // rango del grid como el diario (trailing 180d del horizonte)
    const movs = {};
    for (const hor of [5, 10]) {
      const mn = [], mx = [];
      for (let i = hor * 24; i < i0; i += 24) { const base = H[i - hor * 24].c; let a = Infinity, b = -Infinity; for (let k = i - hor * 24 + 1; k <= i; k++) { const r = H[k].c / base - 1; if (r < a) a = r; if (r > b) b = r; } mn.push(a); mx.push(b); }
      movs[hor] = { mn, mx };
    }
    const wMin5 = movs[5].mn.slice(Math.max(0, movs[5].mn.length - 173), movs[5].mn.length - 5);
    const wMax5 = movs[5].mx.slice(Math.max(0, movs[5].mx.length - 173), movs[5].mx.length - 5);
    const lo5 = P0 * (1 + q(wMin5, .10)), hi5 = P0 * (1 + q(wMax5, .90));
    const wMin10 = movs[10].mn.slice(Math.max(0, movs[10].mn.length - 173), movs[10].mn.length - 10);
    const wMax10 = movs[10].mx.slice(Math.max(0, movs[10].mx.length - 173), movs[10].mx.length - 10);
    const lo10 = P0 * (1 + q(wMin10, .10)), hi10 = P0 * (1 + q(wMax10, .90));
    const N5 = Math.max(5, Math.min(490, Math.round(0.6 * (hi5 - lo5) / Math.max(atr, 1e-9))));
    const N10 = Math.max(5, Math.min(490, Math.round(0.6 * (hi10 - lo10) / Math.max(atr, 1e-9))));
    const mg5 = Math.ceil(5 * 1.6 * (N5 + 1) / 2 * 1.02), mg10 = Math.ceil(5 * 1.6 * (N10 + 1) / 2 * 1.02);
    // batería: 6 grids + 10 direccionales (incluidos contrarios)
    const casos = [
      { id: 'grid-L-5d', run: () => pct(simulate(H.slice(i0, i0 + 5 * 24 + 1), grid(lo5, hi5, N5, 'long', mg5, 5)), mg5, 2) },
      { id: 'grid-S-5d', run: () => pct(simulate(H.slice(i0, i0 + 5 * 24 + 1), grid(lo5, hi5, N5, 'short', mg5, 5)), mg5, 2) },
      { id: 'grid-N-5d', run: () => pct(simulate(H.slice(i0, i0 + 5 * 24 + 1), grid(lo5, hi5, N5, 'neutral', mg5, 5)), mg5, 2) },
      { id: 'grid-L-10d', run: () => pct(simulate(H.slice(i0, i0 + 10 * 24 + 1), grid(lo10, hi10, N10, 'long', mg10, 10)), mg10, 2) },
      { id: 'grid-S-10d', run: () => pct(simulate(H.slice(i0, i0 + 10 * 24 + 1), grid(lo10, hi10, N10, 'short', mg10, 10)), mg10, 2) },
      { id: 'grid-N-10d', run: () => pct(simulate(H.slice(i0, i0 + 10 * 24 + 1), grid(lo10, hi10, N10, 'neutral', mg10, 10)), mg10, 2) },
      { id: 'momento-L-24h', run: () => ret24 > 2 ? dir(H.slice(i0, i0 + 24), 'long', 24, 0.06) : null },
      { id: 'momento-S-24h', run: () => ret24 < -2 ? dir(H.slice(i0, i0 + 24), 'short', 24, 0.06) : null },
      { id: 'momento-L-72h', run: () => ret7 > 5 ? dir(H.slice(i0, i0 + 72), 'long', 72, 0.06) : null },
      { id: 'momento-S-72h', run: () => ret7 < -5 ? dir(H.slice(i0, i0 + 72), 'short', 72, 0.06) : null },
      { id: 'contra-L-48h', run: () => ret24 < -2 ? dir(H.slice(i0, i0 + 48), 'long', 48, 0.06) : null },
      { id: 'contra-S-48h', run: () => ret24 > 2 ? dir(H.slice(i0, i0 + 48), 'short', 48, 0.06) : null },
      { id: 'rsi-L-48h', run: () => rsi !== null && rsi < 30 ? dir(H.slice(i0, i0 + 48), 'long', 48, 0.06) : null },
      { id: 'rsi-S-48h', run: () => rsi !== null && rsi > 70 ? dir(H.slice(i0, i0 + 48), 'short', 48, 0.06) : null },
      { id: 'contra7d-L-7d', run: () => ret7 < -5 ? dir(H.slice(i0, i0 + 7 * 24), 'long', 7 * 24, 0.08) : null },
      { id: 'contra7d-S-7d', run: () => ret7 > 5 ? dir(H.slice(i0, i0 + 7 * 24), 'short', 7 * 24, 0.08) : null },
    ];
    for (const caso of casos) {
      const r = caso.run();
      if (r === null || r === undefined) continue;
      filas++;
      if (H[i0].t < CUTOFF) disc++; else val++;
      salida.write(`${mon.sym},${new Date(H[i0].t).toISOString()},${dUTC.getUTCHours()},${DIAS[dUTC.getUTCDay()]},${dUTC.getUTCMonth() + 1},${reg.dir},${sma},${isNaN(btc7) ? '' : btc7.toFixed(1)},${isNaN(btc30) ? '' : btc30.toFixed(1)},${rsi === null ? '' : rsi.toFixed(1)},${ret24.toFixed(2)},${ret7.toFixed(2)},${atrRatio.toFixed(2)},,${caso.id},${r.pnl.toFixed(3)},${r.razon || ''}\n`);
    }
  }
  salida.end();
  console.log(`LISTO: ${filas} resultados de estrategia en ${entradas.length} entradas · descubrimiento ${disc} · validación ${val}`);
})().catch(e => { console.error('ERROR:', e.message, (e.stack || '').split('\n')[1]); process.exit(1); });

function grid(lo, hi, N, modo, margen, horDias) { return { lo, hi, N, mode: modo, leverage: 2, margin: margen, sizing: 'binance', closeOnExit: true, maker: 0.00018, taker: 0.00045, mmr: 0.005, itv: '1h', horDias, fund: [], sl: 0.5, tp: 0, inicialPos: 'si' }; }
function pct(res, margen, lev) { return { pnl: res.pnlEnd / (margen * lev / 2) * 100, razon: res.endReason }; }
function dir(C, lado, horas, stopPct) { const r = direccional(C, lado, horas, stopPct, cfg.comisionTaker / 100); return { pnl: r.pnl, razon: r.razon }; }
function atrD(H, i) { return atr14(H.slice(Math.max(0, i - 14 * 24), i)); }
function atrMedia30(H, i) { const fin = Math.min(i, H.length); let s = 0, n = 0; for (let k = Math.max(1, fin - 720); k < fin; k++) { const tr = Math.max(H[k].h - H[k].l, Math.abs(H[k].h - H[k - 1].c), Math.abs(H[k].l - H[k - 1].c)); s += tr; n++; } return n ? s / n : 0; }
function rsiDiario(H, dia) {
  if (dia < 15) return null;
  let sub = 0, baj = 0;
  for (let k = dia - 13; k <= dia; k++) { const d = H[k * 24].c - H[(k - 1) * 24].c; if (d > 0) sub += d; else baj -= d; }
  const ms = sub / 14, mb = baj / 14;
  return mb === 0 ? 100 : 100 - 100 / (1 + ms / mb);
}
