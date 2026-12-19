'use strict';
/* Fase 2 de la minería: corre ~200K simulaciones (símbolos con historial × entradas cada 12 días ×
   3 horas del día × 24 configs: 2 apalancamientos × 2 horizontes × 2 densidades × 3 modos).
   Por cada operación registra fecha, hora UTC, día de semana, mes, contexto de BTC
   (ret 7d/30d, precio vs SMA-50), RSI-14 de la moneda, expansión ATR, P(se mantiene),
   parejas, ejecuciones y PnL. Los indicadores usan solo velas cerradas antes de la entrada.
   Separación exploratoria: DESCUBRIMIENTO (< 2026-06-01) y VALIDACIÓN (≥).
   Incluye funding y permite sensibilidades de comisiones/ruta intravela; sigue siendo exploratoria. */
const fs = require('fs'), path = require('path');
const { simulate, atr14, trendStat } = require('../analizar.js');
const { lowerBound, miningContextAt } = require('./miner-context.js');
const { loadFunding } = require('./funding-cache.js');
const DAY = 86400000;
const cfg = require('../config.json');
const DIR = path.join(__dirname, 'cache-larga');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, 'mineria-filas-corregida.csv');
const parseRate = (value, fallback, name) => {
  if (value === undefined) return fallback;
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < 0) throw new Error(`${name} debe ser un número no negativo`);
  return rate;
};
const MAKER = parseRate(process.argv[3], 0.00018, 'makerFee');
const TAKER = parseRate(process.argv[4], 0.00045, 'takerFee');
const PATH_MODE = process.argv[5] || 'directional';
if (!['directional', 'high-first', 'low-first'].includes(PATH_MODE)) throw new Error(`pathMode no reconocido: ${PATH_MODE}`);
const CUTOFF = Date.parse('2026-06-01T00:00:00Z');
const nf = (v, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

// RSI-14 Wilder sobre cierres diarios
function rsi14(cierres, i) {
  if (i < 15) return null;
  let subida = 0, bajada = 0;
  for (let k = i - 13; k <= i; k++) { const d = cierres[k] - cierres[k - 1]; if (d > 0) subida += d; else bajada -= d; }
  let mediaSub = subida / 14, mediaBaj = bajada / 14;
  return mediaBaj === 0 ? 100 : 100 - 100 / (1 + mediaSub / mediaBaj);
}

(async () => {
  const monedas = fs.readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'lista.json');
  const salida = fs.createWriteStream(OUT);
  salida.write('sym,entrada_utc,hora_utc,dia_semana,mes,btc_ret7d,btc_ret30d,btc_sobre_sma50,rsi14,atr_ratio,staysp,modo,lev,horizonte,grids,paso_pct,pares,fills,pnl,pnl_no_funding,fin,funding_usdt,peor_patrimonio_pct,path_mode,maker_fee,taker_fee\n');
  let btc = null;
  if (fs.existsSync(path.join(DIR, 'BTCUSDT.json'))) btc = JSON.parse(fs.readFileSync(path.join(DIR, 'BTCUSDT.json'), 'utf8')).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
  let total = 0, descubrimiento = 0, validacion = 0, sinDatos = 0;
  for (const fichero of monedas) {
    const sym = fichero.replace('.json', '');
    const H = JSON.parse(fs.readFileSync(path.join(DIR, fichero), 'utf8')).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
    if (H.length < (180 + 30) * 24) { sinDatos++; continue; } // necesita lookback 180d + margen
    const F = await loadFunding(sym, H[0].t, H[H.length - 1].t);
    // movimientos de h días por día, por horizonte
    const movs = {};
    for (const hor of [5, 10]) {
      const mn = [], mx = [], ts = [];
      for (let i = hor * 24; i < H.length; i += 24) { const base = H[i - hor * 24].c; let a = Infinity, b = -Infinity; for (let k = i - hor * 24 + 1; k <= i; k++) { const r = H[k].c / base - 1; if (r < a) a = r; if (r > b) b = r; } mn.push(a); mx.push(b); ts.push(H[i].t); }
      movs[hor] = { mn, mx, ts };
    }
    // cierres diarios para RSI
    const cierresD = []; for (let i = 23; i < H.length; i += 24) cierresD.push(H[i].c);
    const atrD = new Float64Array(H.length); atrD[0] = H[0].h - H[0].l;
    for (let i = 1; i < H.length; i++) { const tr = Math.max(H[i].h - H[i].l, Math.abs(H[i].h - H[i - 1].c), Math.abs(H[i].l - H[i - 1].c)); atrD[i] = (atrD[i - 1] * 13 + tr) / 14; }
    const atrMedia30 = new Float64Array(H.length); let s = 0;
    for (let i = 0; i < H.length; i++) { s += atrD[i]; if (i >= 720) s -= atrD[i - 720]; atrMedia30[i] = s / Math.min(i + 1, 720); }
    let filasCoin = 0;
    for (let d = 210; d + 11 * 24 <= H.length; d += 12) {
      for (const hora of [0, 8, 16]) {
        const i0 = d * 24 + hora;
        if (i0 + 11 * 24 >= H.length) continue;
        const C7 = H.slice(i0, i0 + 7 * 24 + 1), C10 = H.slice(i0, i0 + 10 * 24 + 1);
        if (C7.length < 7 * 24) continue;
        const past = H.slice(Math.max(0, i0 - 180 * 24), i0);
        const P0 = H[i0].o;
        const dUTC = new Date(H[i0].t);
        const horaUTC = dUTC.getUTCHours(), diaSem = DIAS[dUTC.getUTCDay()], mes = dUTC.getUTCMonth() + 1;
        // contexto BTC al entrar
        const dIdx = Math.floor(i0 / 24) - 1;
        const rsi = rsi14(cierresD, Math.min(cierresD.length - 1, dIdx));
        const contexto = miningContextAt({ H, btc, atrValues: atrD, atrMeans: atrMedia30, i0 });
        const atrRatio = contexto.atrRatio;
        const atr = atr14(past);
        for (const hor of [5, 10]) {
          const m = movs[hor];
          const dFin = Math.max(0, m.ts.findIndex(t => t >= H[i0].t) - 1);
          const desde = Math.max(0, dFin - 173), hasta = dFin - hor;
          if (hasta - desde < 60) continue;
          const wMin = m.mn.slice(desde, hasta), wMax = m.mx.slice(desde, hasta);
          const loF = q(wMin, .10), hiF = q(wMax, .90);
          const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
          if (hi <= lo) continue;
          let stays = 0; for (let k = 0; k < wMin.length; k++) if (wMin[k] >= loF && wMax[k] <= hiF) stays++;
          const staysP = stays / Math.max(1, wMin.length);
          for (const lev of [2, 3]) for (const mul of [0.6, 1.3]) for (const modo of ['long', 'short', 'neutral']) {
            const N = Math.max(5, Math.min(490, Math.round(mul * (hi - lo) / Math.max(atr, 1e-9))));
            const C = hor === 5 ? C7.slice(0, 5 * 24 + 1) : C10;
            const margen = Math.ceil(5 * 1.6 * (N + 1) / lev * 1.02); // mínimo viable, minNotional 5
            const fundStart = lowerBound(F, H[i0].t);
            const fundEnd = lowerBound(F, H[i0 + hor * 24].t + 3600000);
            const funding = F.slice(fundStart, fundEnd);
            const simParams = { lo, hi, N, mode: modo, leverage: lev, margin: margen, sizing: 'binance', closeOnExit: true, maker: MAKER, taker: TAKER, mmr: 0.005, itv: '1h', horDias: hor, fund: funding, pathMode: PATH_MODE, sl: 0.5, tp: 0, inicialPos: 'si' };
            const sim = simulate(C, simParams);
            if (sim.error) continue;
            const simNoFunding = funding.length ? simulate(C, { ...simParams, fund: [] }) : sim;
            if (simNoFunding.error) throw new Error(`falló el contrafactual sin funding para ${sym}`);
            total++; filasCoin++;
            const descubre = H[i0].t < CUTOFF;
            if (descubre) descubrimiento++; else validacion++;
            salida.write(`${sym},${new Date(H[i0].t).toISOString()},${horaUTC},${diaSem},${mes},${contexto.btcRet7d === null ? '' : contexto.btcRet7d.toFixed(1)},${contexto.btcRet30d === null ? '' : contexto.btcRet30d.toFixed(1)},${contexto.btcSma50 || ''},${rsi === null ? '' : rsi.toFixed(1)},${atrRatio === null ? '' : atrRatio.toFixed(2)},${(staysP * 100).toFixed(0)},${modo},${lev},${hor},${N},${((hi - lo) / N / P0 * 100).toFixed(2)},${sim.pairs},${sim.fills},${sim.pnlEnd},${simNoFunding.pnlEnd},${sim.endReason},${sim.funding},${sim.minEq},${PATH_MODE},${MAKER},${TAKER}\n`);
          }
        }
      }
    }
    if (filasCoin) console.log(`${sym}: ${filasCoin} operaciones (total ${total})`);
  }
  salida.end();
  console.log(`\nLISTO: ${total} operaciones · descubrimiento ${descubrimiento} · validación ${validacion} · ruta ${PATH_MODE} · maker ${MAKER} · taker ${TAKER} · monedas sin historial suficiente: ${sinDatos} · archivo: ${OUT}`);
})().catch(e => { console.error('ERROR:', e.message, (e.stack || '').split('\n')[1]); process.exit(1); });
