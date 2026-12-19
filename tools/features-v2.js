'use strict';
/* Features v2: estrictamente sin lookahead — todo se calcula con velas CERRADAS antes de i0
   (la entrada ocurre en el OPEN de la vela i0). Diarias: cierres en j*24 para j < floor(i0/24). */
const { atr14 } = require('../analizar.js');

function lowerBound(rows, timestamp) {
  let low = 0, high = rows.length;
  while (low < high) { const m = Math.floor((low + high) / 2); if (rows[m].t < timestamp) low = m + 1; else high = m; }
  return low;
}
function rsiDe(cierres, i, n = 14) {
  if (i < n) return null;
  let sub = 0, baj = 0;
  for (let k = i - n + 1; k <= i; k++) { const d = cierres[k] - cierres[k - 1]; if (d > 0) sub += d; else baj -= d; }
  const ms = sub / n, mb = baj / n;
  return mb === 0 ? 100 : 100 - 100 / (1 + ms / mb);
}
function emaDe(valores, n) {
  const k = 2 / (n + 1);
  let e = valores[0];
  for (let i = 1; i < valores.length; i++) e = valores[i] * k + e * (1 - k);
  return e;
}
function smaDe(valores, n, hasta) {
  if (hasta + 1 < n) return null;
  let s = 0; for (let k = hasta - n + 1; k <= hasta; k++) s += valores[k];
  return s / n;
}

function featuresV2({ H, btc, funding, i0 }) {
  const prev = i0 - 1; // última vela cerrada
  if (prev < 260 * 24) return null; // features diarias exigen 250 días cerrados + margen
  // cierres diarios estrictamente cerrados: vela diaria j cierra en (j+1)*24−1 → último día completo = floor(i0/24)−1
  const dias = Math.floor(i0 / 24);
  const cierres = [], vols = [];
  for (let j = dias - 250; j < dias; j++) { cierres.push(H[j * 24 + 23].c); vols.push(H.slice(j * 24, (j + 1) * 24).reduce((s, c) => s + (c.v || 0), 0)); }
  const nC = cierres.length - 1; // índice del último cierre diario
  const P0 = H[i0].o;
  const f = {};
  // retornos de la moneda
  f.ret24 = (H[i0 - 1].c / H[i0 - 1 - 24].c - 1) * 100;
  f.ret7 = (H[i0 - 1].c / H[i0 - 1 - 7 * 24].c - 1) * 100;
  f.ret14 = (H[i0 - 1].c / H[i0 - 1 - 14 * 24].c - 1) * 100;
  f.ret30 = (H[i0 - 1].c / H[i0 - 1 - 30 * 24].c - 1) * 100;
  // medias móviles de la moneda (diarias): posición relativa y pendiente
  const sma20 = smaDe(cierres, 20, nC), sma50 = smaDe(cierres, 50, nC), sma200 = smaDe(cierres, 200, nC);
  f.sma20rel = sma20 ? ((P0 / sma20 - 1) * 100) : null;
  f.sma50rel = sma50 ? ((P0 / sma50 - 1) * 100) : null;
  f.sma200rel = sma200 ? ((P0 / sma200 - 1) * 100) : null;
  const sma20antes = smaDe(cierres, 20, nC - 5);
  f.slope20 = sma20 && sma20antes ? ((sma20 / sma20antes - 1) * 100) : null;
  // z-score vs SMA20 en unidades de ATR diario (abs)
  let sTr = 0, nTr = 0;
  for (let k = Math.max(1, (dias - 14)); k < dias; k++) { const tr = Math.max(H[k * 24 + 23].h - H[k * 24 + 23].l, Math.abs(H[k * 24 + 23].c - H[(k - 1) * 24 + 23].c), Math.abs(H[k * 24 + 23].l - H[(k - 1) * 24 + 23].c)); sTr += tr; nTr++; }
  const atrD = nTr ? sTr / nTr : 0;
  f.z20 = sma20 && atrD > 0 ? (P0 - sma20) / atrD : null;
  // Bollinger 20d ± 2σ
  if (sma20 && nC >= 19) {
    const v20 = cierres.slice(nC - 19, nC + 1);
    const sd = Math.sqrt(v20.reduce((s, x) => s + (x - v20.reduce((a, y) => a + y, 0) / 20) ** 2, 0) / 20);
    const sup = sma20 + 2 * sd, inf = sma20 - 2 * sd;
    f.bb_pb = sup > inf ? (P0 - inf) / (sup - inf) : null;
    f.bb_w = (sup - inf) / sma20 * 100;
  }
  // MACD diario: histograma normalizado por precio
  if (nC >= 35) {
    const ema12 = emaDe(cierres.slice(nC - 60), 12), ema26 = emaDe(cierres.slice(nC - 60), 26);
    const macd = ema12 - ema26;
    f.macd_hist = macd / P0 * 100;
  }
  f.rsi14 = rsiDe(cierres, nC);
  // volumen relativo: última hora cerrada vs media de las últimas 480 horas
  const volPrev = H.slice(prev - 480, prev).reduce((s, c) => s + (c.v || 0), 0) / 480;
  f.rvol = volPrev > 0 ? (H[prev].v || 0) / volPrev : null;
  // distancia a extremos de 30 días (cerrados)
  const w30 = H.slice(prev - 30 * 24, prev);
  f.dist_hi30 = (P0 / Math.max(...w30.map(c => c.h)) - 1) * 100;
  f.dist_lo30 = (P0 / Math.min(...w30.map(c => c.l)) - 1) * 100;
  // velas horarias consecutivas en la misma dirección
  let consec = 0;
  for (let k = prev; k > 0 && Math.sign(H[k].c - H[k].o) === Math.sign(H[k - 1].c - H[k - 1].o); k--) consec++;
  f.consec = Math.sign(H[prev].c - H[prev].o) * consec;
  // correlación 30d moneda-BTC
  if (btc) {
    const iB = lowerBound(btc, H[i0].t) - 1;
    if (iB >= 30 * 24) {
      const rc = [], rb = [];
      for (let k = 1; k <= 30; k++) { rc.push(Math.log(cierres[nC - 30 + k] / cierres[nC - 30 + k - 1])); rb.push(Math.log(btc[iB - 30 * 24 + k].c / btc[iB - 30 * 24 + k - 1].c)); }
      const mc = rc.reduce((a, x) => a + x, 0) / 30, mb = rb.reduce((a, x) => a + x, 0) / 30;
      let sxy = 0, sxx = 0, syy = 0;
      for (let k = 0; k < 30; k++) { sxy += (rc[k] - mc) * (rb[k] - mb); sxx += (rc[k] - mc) ** 2; syy += (rb[k] - mb) ** 2; }
      f.corr30 = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
      f.beta30 = sxx > 0 ? sxy / sxx : null;
      f.outperf7 = f.ret7 - (btc[iB].c / btc[iB - 7 * 24].c - 1) * 100;
    }
    // BTC features
    f.btc_ret7 = (btc[iB].c / btc[iB - 7 * 24].c - 1) * 100;
    f.btc_ret30 = (btc[iB].c / btc[iB - 30 * 24].c - 1) * 100;
    const smaB = btc.slice(iB - 50 * 24, iB + 1).reduce((a, c) => a + c.c, 0) / (50 * 24 + 1);
    f.btc_sma50 = btc[iB].c > smaB ? 'sobre' : 'bajo';
    f.btc_rsi14 = rsiDe(btc.map(c => c.c), iB);
    const hi30 = Math.max(...btc.slice(iB - 30 * 24, iB + 1).map(c => c.c));
    f.btc_dd30 = (btc[iB].c / hi30 - 1) * 100;
  }
  // funding prevaleciente de la moneda
  f.funding = null;
  f.funding_avg3 = null;
  if (funding) {
    const iF = lowerBound(funding, H[i0].t) - 1;
    f.funding = iF >= 0 ? funding[iF][1] * 100 : null;
    f.funding_avg3 = iF >= 2 ? (funding[iF][1] + funding[iF - 1][1] + funding[iF - 2][1]) / 3 * 100 : null;
  }
  // ATR ratio horario
  const atrNow = atr14(H.slice(Math.max(0, i0 - 14 * 24), i0));
  let sTrH = 0, nTrH = 0;
  for (let k = Math.max(1, i0 - 720); k < i0; k++) { const tr = Math.max(H[k].h - H[k].l, Math.abs(H[k].h - H[k - 1].c), Math.abs(H[k].l - H[k - 1].c)); sTrH += tr; nTrH++; }
  const atrMean = nTrH ? sTrH / nTrH : 0;
  f.atr_ratio = atrMean > 0 ? atrNow / atrMean : null;
  return f;
}
const FEATURE_KEYS = ['ret24', 'ret7', 'ret14', 'ret30', 'sma20rel', 'sma50rel', 'sma200rel', 'slope20', 'z20', 'bb_pb', 'bb_w', 'macd_hist', 'rsi14', 'rvol', 'dist_hi30', 'dist_lo30', 'consec', 'corr30', 'beta30', 'outperf7', 'btc_ret7', 'btc_ret30', 'btc_sma50', 'btc_rsi14', 'btc_dd30', 'funding', 'funding_avg3', 'atr_ratio'];
module.exports = { featuresV2, lowerBound, FEATURE_KEYS };
