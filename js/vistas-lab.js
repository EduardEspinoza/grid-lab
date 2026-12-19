'use strict';
/* Vistas: escáner top 100 y laboratorio masivo (datos, ejecución, validación cruzada, sugerencia).
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

/* ================= escáner del top 100 ================= */
let opScanStopFlag = false;
$('opScanStop').addEventListener('click', () => { opScanStopFlag = true; });
$('opScan').addEventListener('click', async () => {
  if (LAB.running) return; LAB.running = true; opScanStopFlag = false;
  if (!diarioCfg) diarioCfg = await loadGridConfig();
  $('opScan').disabled = true; $('opScanStop').style.display = '';
  try {
    readBase();
    setStatus('Escáner: descargando el top 100 por volumen…');
    const tick = await api('/fapi/v1/ticker/24hr');
    const bad = /(USDC|TUSD|FDUSD|DAI|EUR|BUSD|USDP|SUSD|AEUR)/i;
    const top = tick.filter(t2 => t2.symbol.endsWith('USDT') && !bad.test(t2.symbol)).sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, 100);
    const rows = [];
    // BTC una sola vez (300 días) para el drawdown 30d de todos los escaneos
    let nowH0 = Date.now(); nowH0 -= nowH0 % 3600000;
    const btcH = (await fetchRange('BTCUSDT', '1h', nowH0 - 300 * DAY, nowH0, 300 * 24 + 5)).map(k => ({ t: k.t, c: k.c }));
    for (let i = 0; i < top.length; i++) {
      if (opScanStopFlag) break;
      const sym = top[i].symbol;
      setStatus('Escáner… ' + sym + ' (' + (i + 1) + '/' + top.length + ')');
      $('opScanProg').style.width = (i / top.length * 100) + '%';
      try {
        let nowH2 = Date.now(); nowH2 -= nowH2 % 3600000;
        // indicadores v2 cacheados por moneda (TTL 1 h): evita re-descargar cada escaneo
        let ind = null;
        try { const raw = JSON.parse(localStorage.getItem('gl:v2ind|' + sym) || 'null'); if (raw && raw.ts > Date.now() - 3600e3) ind = raw.ind; } catch (e) { }
        if (!ind) {
          const H = await fetchRange(sym, '1h', nowH2 - 300 * DAY, nowH2, 300 * 24 + 5);
          if (!H || H.length < 260 * 24) { rows.push({ sym, verdict: '🔴 nueva', cls: 'neg', motivo: 'historial insuficiente (< 260 días)', price: 0 }); await new Promise(r => setTimeout(r, 60)); renderScan(rows, top.length, i + 1); continue; }
          ind = INDV2.compute(H, btcH);
          try { localStorage.setItem('gl:v2ind|' + sym, JSON.stringify({ ts: Date.now(), ind })); } catch (e) { }
        }
        if (!ind) { rows.push({ sym, verdict: '🔴 nueva', cls: 'neg', motivo: 'historial insuficiente', price: 0 }); }
        else {
          const P0 = ind.P0;
          const contexts = (ind.contextos || []).map(c => c.txt).join(' · ');
          const trampas = (ind.trampas || []).join('; ');
          // estricto: el contexto GLOBAL de BTC no abre verdes por sí solo; el verde exige
          // contexto de la MONEDA (sobreextendida/squeeze) + aval OOS positivo registrado
          const AVAL = (diarioCfg && diarioCfg.avalOOS) || {};
          const aval = AVAL[sym];
          const conMoneda = (ind.contextos || []).filter(c => c.id !== 'btc-dd');
          const globalCtx = (ind.contextos || []).filter(c => c.id === 'btc-dd').map(c => c.txt);
          let verdict, cls, motivo;
          if (trampas.length) { verdict = '🔴 no'; cls = 'neg'; motivo = 'trampa: ' + trampas; }
          else if (conMoneda.length === 0) { verdict = '🔴 no'; cls = 'neg'; motivo = 'sin contexto validado de la moneda' + (globalCtx.length ? ' (solo contexto global BTC: ' + globalCtx + ')' : ''); }
          else if (!(aval > 0)) { verdict = '🔵 candidato paper'; cls = 'muted'; motivo = 'contexto de moneda: ' + conMoneda.map(c => c.txt).join(' · ') + (globalCtx.length ? ' · amplificado por: ' + globalCtx : '') + ' · sin aval OOS positivo — solo investigación'; }
          else { verdict = '🟢 recomendada'; cls = 'pos'; motivo = 'contexto de moneda: ' + conMoneda.map(c => c.txt).join(' · ') + (globalCtx.length ? ' · amplificado por: ' + globalCtx : '') + ' · aval OOS +' + nf(aval, 2); }
          rows.push({ sym, price: P0, verdict, cls, motivo, bb: ind.bb_pb, rsi: ind.rsi14, atrR: ind.atrRatio, btcdd: ind.btc_dd30, score: ind.score, aval: aval !== undefined && aval !== null ? +aval.toFixed(2) : null });
        }
      } catch (e) { rows.push({ sym, verdict: '⚠ error', cls: 'neg', msg: (e.message || '').slice(0, 60) }); }
      await new Promise(r => setTimeout(r, 60));
      renderScan(rows, top.length, i + 1);
    }
    renderScan(rows, top.length, top.length, true);
    LAB.running = false; $('opScan').disabled = false; $('opScanStop').style.display = 'none';
    setStatus('✔ escáner completado');
  } catch (e) { LAB.running = false; $('opScan').disabled = false; $('opScanStop').style.display = 'none'; showError(e.message); }
});
function renderScan(rows, total, done, final) {
  const order = { '🟢 recomendada': 0, '🔵 candidato paper': 1, '🔴 no': 2, '🔴 nueva': 3, '⚠ error': 4 };
  const sorted = [...rows].sort((a, b) => { const oa = order[a.verdict] ?? 9, ob = order[b.verdict] ?? 9; if (oa !== ob) return oa - ob; return (b.aval || 0) - (a.aval || 0) || (b.score || 0) - (a.score || 0); });
  const kpi = (l, v) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
  const recs = rows.filter(r => r.verdict === '🟢 recomendada').length;
  const papel = rows.filter(r => r.verdict === '🔵 candidato paper').length;
  const reds = rows.filter(r => r.verdict !== '🟢 recomendada' && r.verdict !== '🔵 candidato paper').length;
  let html = `<div class="kpis">${kpi('🟢 recomendadas (aval OOS + contexto de moneda)', recs)}${kpi('🔵 candidatos paper (sin aval)', papel)}${kpi('🔴 no abrir', reds)}${kpi('Analizados', done + ' / ' + total)}</div>`;
  html += `<div class="scroll"><table><thead><tr><th>Moneda</th><th>Precio</th><th>Boll %B</th><th>RSI-14</th><th>ATR ratio</th><th>BTC DD-30d</th><th>Aval OOS</th><th>Veredicto</th><th></th></tr></thead><tbody>`;
  sorted.forEach(r => {
    let extra = '';
    if (r.verdict === '⚠ error') extra = `<div class="small">${r.msg || ''}</div>`;
    else if (r.motivo) extra = `<div class="small">${r.motivo}</div>`;
    const precioTxt = r.price === 0 ? '—' : (r.price < 0.1 ? nf(r.price, 6) : nf(r.price, 2));
    const link = `<button class="mini" onclick="window.open(location.origin+location.pathname+'?sym=${r.sym}')">análisis ↗</button>`;
    html += `<tr><td><b>${r.sym}</b></td><td>${precioTxt}</td><td>${r.bb !== undefined && r.bb !== null ? nf(r.bb, 2) : '—'}</td><td>${r.rsi !== undefined && r.rsi !== null ? nf(r.rsi, 0) : '—'}</td><td>${r.atrR !== undefined && r.atrR !== null ? nf(r.atrR, 2) + '×' : '—'}</td><td>${r.btcdd !== undefined && r.btcdd !== null ? nf(r.btcdd, 0) + '%' : '—'}</td><td>${r.aval !== null && r.aval !== undefined ? (r.aval > 0 ? '+' : '') + nf(r.aval, 2) : '—'}</td><td class="${r.cls}"><b>${r.verdict}</b>${extra}</td><td>${link}</td></tr>`;
  });
  html += '</tbody></table></div><div class="small">🟢 = contexto validado de la PROPIA moneda (sobreextendida/squeeze) + aval OOS positivo + sin trampas: lo único en verde. 🔵 = cumple contextos pero sin aval OOS aprobado: solo paper/investigación. 🔴 = resto, con motivo. «BTC drawdown ≥ 20%» es contexto global y aparece como amplificador, no abre verdes por sí solo. Todo es candidato de investigación validado en dos mitades — no avales de dinero real hasta que el walk-forward pre-registrado cumpla.</div>';
  $('opScanOut').innerHTML = html;
}

const LAB = { bnb: null, btc: null, fund: [], pairs: null, pairT: null, atr: null, dayMin: null, dayMax: null, dayRet: null, dayT: null, rows: [], running: false };

$('labLoad').addEventListener('click', async () => {
  try {
    readBase();
    const from = Date.UTC(2024, 0, 1);
    const key = 'gl:lab2024';
    let cached = null;
    try { const raw = localStorage.getItem(key); if (raw) { const o = JSON.parse(raw); if (o && o.bnb && o.bnb.length > 1000) cached = o; } } catch (e) { }
    if (cached) {
      LAB.bnb = cached.bnb.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
      LAB.btc = cached.btc.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));
      LAB.fund = (cached.fund || []).map(r => ({ t: r[0], r: r[1] }));
      $('labCache').textContent = `caché cargada (${nf(LAB.bnb.length, 0)} velas, guardada ${nf((Date.now() - cached.ts) / 3600e3, 1)} h)`;
      labPrecompute();
      setStatus('✔ datos desde caché local');
      return;
    }
    setStatus('Descargando 1h 2024→hoy: BNB…');
    const bnb = await fetchRange('BNBUSDT', '1h', from, Date.now(), 100000);
    setStatus('Descargando BTC…');
    const btc = await fetchRange('BTCUSDT', '1h', from, Date.now(), 100000);
    setStatus('Descargando funding…');
    const fund = await fetchFunding('BNBUSDT', from, Date.now()).catch(() => []);
    LAB.bnb = bnb; LAB.btc = btc; LAB.fund = fund;
    try {
      localStorage.setItem(key, JSON.stringify({
        ts: Date.now(),
        bnb: bnb.map(r => [r.t, r.o, r.h, r.l, r.c]), btc: btc.map(r => [r.t, r.o, r.h, r.l, r.c]), fund: fund.map(r => [r.t, r.r])
      }));
      $('labCache').textContent = `caché guardada (${nf(bnb.length, 0)} velas BNB, ${nf(btc.length, 0)} BTC)`;
    } catch (e) { $('labCache').textContent = '⚠ caché no cabía en el navegador; se usará memoria de sesión'; }
    labPrecompute();
    setStatus('✔ datos listos: ' + nf(bnb.length, 0) + ' velas BNB, ' + nf(btc.length, 0) + ' BTC');
  } catch (e) { showError(e.message); }
});
$('labClear').addEventListener('click', () => { try { localStorage.removeItem('gl:lab2024'); } catch (e) { } $('labCache').textContent = 'caché borrada'; });
async function labAssetData(sym, from, to) {
  const key = 'gl:labX|' + sym + '|' + from + '|' + to;
  try {
    const raw = localStorage.getItem(key); if (raw) {
      const o = JSON.parse(raw);
      if (o && o.H && o.H.length > 1000) { return { H: o.H.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] })), B: o.B.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] })), F: (o.F || []).map(r => ({ t: r[0], r: r[1] })) }; }
    }
  } catch (e) { }
  const H = await fetchRange(sym, '1h', from, to - 1, 100000);
  const B = await fetchRange('BTCUSDT', '1h', from, to - 1, 100000);
  const F = await fetchFunding(sym, from, to - 1).catch(() => []);
  try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), H: H.map(r => [r.t, r.o, r.h, r.l, r.c]), B: B.map(r => [r.t, r.o, r.h, r.l, r.c]), F: F.map(r => [r.t, r.r]) })); } catch (e) { }
  return { H, B, F };
}
async function labRunVariants(H, pre, margin, tA, tB, nWin, maker, taker, variants) {
  const pairs = pre.pairs, pairT = pre.pairT, atrArr = pre.atr, atrM30 = pre.atrMean30, dMin = pre.dayMin, dMax = pre.dayMax, dRet = pre.dayRet, dT = pre.dayT, bnbT = pre.bnbT, fund = pre.fund, fundT = pre.fundT;
  const sizing = 'binance', hor = 7, cpd = 24, mmr = 0.005, closeOnExit = true;
  const rnd = mulberry32(4242);
  const rows = [];
  const CH = 400;
  let done = 0;
  while (done < nWin) {
    const end = Math.min(nWin, done + CH);
    for (let k = done; k < end; k++) {
      const t = tA + rnd() * (tB - tA);
      const i0 = lbIdx(bnbT, t), i1 = Math.min(i0 + hor * cpd, H.length);
      const C = H.slice(i0, i1);
      if (C.length < hor * cpd * 0.8) continue;
      const P0 = C[0].o;
      const p0 = lbIdx(pairT, t - 60 * DAY), p1 = lbIdx(pairT, t - 1);
      let nb = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0;
      for (let j = p1 - 1; j >= p0 && nb < 400; j -= 4) { const x = pairs[j][1], y = pairs[j][0]; nb++; Sx += x; Sy += y; Sxx += x * x; Sxy += x * y; }
      let beta = 0.5;
      if (nb >= 24) { const mx = Sx / nb, my = Sy / nb; const vxx = Sxx / nb - mx * mx, vxy = Sxy / nb - mx * my; beta = vxx > 1e-12 ? vxy / vxx : 0.5; }
      const reg = trendStat(H.slice(Math.max(0, i0 - 168), i0), 7);
      const atr = i0 > 0 ? atrArr[i0 - 1] : atrArr[0];
      if (atr <= (i0 >= 720 ? atrM30[i0 - 1] : atr)) continue;
      const d0 = lbIdx(dT, t - 180 * DAY), d1 = lbIdx(dT, t - hor * DAY + 3600e3);
      if (d1 - d0 < 60) continue;
      const sl2 = dMin.slice(d0, d1), sh2 = dMax.slice(d0, d1), sr2 = dRet.slice(d0, d1);
      const q = (arr, p2) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p2 * (s.length - 1))))]; };
      const loF = q(sl2, .10), hiF = q(sh2, .90);
      const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
      if (hi <= lo) continue;
      const f0 = lbIdx(fundT, t), f1 = lbIdx(fundT, t + hor * DAY);
      const fW = fund.slice(f0, f1);
      for (const v of variants) {
        const nMax = Math.max(5, Math.min(490, Math.floor(margin * 1.2 / 10)));
        const N = Math.max(5, Math.min(nMax, Math.round(v.mul * (hi - lo) / Math.max(atr, 1e-9))));
        const sim = simulate(C, { lo, hi, N, mode: v.mode, leverage: v.lev, margin, sizing, closeOnExit, maker, taker, mmr, itv: '1h', snapDays: [hor], keepDetail: false, audit: false, fund: fW, sl: v.sl, tp: 0 });
        const aEnd = C[C.length - 1].c;
        const finDay = sim.liqDay !== null ? sim.liqDay : (sim.slDay !== null ? sim.slDay : (sim.tpDay !== null ? sim.tpDay : (sim.exDay !== null ? sim.exDay : hor)));
        rows.push({
          t, P0, mode: v.mode, mul: v.mul, slPct: +(v.sl * 100).toFixed(0), leverage: v.lev, N, lo, hi, fin: sim.endReason, finDay, pnl: sim.pnlEnd, aEnd,
          movePct: +((aEnd / P0 - 1) * 100).toFixed(2), beta: +beta.toFixed(2), trendT: reg.t, regime: reg.dir,
          atrPct: +((atr / P0) * 100).toFixed(2), widthPct: +(((hi - lo) / P0) * 100).toFixed(1),
          funding: +(sim.fundingPaid || 0).toFixed(2), pairs: sim.pairs, minEq: sim.minEq
        });
      }
    }
    done = end;
    $('labProg').style.width = (done / nWin * 100) + '%';
    $('labStatus').textContent = 'Simulando… ' + nf(done, 0) + ' / ' + nf(nWin, 0) + ' ventanas × ' + variants.length + ' variantes';
    await new Promise(r => setTimeout(r, 0));
  }
  return rows;
}
$('labCross').addEventListener('click', async () => {
  try {
    readBase();
    if (LAB.running) return; LAB.running = true;
    const pr = v => nf(v * 100, 0) + '%';
    const specs = [
      ['BTCUSDT', Date.UTC(2020, 2, 1), Date.UTC(2022, 2, 1)],
      ['ETHUSDT', Date.UTC(2021, 5, 1), Date.UTC(2023, 5, 1)],
      ['SOLUSDT', Date.UTC(2022, 5, 1), Date.UTC(2024, 5, 1)],
      ['LTCUSDT', Date.UTC(2023, 5, 1), Date.UTC(2025, 5, 1)],
      ['XRPUSDT', Date.UTC(2024, 5, 1), Date.UTC(2026, 5, 1)],
    ];
    LAB.cross = [];
    for (const [sym, from, to] of specs) {
      setStatus('Validación cruzada · ' + sym + ': descargando velas…');
      const d = await labAssetData(sym, from, to);
      if (d.H.length < 5000) { LAB.cross.push({ sym, from, to, err: 'sin datos suficientes' }); continue; }
      setStatus('Validación cruzada · ' + sym + ': precomputando y simulando…');
      const pre = labPre(d.H, d.B, d.F);
      const rows = await labRunVariants(d.H, pre, 200, from + 60 * DAY, to - 7 * DAY, 2000, 0.00018, 0.00045, [{ mode: 'long', mul: 0.6, sl: 0.5, lev: 2 }]);
      LAB.cross.push({ sym, from, to, rows });
      LAB.rows = rows; labRender(200, 7, 2, 0, 'Validación cruzada · ' + sym + ' · ' + dmy(from) + ' → ' + dmy(to) + ' · perfil validado');
      await new Promise(r => setTimeout(r, 50));
    }
    LAB.running = false;
    let html = `<div class="card"><h3>Validación cruzada — resumen</h3><table><thead><tr><th>Activo</th><th>Rango</th><th>Ventanas</th><th>Media/grid</th><th>Ganadores</th><th>Suma</th><th>Liq</th><th>Peor</th></tr></thead><tbody>`;
    let pool = [];
    LAB.cross.forEach(c => {
      if (c.err) { html += `<tr><td>${c.sym}</td><td colspan="7" class="muted">${c.err}</td></tr>`; return; }
      const pnl = c.rows.map(r => r.pnl), mean = pnl.reduce((s, v) => s + v, 0) / pnl.length;
      const win = pnl.filter(v => v > 0).length, liq = c.rows.filter(r => r.fin === 'liq').length, worst = Math.min(...pnl);
      html += `<tr><td>${c.sym}</td><td class="small">${dmy(c.from)} → ${dmy(c.to)}</td><td>${pnl.length}</td><td class="${pctCls(mean)}">${(mean > 0 ? '+' : '') + nf(mean, 2)}</td><td>${pr(win / pnl.length)}</td><td class="${pctCls(mean)}">${(mean > 0 ? '+' : '') + nf(pnl.reduce((s, v) => s + v, 0), 1)}</td><td>${liq}</td><td class="neg">${nf(worst, 1)}</td></tr>`;
      pool = pool.concat(pnl);
    });
    const pm = pool.reduce((s, v) => s + v, 0) / Math.max(1, pool.length);
    html += `<tr><td><b>POOL</b></td><td>—</td><td>${pool.length}</td><td class="${pctCls(pm)}"><b>${(pm > 0 ? '+' : '') + nf(pm, 2)}</b></td><td>${pr(pool.filter(v => v > 0).length / Math.max(1, pool.length))}</td><td class="${pctCls(pm)}"><b>${(pm > 0 ? '+' : '') + nf(pool.reduce((s, v) => s + v, 0), 1)}</b></td><td>—</td><td>—</td></tr>`;
    html += '</tbody></table>';
    html += `<div class="small">El perfil validado se probó en cinco activos y cinco rangos escalonados, ninguno usado para diseñarlo. Se juzga por el POOL de todos (sin seleccionar los mejores): media positiva y consistente al añadir activos = señal robusta; si solo funcionara en una selección a posteriori, sería ruido.</div></div>`;
    $('labCrossOut').innerHTML = html;
    setStatus('✔ validación cruzada completada');
  } catch (e) { LAB.running = false; showError(e.message); }
});
$('labSug').addEventListener('click', async () => {
  try {
    readBase();
    if (LAB.running) return; LAB.running = true;
    const sym = $('sug_sym').value.trim().toUpperCase();
    const from = Date.parse($('sug_from').value + 'T00:00:00Z'), to = Date.parse($('sug_to').value + 'T00:00:00Z');
    const nPh = Math.max(100, Math.min(5000, Math.round(+$('sug_n').value || 400)));
    if (!from || !to || to - from < 120 * DAY) throw new Error('rango de fechas inválido (mínimo ~4 meses)');
    const mv = +$('lab_maker').value, tv = +$('lab_taker').value;
    const maker = isNaN(mv) ? 0.00018 : mv / 100, taker = isNaN(tv) ? 0.00045 : tv / 100;
    const variants = [
      { mode: 'long', mul: 0.6, sl: 0.5, lev: 2 }, { mode: 'long', mul: 1.3, sl: 0.5, lev: 2 },
      { mode: 'short', mul: 0.6, sl: 0.5, lev: 2 }, { mode: 'short', mul: 1.3, sl: 0.5, lev: 2 },
      { mode: 'neutral', mul: 0.6, sl: 0.5, lev: 2 }, { mode: 'neutral', mul: 1.3, sl: 0.5, lev: 2 },
    ];
    setStatus('Sugerencia · ' + sym + ': descargando velas…');
    const d = await labAssetData(sym, from, to);
    if (d.H.length < 5000) throw new Error('sin datos suficientes para ' + sym + ' en ese rango');
    setStatus('Sugerencia · ' + sym + ': precomputando…');
    const pre = labPre(d.H, d.B, d.F);
    const mid = from + Math.floor((to - from) / 2);
    $('labProg').style.width = '0';
    setStatus('Sugerencia · ' + sym + ': calibrando 6 variantes (1ª mitad)…');
    const calRows = await labRunVariants(d.H, pre, 200, from + 60 * DAY, mid - 7 * DAY, nPh, maker, taker, variants);
    const byV = {};
    calRows.forEach(r => { const k = r.mode + ' · ' + r.mul + '×ATR'; (byV[k] = byV[k] || []).push(r.pnl); });
    const vmap = {}; variants.forEach(v => { vmap[v.mode + ' · ' + v.mul + '×ATR'] = v; });
    const rank = Object.keys(byV).map(k => { const a = byV[k]; return { k, v: vmap[k], mean: a.reduce((s, x) => s + x, 0) / a.length, n: a.length }; }).sort((a, b) => b.mean - a.mean);
    if (!rank.length) throw new Error('sin ventanas válidas en la primera mitad para calibrar');
    setStatus('Sugerencia · ' + sym + ': validando la mejor fuera de muestra (2ª mitad)…');
    const valRows = await labRunVariants(d.H, pre, 200, mid, to - 7 * DAY, nPh, maker, taker, [rank[0].v]);
    if (!valRows.length) throw new Error('sin ventanas válidas en la segunda mitad para validar');
    const vp = valRows.map(r => r.pnl), vm = vp.reduce((s, v) => s + v, 0) / vp.length, vwin = vp.filter(v => v > 0).length;
    const liq = valRows.filter(r => r.fin === 'liq').length, worst = Math.min(...vp);
    const ok = vm > 0;
    let html = `<div class="card"><h3>Candidato de investigación para ${sym} · ${dmy(from)} → ${dmy(to)}</h3>`;
    html += `<div class="${pctCls(vm)}" style="font-size:14px;margin-bottom:10px"><b>Solo para evaluación en papel; no abrir bots con esta sugerencia.</b> Parámetros evaluados: ${rank[0].k} · SL −50% · 2x · cierre al salir. <b>Segunda mitad histórica:</b> media ${vm > 0 ? '+' : ''}${nf(vm, 2)} USDT/grid en ${vp.length} ventanas · ganadores ${pr(vwin / vp.length)} · peor ${nf(worst, 1)} · liquidaciones ${liq}.</div>`;
    html += `<table><thead><tr><th>Variante (calibración 1ª mitad)</th><th>Ventanas</th><th>Media</th></tr></thead><tbody>`;
    rank.forEach(r => { html += `<tr><td>${r.k}${r.k === rank[0].k ? ' <b>← sugerida</b>' : ''}</td><td>${r.n}</td><td class="${pctCls(r.mean)}">${(r.mean > 0 ? '+' : '') + nf(r.mean, 2)}</td></tr>`; });
    html += '</tbody></table>';
    html += `<div class="small">${ok ? 'La variante fue positiva en esta división temporal, pero esto no es una aprobación OOS para operar: las ventanas se solapan y el resultado cubre un solo activo y periodo. Congela los parámetros y exige walk-forward futuro y paper trading antes de considerar una apertura.' : 'La variante tampoco fue positiva en esta división temporal: descártala para este activo/periodo.'} Este resultado no modifica el aval del escáner ni la configuración del diario.</div></div>`;
    $('labSugOut').innerHTML = html;
    LAB.running = false;
    setStatus('✔ sugerencia completada para ' + sym);
  } catch (e) { LAB.running = false; showError(e.message); }
});
$('labOos').addEventListener('click', async () => {
  try {
    readBase();
    if (LAB.running) return;
    const from = Date.UTC(2020, 0, 1), to = Date.UTC(2024, 0, 1);
    if (!LAB.oos) {
      setStatus('Descargando velas 1h 2020–2023 (fuera de muestra)…');
      const bnb = await fetchRange('BNBUSDT', '1h', from, to - 1, 100000);
      const btc = await fetchRange('BTCUSDT', '1h', from, to - 1, 100000);
      const fund = await fetchFunding('BNBUSDT', from, to - 1).catch(() => []);
      if (bnb.length < 8000) throw new Error('sin datos suficientes 2020–2023');
      LAB.oos = { bnb, btc, fund };
    }
    setStatus('Precomputando 2020–2023…');
    const pre = labPre(LAB.oos.bnb, LAB.oos.btc, LAB.oos.fund);
    const margin = Math.max(1, +$('lab_margin').value || 200);
    const mv = +$('lab_maker').value, tv = +$('lab_taker').value;
    const rows = await labRunProfile(LAB.oos.bnb, pre, margin, from + 60 * DAY, to - 7 * DAY, 2000, isNaN(mv) ? 0.018 : mv / 100, isNaN(tv) ? 0.045 : tv / 100);
    LAB.rows = rows;
    labRender(margin, 7, 2, 0, 'FUERA DE MUESTRA 2020–2023 · perfil validado: largo · 0.6×ATR · SL −50% · 2x');
    setStatus('✔ validación OOS: ' + nf(rows.length, 0) + ' ventanas');
  } catch (e) { showError(e.message); }
});
async function labRunProfile(H, pre, margin, tA, tB, nWin, maker, taker) {
  const pairs = pre.pairs, pairT = pre.pairT, atrArr = pre.atr, atrM30 = pre.atrMean30, dMin = pre.dayMin, dMax = pre.dayMax, dRet = pre.dayRet, dT = pre.dayT, bnbT = pre.bnbT, fund = pre.fund, fundT = pre.fundT;
  const sizing = 'binance', hor = 7, cpd = 24, mmr = 0.005, closeOnExit = true, levFix = 2, atrMul = 0.6, slP = 0.5;
  const rnd = mulberry32(555);
  const rows = [];
  const CH = 400;
  let done = 0;
  while (done < nWin) {
    const end = Math.min(nWin, done + CH);
    for (let k = done; k < end; k++) {
      const t = tA + rnd() * (tB - tA);
      const i0 = lbIdx(bnbT, t), i1 = Math.min(i0 + hor * cpd, H.length);
      const C = H.slice(i0, i1);
      if (C.length < hor * cpd * 0.8) continue;
      const P0 = C[0].o;
      const p0 = lbIdx(pairT, t - 60 * DAY), p1 = lbIdx(pairT, t - 1);
      let nb = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0;
      for (let j = p1 - 1; j >= p0 && nb < 400; j -= 4) { const x = pairs[j][1], y = pairs[j][0]; nb++; Sx += x; Sy += y; Sxx += x * x; Sxy += x * y; }
      let beta = 0.5;
      if (nb >= 24) { const mx = Sx / nb, my = Sy / nb; const vxx = Sxx / nb - mx * mx, vxy = Sxy / nb - mx * my; beta = vxx > 1e-12 ? vxy / vxx : 0.5; }
      const reg = trendStat(H.slice(Math.max(0, i0 - 168), i0), 7);
      const atr = i0 > 0 ? atrArr[i0 - 1] : atrArr[0];
      if (atr <= (i0 >= 720 ? atrM30[i0 - 1] : atr)) continue;
      const d0 = lbIdx(dT, t - 180 * DAY), d1 = lbIdx(dT, t - hor * DAY + 3600e3);
      if (d1 - d0 < 60) continue;
      const sl2 = dMin.slice(d0, d1), sh2 = dMax.slice(d0, d1), sr2 = dRet.slice(d0, d1);
      const q = (arr, p2) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p2 * (s.length - 1))))]; };
      const loF = q(sl2, .10), hiF = q(sh2, .90);
      const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
      if (hi <= lo) continue;
      const nMax = Math.max(5, Math.min(490, Math.floor(margin * levFix / 10)));
      const N = Math.max(5, Math.min(nMax, Math.round(atrMul * (hi - lo) / Math.max(atr, 1e-9))));
      const f0 = lbIdx(fundT, t), f1 = lbIdx(fundT, t + hor * DAY);
      const fW = fund.slice(f0, f1);
      const sim = simulate(C, { lo, hi, N, mode: 'long', leverage: levFix, margin, sizing, closeOnExit, maker, taker, mmr, itv: '1h', snapDays: [hor], keepDetail: false, audit: false, fund: fW, sl: slP, tp: 0 });
      const aEnd = C[C.length - 1].c;
      const finDay = sim.liqDay !== null ? sim.liqDay : (sim.slDay !== null ? sim.slDay : (sim.tpDay !== null ? sim.tpDay : (sim.exDay !== null ? sim.exDay : hor)));
      rows.push({
        t, P0, mode: 'long', mul: atrMul, slPct: 50, leverage: levFix, N, lo, hi, fin: sim.endReason, finDay, pnl: sim.pnlEnd, aEnd,
        movePct: +((aEnd / P0 - 1) * 100).toFixed(2), beta: +beta.toFixed(2), trendT: reg.t, regime: reg.dir,
        atrPct: +((atr / P0) * 100).toFixed(2), widthPct: +(((hi - lo) / P0) * 100).toFixed(1),
        staysP: 0, upShare: 0, funding: +(sim.fundingPaid || 0).toFixed(2), pairs: sim.pairs, minEq: sim.minEq
      });
    }
    done = end;
    $('labProg').style.width = (done / nWin * 100) + '%';
    $('labStatus').textContent = 'Simulando perfil validado… ' + nf(done, 0) + ' / ' + nf(nWin, 0);
    await new Promise(r => setTimeout(r, 0));
  }
  return rows;
}

$('labRun').addEventListener('click', () => { if (!LAB.running) labStart(); });
async function labStart() {
  try {
    if (!LAB.bnb || LAB.bnb.length < 2000) throw new Error('primero descarga los datos');
    if (LAB.running) return;
    const nWin = Math.max(100, Math.min(200000, Math.round(+$('lab_n').value || 2000)));
    const margin = Math.max(1, +$('lab_margin').value || 200);
    const mMV = +$('lab_maker').value, mTV = +$('lab_taker').value;
    const maker = isNaN(mMV) ? 0.00018 : mMV / 100, taker = isNaN(mTV) ? 0.00045 : mTV / 100, mmr = 0.005, closeOnExit = $('lab_close').checked, sizing = 'binance', hor = 7, cpd = 24;
    const levFix = Math.max(1, +$('lab_lev').value || 20);
    const slP = Math.max(0, (+$('lab_sl').value || 0)) / margin;
    const tpP = Math.max(0, (+$('lab_tp').value || 0)) / margin;
    const atrMul = Math.max(0.2, +$('lab_atrmul').value || 1.3);
    const volFilter = $('lab_vol').checked;
    const modes = ['long', 'short', 'neutral'];
    const muls = [...new Set([atrMul, 1.3])];
    const sls = [...new Set([slP, slP / 2])];
    const tot = nWin * modes.length * muls.length * sls.length;
    const H = LAB.bnb, pairs = LAB.pairs, pairT = LAB.pairT, atrArr = LAB.atr, dMin = LAB.dayMin, dMax = LAB.dayMax, dRet = LAB.dayRet, dT = LAB.dayT, fund = LAB.fund, fundT = LAB.fundT, bnbT = LAB.bnbT;
    const tStart = H[0].t + 60 * DAY, tEnd = H[H.length - 1].t - hor * DAY;
    if (tEnd <= tStart) throw new Error('periodo insuficiente');
    const rnd = mulberry32(777);
    LAB.rows = []; LAB.running = true;
    let nSkippedVol = 0;
    $('labRun').disabled = true;
    const CH = 500;
    for (let done = 0; done < tot; done += CH) {
      const end = Math.min(tot, done + CH);
      for (let k = done; k < end; k++) {
        const t = tStart + rnd() * (tEnd - tStart);
        const i0 = lbIdx(bnbT, t), i1 = Math.min(i0 + hor * cpd, H.length);
        const C = H.slice(i0, i1);
        if (C.length < hor * cpd * 0.8) continue;
        const P0 = C[0].o;
        // beta BNB/BTC (submuestreo cada 4 pares, lookback 60 días)
        const p0 = lbIdx(pairT, t - 60 * DAY), p1 = lbIdx(pairT, t - 1);
        let nb = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0;
        for (let j = p1 - 1; j >= p0 && nb < 400; j -= 4) { const x = pairs[j][1], y = pairs[j][0]; nb++; Sx += x; Sy += y; Sxx += x * x; Sxy += x * y; }
        let beta = 0.5;
        if (nb >= 24) { const mx = Sx / nb, my = Sy / nb; const vxx = Sxx / nb - mx * mx, vxy = Sxy / nb - mx * my; beta = vxx > 1e-12 ? vxy / vxx : 0.5; }
        // régimen (tendencia 7 días previos)
        const reg = trendStat(H.slice(Math.max(0, i0 - 168), i0), 7);
        const atr = i0 > 0 ? atrArr[i0 - 1] : atrArr[0];
        if (volFilter && atr <= (i0 >= 720 ? LAB.atrMean30[i0 - 1] : atr)) { nSkippedVol++; continue; }
        // cuantiles históricos del horizonte (trailing 180 días)
        const d0 = lbIdx(dT, t - 180 * DAY), d1 = lbIdx(dT, t - hor * DAY + 3600e3);
        if (d1 - d0 < 60) continue;
        const sl2 = dMin.slice(d0, d1), sh2 = dMax.slice(d0, d1), sr2 = dRet.slice(d0, d1);
        const q = (arr, p2) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p2 * (s.length - 1))))]; };
        const loF = q(sl2, .10), hiF = q(sh2, .90), p5min = q(sl2, .05), p95max = q(sh2, .95);
        const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
        if (hi <= lo) continue;
        let stays = 0, ups = 0;
        for (let j = 0; j < sl2.length; j++) { if (sl2[j] >= loF && sh2[j] <= hiF) stays++; if (sr2[j] > 0) ups++; }
        const staysP = sl2.length ? stays / sl2.length : 0.7;
        const upShare = sr2.length ? ups / sr2.length : 0.5;
        const nMax = Math.max(5, Math.min(490, Math.floor(margin * levFix / 10)));
        const f0 = lbIdx(fundT, t), f1 = lbIdx(fundT, t + hor * DAY);
        const fW = fund.slice(f0, f1);
        const aEnd = C[C.length - 1].c;
        for (const mul of muls) {
          const N = Math.max(5, Math.min(nMax, Math.round(mul * (hi - lo) / Math.max(atr, 1e-9))));
          for (const slF of sls) {
            for (const mode of modes) {
              const sim = simulate(C, { lo, hi, N, mode, leverage: levFix, margin, sizing, closeOnExit, maker, taker, mmr, itv: '1h', snapDays: [hor], keepDetail: false, audit: false, fund: fW, sl: slF, tp: 0 });
              const finDay = sim.liqDay !== null ? sim.liqDay : (sim.slDay !== null ? sim.slDay : (sim.tpDay !== null ? sim.tpDay : (sim.exDay !== null ? sim.exDay : hor)));
              LAB.rows.push({
                t, P0, mode, mul: +mul.toFixed(2), slPct: +(slF * 100).toFixed(0), leverage: levFix, N, lo, hi, fin: sim.endReason, finDay, pnl: sim.pnlEnd, aEnd,
                movePct: +((aEnd / P0 - 1) * 100).toFixed(2), beta: +beta.toFixed(2), trendT: reg.t, regime: reg.dir,
                atrPct: +((atr / P0) * 100).toFixed(2), widthPct: +(((hi - lo) / P0) * 100).toFixed(1),
                staysP: +(staysP * 100).toFixed(0), upShare: +(upShare * 100).toFixed(0),
                funding: +(sim.fundingPaid || 0).toFixed(2), pairs: sim.pairs, minEq: sim.minEq
              });
            }
          }
        }
      }
      $('labProg').style.width = (end / tot * 100) + '%';
      $('labStatus').textContent = 'Simulando… ' + nf(end, 0) + ' / ' + nf(tot, 0);
      await new Promise(r => setTimeout(r, 0));
    }
    LAB.running = false; $('labRun').disabled = false;
    $('labProg').style.width = '100%';
    labRender(margin, hor, levFix, nSkippedVol);
    setStatus('✔ laboratorio: ' + nf(LAB.rows.length, 0) + ' simulaciones');
  } catch (e) { LAB.running = false; $('labRun').disabled = false; showError(e.message); }
}
function labRender(margin, hor, lev, nSkVol, label) {
  const R = LAB.rows, out = $('labOut');
  if (!R.length) { out.innerHTML = '<div class="small">Sin simulaciones.</div>'; return; }
  const kpi = (l, v) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
  const pnl = R.map(r => r.pnl);
  const sum = pnl.reduce((s, v) => s + v, 0), mean = sum / R.length;
  const win = R.filter(r => r.pnl > 0).length;
  const medV = med(pnl), worst10 = [...pnl].sort((a, b) => a - b).slice(0, 10).reduce((s, v) => s + v, 0);
  const fSl = R.filter(r => r.fin === 'sl').length, fLiq = R.filter(r => r.fin === 'liq').length, fTp = R.filter(r => r.fin === 'tp').length, fEx = R.filter(r => r.fin === 'salida').length, fH = R.length - fSl - fTp - fLiq - fEx;
  const pr = v => nf(v * 100, 0) + '%';
  let html = `<div class="card"><h3>${label ? label + ' · ' : ''}Consolidado — ${nf(R.length, 0)} simulaciones de ${hor} días (margen ${nf(margin, 0)} USDT, ${lev}x${nSkVol ? `, ${nf(nSkVol, 0)} descartadas por volatilidad baja` : ''})</h3>`;
  html += `<div class="${pctCls(mean)}" style="font-size:14px;margin-bottom:10px"><b>Veredicto:</b> acumulado <b>${(sum > 0 ? '+' : '') + nf(sum, 1)} USDT</b> (media ${(mean > 0 ? '+' : '') + nf(mean, 2)} por grid) · ganador en ${win} de ${R.length} (${pr(win / R.length)}) · mediana ${(medV > 0 ? '+' : '') + nf(medV, 1)} · liquidaciones ${pr(fLiq / R.length)} · los 10 peores grids suman ${nf(worst10, 1)} USDT.</div>`;
  html += `<div class="kpis">`;
  html += kpi('Media por grid', `<span class="${pctCls(mean)}">${(mean > 0 ? '+' : '') + nf(mean, 2)} USDT</span>`);
  html += kpi('P&L acumulado', `<span class="${pctCls(sum)}">${(sum > 0 ? '+' : '') + nf(sum, 1)} USDT</span>`);
  html += kpi('Ganadores', pr(win / R.length));
  html += kpi('Fin de los grids', `SL ${pr(fSl / R.length)} · salida ${pr(fEx / R.length)} · horizonte ${pr(fH / R.length)} · liq ${pr(fLiq / R.length)}`);
  html += kpi('Peor grid', `<span class="neg">${nf(Math.min(...pnl), 1)} USDT</span>`);
  html += kpi('Mejor grid', `<span class="pos">${nf(Math.max(...pnl), 1)} USDT</span>`);
  html += `</div>`;
  const nMul = new Set(R.map(r => r.mul)).size, nSl = new Set(R.map(r => r.slPct)).size;
  const modeN = { long: 'largo', short: 'corto', neutral: 'neutro' };
  const combos = {};
  R.forEach(r => { const k = modeN[r.mode] + ' · ' + r.mul + '×ATR · SL −' + r.slPct + '%'; (combos[k] = combos[k] || []).push(r.pnl); });
  let cHtml = `<div class="card"><h4>Combinaciones probadas sobre las mismas ventanas</h4><table><thead><tr><th>Combinación</th><th>n</th><th>Media</th><th>Ganadores</th><th>Suma</th></tr></thead><tbody>`;
  Object.keys(combos).map(k => ({ k, a: combos[k], mean: combos[k].reduce((s, v) => s + v, 0) / combos[k].length })).sort((a, b) => b.mean - a.mean).forEach(o => {
    cHtml += `<tr><td>${o.k}</td><td>${o.a.length}</td><td class="${pctCls(o.mean)}">${(o.mean > 0 ? '+' : '') + nf(o.mean, 2)}</td><td>${pr(o.a.filter(v => v > 0).length / o.a.length)}</td><td class="${pctCls(o.mean)}">${(o.mean > 0 ? '+' : '') + nf(o.a.reduce((s, v) => s + v, 0), 1)}</td></tr>`;
  });
  cHtml += '</tbody></table><div class="small">Comparación apareada: todas las variantes corren sobre exactamente las mismas ventanas. Elegir la mejor combinación EN esta muestra sería sobreajuste; lo válido es ver si alguna supera de forma consistente y por qué (véase el análisis del mejor modo por ventana).</div></div>';
  function factorTable(title, keyFn) {
    const g = {};
    R.forEach(r => { const k = keyFn(r); (g[k] = g[k] || []).push(r.pnl); });
    let h = `<div class="card"><h4>${title}</h4><table><thead><tr><th>Grupo</th><th>n</th><th>Media</th><th>Ganadores</th><th>Suma</th></tr></thead><tbody>`;
    Object.keys(g).sort().forEach(k => {
      const a = g[k];
      const m = a.reduce((s, v) => s + v, 0) / a.length, w = a.filter(v => v > 0).length, s = a.reduce((s2, v) => s2 + v, 0);
      h += `<tr><td>${k}</td><td>${a.length}</td><td class="${pctCls(m)}">${(m > 0 ? '+' : '') + nf(m, 2)}</td><td>${pr(w / a.length)}</td><td class="${pctCls(s)}">${(s > 0 ? '+' : '') + nf(s, 1)}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }
  const yearOf = r => String(new Date(r.t).getUTCFullYear());
  const levB = r => r.leverage <= 3 ? '2–3x' : (r.leverage <= 6 ? '4–6x' : (r.leverage <= 9 ? '7–9x' : '10–12x'));
  const regN = r => r.regime === 'up' ? 'alcista' : (r.regime === 'down' ? 'bajista' : 'plano');
  const ws = R.map(r => r.widthPct).sort((a, b) => a - b), ats = R.map(r => r.atrPct).sort((a, b) => a - b);
  const w1 = ws[Math.floor(ws.length / 3)], w2 = ws[Math.floor(2 * ws.length / 3)];
  const a1 = ats[Math.floor(ats.length / 3)], a2 = ats[Math.floor(2 * ats.length / 3)];
  const wB = r => r.widthPct <= w1 ? 'ancho bajo' : (r.widthPct <= w2 ? 'ancho medio' : 'ancho alto');
  const aB = r => r.atrPct <= a1 ? 'vol baja' : (r.atrPct <= a2 ? 'vol media' : 'vol alta');
  html += `<div class="grid2">`;
  html += factorTable('Por modo recomendado', r => r.mode === 'long' ? 'largo' : (r.mode === 'short' ? 'corto' : 'neutro'));
  html += factorTable('Por régimen al iniciar', regN);
  html += factorTable('Por año', yearOf);
  html += factorTable('Por apalancamiento', levB);
  html += factorTable('Por ancho del rango', wB);
  html += factorTable('Por volatilidad (ATR)', aB);
  html += `</div>`;
  html += cHtml;
  // análisis del mejor modo por ventana
  const byWin = {};
  R.forEach(r => { const k = r.mul + '|' + r.slPct; (byWin[k] = byWin[k] || []).push(r); });
  let hHtml = `<div class="card"><h4>¿Qué modo conviene en cada ventana?</h4><table><thead><tr><th>Config (densidad · SL)</th><th>Techo si acertaras el modo</th><th>Mejor modo fijo</th><th>El régimen acierta el mejor</th></tr></thead><tbody>`;
  Object.keys(byWin).sort().forEach(k => {
    const g = byWin[k];
    const win = {}; g.forEach(r => { (win[r.t] = win[r.t] || []).push(r); });
    let ceiling = 0, regOk = 0, regTot = 0;
    const bestCounts = { long: 0, short: 0, neutral: 0 };
    Object.values(win).forEach(g2 => {
      const best = g2.reduce((a, b) => b.pnl > a.pnl ? b : a);
      ceiling += best.pnl; bestCounts[best.mode]++;
      const alignedMode = g2[0].regime === 'up' ? 'long' : (g2[0].regime === 'down' ? 'short' : 'neutral');
      regTot++; if (best.mode === alignedMode) regOk++;
    });
    const bm = { long: [], short: [], neutral: [] };
    g.forEach(r => bm[r.mode].push(r.pnl));
    const bestFixed = Object.keys(bm).map(m => ({ m, mean: bm[m].reduce((s, v) => s + v, 0) / bm[m].length })).sort((a, b) => b.mean - a.mean)[0];
    hHtml += `<tr><td>${k.replace('|', ' · SL −')}%</td><td class="pos">${nf(ceiling, 1)} USDT</td><td>${modeN[bestFixed.m]} (${(bestFixed.mean > 0 ? '+' : '') + nf(bestFixed.mean, 2)})</td><td>${nf(regOk / regTot * 100, 0)}%</td></tr>`;
  });
  hHtml += '</tbody></table><div class="small">«Techo» = suma eligiendo en cada ventana el modo que mejor resultó (visible solo en retrospectiva). «El régimen acierta» = % de ventanas donde el modo alineado con la tendencia fue el mejor; si ronda ~33% es azar puro entre tres opciones y el régimen no predice nada.</div></div>';
  html += hHtml;
  html += `<div class="card"><h3>Descargas</h3><div style="display:flex;gap:10px;flex-wrap:wrap">
    <button id="labCsvGood">Descargar CSV éxitos (${nf(R.filter(r => r.pnl > 0).length, 0)})</button>
    <button class="sec" id="labCsvBad">Descargar CSV fracasos (${nf(R.filter(r => r.pnl <= 0).length, 0)})</button></div>
    <div class="small" style="margin-top:6px">Columnas: fecha ISO, hora UTC, precio entrada, modo, apalancamiento, grids, rango, fin, día de fin, P&L, movimiento del precio, peor patrimonio %, beta, tendencia (t), régimen, ATR %, ancho %, P(se mantiene), sesgo histórico, funding, pares.</div></div>`;
  out.innerHTML = html;
  const rowCsv = r => [iso(r.t), new Date(r.t).toISOString().slice(11, 16), nf(r.P0, 4), r.mode, r.leverage, r.N, r.mul, r.slPct, nf(r.lo, 2), nf(r.hi, 2), r.fin, nf(r.finDay, 2), nf(r.pnl, 2), nf(r.pnl / margin * 100, 2), nf(r.aEnd, 4), r.movePct, r.minEq, r.beta, r.trendT, r.regime, r.atrPct, r.widthPct, r.staysP, r.upShare, r.funding, r.pairs].join(',');
  const dl = (rows2, name) => {
    const head = 'fecha,hora_utc,precio_entrada,modo,apalancamiento,grids,atr_mul,sl_pct,rango_inf,rango_sup,fin,dia_fin,pnl_usdt,pnl_pct_margen,precio_fin,mov_pct,peor_patrimonio_pct,beta,trend_t,regimen,atr_pct,ancho_pct,p_stays,prob_up,funding_usdt,pares';
    const blob = new Blob([head + '\n' + rows2.map(rowCsv).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  };
  $('labCsvGood').addEventListener('click', () => dl(R.filter(r => r.pnl > 0), 'lab-exitosos.csv'));
  $('labCsvBad').addEventListener('click', () => dl(R.filter(r => r.pnl <= 0), 'lab-fracasos.csv'));
}
