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
    let btc_dd30 = null, btc_ret7 = null, btc_ret30 = null, btc_rsi14 = null;
    if (btcH && btcH.length >= 30 * 24 + 1) {
      const iB = btcH.length - 2; // último día cerrado de BTC
      const hi30 = Math.max(...btcH.slice(iB - 30 * 24, iB + 1).map(c => c.c));
      btc_dd30 = (btcH[iB].c / hi30 - 1) * 100;
      btc_ret7 = (btcH[iB].c / btcH[iB - 7 * 24].c - 1) * 100;
      btc_ret30 = (btcH[iB].c / btcH[iB - 30 * 24].c - 1) * 100;
      btc_rsi14 = rsiDe(btcH.slice(0, iB + 1).map(c => c.c), Math.floor(iB / 24));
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
    const out = { P0, ret24, ret7, bb_pb, bb_w, rsi14, z20, sma20rel, sma50rel, slope20, atrRatio, atrD, btc_dd30, btc_ret7, btc_ret30, btc_rsi14, contextos, trampas, score, base };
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
  /* EL estudio por moneda: dossier documentado que respalda cada parámetro del bot.
     Secciones obligatorias: contexto moneda · contexto BTC · indicadores técnicos ·
     dirección evaluada con evidencia (incluido por qué NO corto/neutro) · rango ·
     apalancamiento · condición de stop · liquidez · funding. */
  function estudio(H, btcH, funding, sym, minNot) {
    // minNot: número (notional de ESTE símbolo, resuelto por el llamador) o mapa {sym: n, _default}
    const mnNum = typeof minNot === 'number' ? minNot : ((minNot && (minNot[sym] ?? minNot._default)) || 5);
    const base = compute(H, btcH, mnNum);
    if (!base) return null;
    const prev = H.length - 2;
    // volumen y liquidez (quote USDT aproximado de las últimas 24h cerradas)
    const v24 = H.slice(prev - 23, prev + 1);
    const liq24 = v24.reduce((s, c) => s + (c.v || 0) * ((c.h + c.l) / 2), 0);
    const volMed = H.slice(prev - 480, prev + 1).reduce((s, c) => s + (c.v || 0), 0) / 480;
    const rvol = volMed > 0 ? (H[prev].v || 0) / volMed : null;
    // funding prevaleciente
    let fundingAct = null, fundingTxt = '—';
    if (funding && funding.length) {
      const iF = lowerBound(funding, H[H.length - 1].t) - 1;
      if (iF >= 0) { fundingAct = funding[iF][1] * 100; fundingTxt = nf2(fundingAct, 4) + '%'; }
    }
    // correlación y beta 30d con BTC
    let corr30 = null, beta30 = null;
    if (btcH && btcH.length >= 31 * 24) {
      let lo = 0, hi = btcH.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (btcH[m].t < H[H.length - 1].t) lo = m + 1; else hi = m; }
      const iB = lo - 1;
      if (iB >= 30 * 24) {
        const rc = [], rb = [];
        for (let d = 1; d <= 30; d++) { const jC = H.length - 30 * 24 + d * 24 - 1; const jB = iB - 30 * 24 + d * 24; if (H[jC] && H[jC - 24] && btcH[jB] && btcH[jB - 24]) { rc.push(Math.log(H[jC].c / H[jC - 24].c)); rb.push(Math.log(btcH[jB].c / btcH[jB - 24].c)); } }
        const mc = rc.reduce((a, x) => a + x, 0) / rc.length, mb = rb.reduce((a, x) => a + x, 0) / rb.length;
        let sxy = 0, sxx = 0, syy = 0;
        for (let k = 0; k < rc.length; k++) { sxy += (rc[k] - mc) * (rb[k] - mb); sxx += (rc[k] - mc) ** 2; syy += (rb[k] - mb) ** 2; }
        corr30 = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
        beta30 = sxx > 0 ? sxy / sxx : null;
      }
    }
    // evidencia de dirección (de los estudios: informe-v2-gridl · autopsia)
    const dir = {
      elegida: 'LARGO',
      familia: 'grid-l: la única familia con expectativa positiva en ambas mitades (+1,66/+1,83 desc → +0,41/+0,90 val sem-pond sobre margen)',
      descartadas: [
        { op: 'CORTO', razon: 'perdedor consistente en ambas mitades (−0,13 desc → −0,80 val por notional)' },
        { op: 'NEUTRO', razon: 'perdedor consistente en ambas mitades (−0,66 desc → −1,15 val); solo "menos malo"' },
      ],
    };
    // riesgo documentado
    const riesgos = [];
    if (base.atrRatio !== null && base.atrRatio > 1.5) riesgos.push('ATR > 1,5× media 30d: espiga validada como perdedora');
    if (base.ret24 <= -2) riesgos.push('ret 24h ≤ −2%: comprar desplomes validado como perdedor');
    if (liq24 < 1e6) riesgos.push('liquidez 24h < 1M USDT: ejecución más frágil');
    if (fundingAct !== null && fundingAct > 0.05) riesgos.push('funding > 0,05%: largos aglomerados pagando mucho');
    return {
      sym, P0: base.P0, rsi14: base.rsi14, bb_pb: base.bb_pb, bb_w: base.bb_w, z20: base.z20, atrRatio: base.atrRatio, atrD: base.atrD, sma20rel: base.sma20rel, sma50rel: base.sma50rel, slope20: base.slope20, ret24: base.ret24, ret7: base.ret7, btc_dd30: base.btc_dd30, btc_ret7: base.btc_ret7, btc_ret30: base.btc_ret30, btc_rsi14: base.btc_rsi14, contextos: base.contextos, trampas: base.trampas, score: base.score, lo2: base.lo2, hi2: base.hi2, N2: base.N2, margen2: base.margen2, paso2: base.paso2,
      liq24, rvol, fundingAct, fundingTxt, corr30, beta30, dir, riesgos,
    };
  }
  function nf2(v, d) { return new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); }
  /* índice del primer elemento con t >= x (búsqueda binaria) */
  function lowerBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][0] < x) lo = m + 1; else hi = m; } return lo; }
  return { compute, recomienda: (H, btcH, minNot) => compute(H, btcH, minNot), veredicto, estudio };
})();
window.INDV2 = INDV2;
