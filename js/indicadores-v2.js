'use strict';
/* Indicadores v2 para la web: los contextos validados del informe-v2-gridl
   (grids largos 1d/2d/5d, 2x, margen mínimo viable). Sin lookahead: los indicadores
   diarios usan velas de días CERRADOS; la entrada se evalúa al open de la vela actual. */

const INDV2 = (() => {
  const DAYW = 86400000;
  function rsiDe(cierres, i, n = 14) {
    if (i < n) return null;
    let sub = 0, baj = 0;
    for (let k = i - n + 1; k <= i; k++) { const d = cierres[k] - cierres[k - 1]; if (d > 0) sub += d; else baj -= d; }
    const ms = sub / n, mb = baj / n;
    return mb === 0 ? 100 : 100 - 100 / (1 + ms / mb);
  }
  function smaDe(valores, n, hasta) {
    if (hasta + 1 < n) return null;
    let s = 0; for (let k = hasta - n + 1; k <= hasta; k++) s += valores[k];
    return s / n;
  }
  /* H = velas 1h de la moneda (≥ 260 días); btcH = velas 1h de BTC (≥ 30 días).
     Devuelve indicadores diarios + contexto validado + score para el escáner. */
  function compute(H, btcH, minNot) {
    if (H.length < 260 * 24) return null;
    const prev = H.length - 2; // última vela cerrada (la vela i0-length-1 es la en curso)
    const dias = Math.floor(H.length / 24) - 1; // último día COMPLETADO
    const cierres = [];
    for (let j = dias - 200; j <= dias; j++) cierres.push(H[j * 24 + 23].c);
    const nC = cierres.length - 1;
    const P0 = H[H.length - 1].o; // precio actual (open de la vela en curso)
    // retornos
    const ret24 = (H[H.length - 2].c / H[H.length - 26].c - 1) * 100;
    const ret7 = (H[H.length - 2].c / H[H.length - 2 - 7 * 24].c - 1) * 100;
    // medias móviles y Bollinger de la moneda
    const sma20 = smaDe(cierres, 20, nC), sma50 = smaDe(cierres, 50, nC);
    const sma20antes = smaDe(cierres, 20, nC - 5);
    const slope20 = sma20 && sma20antes ? (sma20 / sma20antes - 1) * 100 : null;
    const sd = (() => { const v20 = cierres.slice(nC - 19, nC + 1); const m = v20.reduce((a, x) => a + x, 0) / 20; return Math.sqrt(v20.reduce((s, x) => s + (x - m) ** 2, 0) / 20); })();
    const sup = sma20 + 2 * sd, inf = sma20 - 2 * sd;
    const bb_pb = sup > inf ? (P0 - inf) / (sup - inf) : null;
    const bb_w = (sup - inf) / sma20 * 100;
    const rsi14 = rsiDe(cierres, nC);
    // ATR diario (14) para el z-score y ratio horario
    let sTr = 0, nTr = 0;
    for (let k = dias - 13; k <= dias; k++) { const c = H[k * 24 + 23]; const tr = Math.max(c.h - c.l, Math.abs(c.h - H[(k - 1) * 24 + 23].c), Math.abs(c.l - H[(k - 1) * 24 + 23].c)); sTr += tr; nTr++; }
    const atrD = sTr / nTr;
    const z20 = sma20 && atrD > 0 ? (P0 - sma20) / atrD : null;
    // ATR horario ratio (como el diario)
    let sTrH = 0, nTrH = 0;
    for (let k = Math.max(1, H.length - 720); k < H.length; k++) { const tr = Math.max(H[k].h - H[k].l, Math.abs(H[k].h - H[k - 1].c), Math.abs(H[k].l - H[k - 1].c)); sTrH += tr; nTrH++; }
    const atrH = atr14(H.slice(H.length - 14 * 24, H.length));
    const atrRatio = nTrH ? atrH / (sTrH / nTrH) : null;
    const sma20rel = sma20 ? (P0 / sma20 - 1) * 100 : null;
    const sma50rel = sma50 ? (P0 / sma50 - 1) * 100 : null;
    // BTC: drawdown 30d y contexto
    let btc_dd30 = null, btc_ret7 = null, btc_ret30 = null;
    if (btcH && btcH.length >= 30 * 24 + 1) {
      const iB = btcH.length - 2; // último día cerrado de BTC
      const hi30 = Math.max(...btcH.slice(iB - 30 * 24, iB + 1).map(c => c.c));
      btc_dd30 = (btcH[iB].c / hi30 - 1) * 100;
      btc_ret7 = (btcH[iB].c / btcH[iB - 7 * 24].c - 1) * 100;
      btc_ret30 = (btcH[iB].c / btcH[iB - 30 * 24].c - 1) * 100;
    }
    // contexto validado (informe-v2-gridl: las bandas idénticas del análisis)
    const contextos = [];
    if (btc_dd30 !== null && btc_dd30 <= -20) contextos.push({ id: 'btc-dd', txt: 'BTC en drawdown ≥ 20% (30d)', desc: +15.25, val: +9.55 });
    if (bb_pb !== null && bb_pb > 0.8) contextos.push({ id: 'bb-alto', txt: 'moneda sobreextendida (Bollinger %B > 0,8)', desc: +10.82, val: +11.35 });
    if (rsi14 !== null && rsi14 > 70) contextos.push({ id: 'rsi-alto', txt: 'RSI-14 > 70', desc: +10.73, val: +13.16 });
    if (z20 !== null && z20 > 2) contextos.push({ id: 'z-alto', txt: 'z-score > 2 vs SMA-20', desc: +10.60, val: +7.28 });
    if (bb_w !== null && bb_w < 10) contextos.push({ id: 'squeeze', txt: 'compresión de volatilidad (ancho Bollinger < 10%)', desc: +3.90, val: +9.31 });
    const trampas = [];
    if (atrRatio !== null && atrRatio > 1.5) trampas.push('ATR > 1,5× su media 30d (murió en validación: −3,7%)');
    if (ret24 <= -2) trampas.push('ret 24h ≤ −2% (comprar desplomes murió: −1,5%)');
    const score = contextos.reduce((s, c) => s + 1, 0) - trampas.length * 2;
    const base = { desc: +1.78, val: +0.64 }; // grid-l-2d-m0.6 (referencia base)
    const out = { P0, ret24, ret7, bb_pb, bb_w, rsi14, z20, sma20rel, sma50rel, slope20, atrRatio, atrD, btc_dd30, btc_ret7, btc_ret30, contextos, trampas, score, base };
    /* recomendación completa del bot v2: rango p10/p90 de movimientos de 2 días
       (trailing 180d, días cerrados), N = 0,6×rango/ATR-horario, margen mínimo viable */
    const movs2 = [];
    for (let i = 48; i < prev; i += 24) { const base2 = H[i - 48].c; let a = Infinity, b = -Infinity; for (let k = i - 47; k <= i; k++) { const r2 = H[k].c / base2 - 1; if (r2 < a) a = r2; if (r2 > b) b = r2; } movs2.push({ mn: a, mx: b, t: H[i].t }); }
    const w2 = movs2.filter(m => m.t < H[prev].t - 2 * DAYW).slice(-173);
    if (w2.length >= 60) {
      const qde = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
      const loF2 = qde(w2.map(m => m.mn), 0.10), hiF2 = qde(w2.map(m => m.mx), 0.90);
      out.lo2 = H[prev].c * (1 + loF2);
      out.hi2 = H[prev].c * (1 + hiF2);
      out.N2 = Math.max(5, Math.min(490, Math.round(0.6 * (out.hi2 - out.lo2) / Math.max(atrH, 1e-9))));
      out.margen2 = Math.ceil((minNot || 5) * 1.6 * (out.N2 + 1) / 2 * 1.02);
      out.paso2 = (out.hi2 - out.lo2) / out.N2;
    }
    return out;
  }
  /* EL veredicto: una sola regla usada por el escáner y por «Hoy». Entrada: el indicador
     ya computado (r) + el aval OOS del símbolo. Estándar v2: contexto de la PROPIA moneda
     + aval OOS positivo + sin trampas. Devuelve estado (verde/papel/rojo) + título + motivo. */
  function veredicto(r, aval) {
    if (!r) return { estado: 'rojo', verdict: '🔴 no', cls: 'neg', titulo: '🔴 SIN HISTORIAL SUFICIENTE', motivo: 'menos de 260 días de velas', ind: null };
    const conMoneda = r.contextos.filter(c => c.id !== 'btc-dd');
    const globalCtx = r.contextos.filter(c => c.id === 'btc-dd').map(c => c.txt);
    const razonCtx = conMoneda.length ? conMoneda.map(c => c.txt).join(' · ') + (globalCtx.length ? ' · amplificado por: ' + globalCtx.join(', ') : '') : (globalCtx.length ? 'solo contexto global BTC: ' + globalCtx.join(', ') : 'ninguno de los contextos validados');
    if (r.trampas.length) return { estado: 'rojo', verdict: '🔴 no', cls: 'neg', titulo: '🔴 NO ABRIR — trampa validada', motivo: r.trampas.join('; '), ind: r };
    if (!conMoneda.length) return { estado: 'rojo', verdict: '🔴 no', cls: 'neg', titulo: '🔴 NO ABRIR — sin contexto de la moneda', motivo: razonCtx + '.', ind: r };
    if (!(aval > 0)) return { estado: 'papel', verdict: '🔵 candidato paper', cls: 'muted', titulo: '🔵 CANDIDATO PAPER — sin aval OOS', motivo: razonCtx + '. Sin aval OOS positivo registrado: solo investigación, no dinero real.', ind: r };
    return { estado: 'verde', verdict: '🟢 recomendada', cls: 'pos', titulo: '🟢 RECOMENDADA — contexto validado + aval', motivo: razonCtx + '. Aval OOS +' + aval.toFixed(2) + ' USDT/grid.', ind: r };
  }
  return { compute, recomienda: (H, btcH, minNot) => compute(H, btcH, minNot), veredicto };
})();
window.INDV2 = INDV2;
