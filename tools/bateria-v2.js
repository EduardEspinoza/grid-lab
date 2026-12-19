'use strict';
/* Batería v2: ~40 escenarios por entrada sobre las monedas del top-100 con ≥2 años.
   Incluye lo pedido: indicadores (MA/BB/z-score/MACD/RVOL/funding/correlación) como
   features, grids en horas y días, grid cubierto con BTC, trailing, salida parcial,
   reciclado formalizado y breakout con volumen. Motor corregido y auditado.
   Uso: node tools/bateria-v2.js [salida.csv] [maker] [taker] [cutoff YYYY-MM-DD]
   Cutoff: entradas ≥ cutoff = VALIDACIÓN (holdout); el resto = DESCUBRIMIENTO. */
const fs = require('fs'), path = require('path');
const { simulate, atr14, trendStat } = require('../analizar.js');
const { featuresV2, lowerBound } = require('./features-v2.js');
const DAY = 86400000;
const cfg = require('../config.json');
const SALIDA = process.argv[2] || path.join(__dirname, 'mineria-v2.csv');
const MAKER = +(process.argv[3] || 0.00018), TAKER = +(process.argv[4] || 0.00045);
const CUTOFF = process.argv[5] ? Date.parse(process.argv[5] + 'T00:00:00Z') : Date.parse('2026-06-01T00:00:00Z');
const HORAS = [0, 8, 16], PASO_DIAS = 18;
const HORDS = [24, 48, 120]; // horizontes de grid en velas: 24h, 48h, 5d
const MULS = [0.6, 1.3], MODOS = ['long', 'short', 'neutral'];
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const etiqueta = hv => `${hv / 24}d`;

function grid(C, lo, hi, N, modo, margen, horVelas) {
  return simulate(C.slice(0, horVelas + 1), { lo, hi, N, mode: modo, leverage: 2, margin: margen, sizing: 'binance', closeOnExit: true, maker: MAKER, taker: TAKER, mmr: 0.005, itv: '1h', horDias: horVelas / 24, fund: [], sl: 0.5, tp: 0, inicialPos: 'si' });
}
function pct(res, margen) { return { pnl: res.pnlEnd / (margen * 2 / 2) * 100, razon: res.endReason }; }
/* direccional: entrada a mercado, cierre tras `maxVelas` o al tocar stop fijo ±stopPct */
function dirFijo(C, lado, maxVelas, stopPct) {
  const P0 = C[0].o;
  let cierre = Math.min(C.length - 1, maxVelas), precio = null, razon = 'tiempo';
  for (let i = 0; i <= cierre; i++) {
    const c = C[i];
    if (lado === 'long' && c.l <= P0 * (1 - stopPct)) { cierre = i; precio = P0 * (1 - stopPct); razon = 'stop'; break; }
    if (lado === 'short' && c.h >= P0 * (1 + stopPct)) { cierre = i; precio = P0 * (1 + stopPct); razon = 'stop'; break; }
  }
  if (precio === null) precio = C[cierre].c;
  return { pnl: (lado === 'long' ? 1 : -1) * (precio - P0) / P0 * 100, razon };
}
/* direccional con trailing: stop = extremo alcanzado ∓ 2×ATR horario (fijo desde la entrada) */
function dirTrailing(C, lado, maxVelas, atr) {
  const P0 = C[0].o;
  let extremo = P0, precio = null, cierre = Math.min(C.length - 1, maxVelas), razon = 'tiempo';
  for (let i = 0; i <= cierre; i++) {
    const c = C[i];
    if (lado === 'long') { extremo = Math.max(extremo, c.h); const stop = extremo - 2 * atr; if (c.l <= stop && i > 0) { precio = Math.min(stop, c.o); razon = 'trailing'; cierre = i; break; } }
    else { extremo = Math.min(extremo, c.l); const stop = extremo + 2 * atr; if (c.h >= stop && i > 0) { precio = Math.max(stop, c.o); razon = 'trailing'; cierre = i; break; } }
  }
  if (precio === null) precio = C[cierre].c;
  return { pnl: (lado === 'long' ? 1 : -1) * (precio - P0) / P0 * 100, razon };
}
/* salida parcial: mitad cierra a +1,5% si toca; la otra mitad corre hasta el horizonte
   con stop en breakeven tras el TP1 (o stop −6% si nunca tocó TP1) */
function dirParcial(C, lado, maxVelas) {
  const P0 = C[0].o;
  let tp = null;
  for (let i = 0; i < C.length; i++) { const c = C[i]; if ((lado === 'long' && c.h >= P0 * 1.015) || (lado === 'short' && c.l <= P0 * 0.985)) { tp = i; break; } }
  const signo = lado === 'long' ? 1 : -1;
  if (tp === null) return dirFijo(C, lado, maxVelas, 0.06);
  const cierreResto = Math.min(C.length - 1, maxVelas);
  let precioResto = null, razon = 'tiempo';
  for (let i = tp; i <= cierreResto; i++) {
    const c = C[i];
    if ((lado === 'long' && c.l <= P0) || (lado === 'short' && c.h >= P0)) { precioResto = P0; razon = 'breakeven'; break; }
  }
  if (precioResto === null) precioResto = C[cierreResto].c;
  const pnl = 0.5 * (signo * 1.5) + 0.5 * (signo * (precioResto - P0) / P0 * 100);
  return { pnl, razon: 'parcial-' + razon };
}

(async () => {
  // universo: monedas con ≥ 2 años (de cache-v3 si existe, si no cache-larga; decada para los 10)
  const candidatos = new Map();
  const decadaPath = path.join(__dirname, 'cache-decada.json');
  if (fs.existsSync(decadaPath)) {
    const dec = JSON.parse(fs.readFileSync(decadaPath, 'utf8'));
    for (const [sym, d] of Object.entries(dec.activos)) candidatos.set(sym, { H: d.H.map(r => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v || 0 })), fichero: 'cache-decada' });
  }
  const dirV = fs.existsSync(path.join(__dirname, 'cache-v3')) ? 'cache-v3' : 'cache-larga';
  for (const f of fs.readdirSync(path.join(__dirname, dirV)).filter(f => f.endsWith('.json') && f !== 'lista.json')) {
    const sym = f.replace('.json', '');
    if (!candidatos.has(sym)) candidatos.set(sym, { H: JSON.parse(fs.readFileSync(path.join(__dirname, dirV, f), 'utf8')).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] || 0 })), fichero: dirV });
  }
  const BTC = candidatos.get('BTCUSDT') ? candidatos.get('BTCUSDT').H : null;
  const universo = [...candidatos.entries()].filter(([, c]) => c.H.length >= 730 * 24);
  console.log(`universo: ${universo.length} monedas (datos: ${dirV})`);
  const salida = fs.createWriteStream(SALIDA);
  const CAB = ['sym', 'entrada_utc', 'hora', 'dia', 'mes', 'estrategia', 'pnl_pct_notional', 'razon', 'f_ret24', 'f_ret7', 'f_ret14', 'f_ret30', 'f_sma20rel', 'f_sma50rel', 'f_sma200rel', 'f_slope20', 'f_z20', 'f_bb_pb', 'f_bb_w', 'f_macd_hist', 'f_rsi14', 'f_rvol', 'f_dist_hi30', 'f_dist_lo30', 'f_consec', 'f_corr30', 'f_outperf7', 'f_beta30', 'f_btc_ret7', 'f_btc_ret30', 'f_btc_sma50', 'f_btc_rsi14', 'f_btc_dd30', 'f_funding', 'f_funding_avg3', 'f_atr_ratio'];
  salida.write(CAB.join(',') + '\n');
  let total = 0, disc = 0, val = 0;
  const t0r = Date.now();
  for (const [sym, { H }] of universo) {
    // movimientos diarios por horizonte de grid (para el rango, como el diario)
    const movs = {};
    for (const horV of HORDS) {
      const hD = horV / 24;
      const mn = [], mx = [];
      for (let i = hD * 24; i < H.length; i += 24) { const base = H[i - hD * 24].c; let a = Infinity, b = -Infinity; for (let k = i - hD * 24 + 1; k <= i; k++) { const r = H[k].c / base - 1; if (r < a) a = r; if (r > b) b = r; } mn.push(a); mx.push(b); }
      movs[horV] = { mn, mx };
    }
    const funding = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'cache-funding', sym + '.json'), 'utf8')); } catch (e) { return null; } })();
    let filasCoin = 0;
    const atrArr = new Float64Array(H.length);
    for (let i = 1; i < H.length; i++) { const tr = Math.max(H[i].h - H[i].l, Math.abs(H[i].h - H[i - 1].c), Math.abs(H[i].l - H[i - 1].c)); atrArr[i] = (atrArr[i - 1] * 13 + tr) / 14; }
    for (let d = 210; d + 11 * 24 <= Math.floor(H.length / 24) - 1; d += PASO_DIAS) {
      for (const hora of HORAS) {
        const i0 = d * 24 + hora;
        if (i0 + 11 * 24 >= H.length) continue;
        const F = featuresV2({ H, btc: BTC, funding, i0 });
        if (!F) continue;
        const dUTC = new Date(H[i0].t);
        const pasada = (pnl, razon, id) => {
          if (pnl === null || !isFinite(pnl)) return;
          total++; filasCoin++;
          const esVal = H[i0].t >= CUTOFF; if (esVal) val++; else disc++;
          const vals = [sym, new Date(H[i0].t).toISOString(), hora, DIAS[dUTC.getUTCDay()], dUTC.getUTCMonth() + 1, id, pnl.toFixed(3), razon];
          for (const k of Object.keys(F)) vals.push(F[k] === null || F[k] === undefined ? '' : (typeof F[k] === 'number' ? +F[k].toFixed(4) : F[k]));
          salida.write(vals.join(',') + '\n');
        };
        const beta = F.beta30 || 1;
        const iB = BTC ? lowerBound(BTC, H[i0].t) - 1 : -1;
        const btcMove = (iB > 0 && BTC[iB + 5 * 24]) ? (BTC[Math.min(iB + 5 * 24, BTC.length - 1)].c / BTC[iB].c - 1) * 100 : 0;
        for (const horV of HORDS) {
          const iFin = Math.min(i0 + horV, H.length - 1);
          const m = movs[horV];
          const dIdx = Math.max(0, m.mn.length - 1 - Math.ceil(horV / 24));
          const wMin = m.mn.slice(Math.max(0, dIdx - 172), dIdx), wMax = m.mx.slice(Math.max(0, dIdx - 172), dIdx);
          if (wMin.length < 60) continue;
          const P0 = H[i0].o;
          const loF = q(wMin, .10), hiF = q(wMax, .90);
          const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
          if (hi <= lo) continue;
          for (const mul of MULS) for (const modo of MODOS) {
            const N = Math.max(5, Math.min(490, Math.round(mul * (hi - lo) / Math.max(atrH, 1e-9))));
            const margen = Math.ceil(5 * 1.6 * (N + 1) / 2 * 1.02);
            const r = grid(H, lo, hi, N, modo, margen, horV);
            if (!r.error) pasada(pct(r, margen).pnl, r.endReason, `grid-${modo[0]}-${etiqueta(horV)}-m${mul}`);
            if (horV === 120) {
              // grid cubierto: mismo grid + corto BTC de notional × beta (aprox de primer orden)
              const rc = pct(r, margen);
              pasada(rc.pnl - beta * btcMove, r.endReason + '+cobertura', `grid-${modo[0]}-5d-cubierto`);
              // reciclado formalizado: 3 grids de 5d encadenados con el mismo ancho relativo
              let acum = 0, ok = true, base = i0;
              for (let s = 0; s < 3 && ok; s++) {
                const C = H.slice(base, base + horV + 1);
                if (C.length < horV) { ok = false; break; }
                const P2 = C[0].o;
                const r2 = simulate(C, { lo: P2 * (1 + loF), hi: P2 * (1 + hiF), N, mode: modo, leverage: 2, margin: margen, sizing: 'binance', closeOnExit: true, maker: MAKER, taker: TAKER, mmr: 0.005, itv: '1h', horDias: 5, fund: [], sl: 0.5, tp: 0, inicialPos: 'si' });
                if (r2.error) { ok = false; break; }
                acum += r2.pnlEnd / margen * 100; base += horV;
              }
              if (ok) pasada(acum, 'reciclado-3x5d', `reciclado-${modo[0]}-15d`);
            }
          }
        }
        const atrH = atrArr[i0];
        const C24 = H.slice(i0, i0 + 25), C48 = H.slice(i0, i0 + 49), C72 = H.slice(i0, i0 + 73), C7d = H.slice(i0, i0 + 169);
        pasada(F.ret24 > 2 ? dirFijo(C24, 'long', 24, 0.06).pnl : null, '', 'momento-L-24h');
        pasada(F.ret24 < -2 ? dirFijo(C24, 'short', 24, 0.06).pnl : null, '', 'momento-S-24h');
        pasada(F.ret7 > 5 ? dirFijo(C72, 'long', 72, 0.06).pnl : null, '', 'momento-L-72h');
        pasada(F.ret7 < -5 ? dirFijo(C72, 'short', 72, 0.06).pnl : null, '', 'momento-S-72h');
        pasada(F.ret24 < -2 ? dirFijo(C48, 'long', 48, 0.06).pnl : null, '', 'contra-L-48h');
        pasada(F.ret24 > 2 ? dirFijo(C48, 'short', 48, 0.06).pnl : null, '', 'contra-S-48h');
        pasada(F.rsi14 !== null && F.rsi14 < 30 ? dirFijo(C48, 'long', 48, 0.06).pnl : null, '', 'rsi-L-48h');
        pasada(F.rsi14 !== null && F.rsi14 > 70 ? dirFijo(C48, 'short', 48, 0.06).pnl : null, '', 'rsi-S-48h');
        pasada(F.ret7 < -5 ? dirFijo(C7d, 'long', 7 * 24, 0.08).pnl : null, '', 'contra7d-L-7d');
        pasada(F.ret7 > 5 ? dirFijo(C7d, 'short', 7 * 24, 0.08).pnl : null, '', 'contra7d-S-7d');
        // trailing (2×ATR horario) sobre momentum de 24h
        pasada(F.ret24 > 2 ? dirTrailing(C72, 'long', 72, atrH).pnl : null, '', 'trail-L-72h');
        pasada(F.ret24 < -2 ? dirTrailing(C72, 'short', 72, atrH).pnl : null, '', 'trail-S-72h');
        // salida parcial sobre momentum de 24h
        pasada(F.ret24 > 2 ? dirParcial(C48, 'long', 48).pnl : null, '', 'parcial-L-48h');
        pasada(F.ret24 < -2 ? dirParcial(C48, 'short', 48).pnl : null, '', 'parcial-S-48h');
        // funding como filtro: corto lo aglomerado en largo, largo lo aglomerado en corto
        pasada(F.funding !== null && F.funding >= 0.03 ? dirFijo(C48, 'short', 48, 0.06).pnl : null, '', 'funding-alto-S-48h');
        pasada(F.funding !== null && F.funding <= -0.03 ? dirFijo(C48, 'long', 48, 0.06).pnl : null, '', 'funding-bajo-L-48h');
        // breakout con volumen
        pasada(F.ret24 > 2 && F.rvol !== null && F.rvol > 2 ? dirFijo(C24, 'long', 24, 0.06).pnl : null, '', 'ruptura-vol-L-24h');
        pasada(F.ret24 < -2 && F.rvol !== null && F.rvol > 2 ? dirFijo(C24, 'short', 24, 0.06).pnl : null, '', 'ruptura-vol-S-24h');
      }
    }
    if (filasCoin) console.log(`${sym}: ${filasCoin} filas (total ${total})`);
  }
  salida.end();
  console.log(`LISTO: ${total} filas en ${Math.round((Date.now() - t0r) / 1000)}s · descubrimiento ${disc} · validación ${val} → ${SALIDA}`);
})().catch(e => { console.error('ERROR:', e.message, (e.stack || '').split('\n')[1]); process.exit(1); });
