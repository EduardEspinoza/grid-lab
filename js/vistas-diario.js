'use strict';
/* Vistas: Operar ahora (veredicto), diario automático y exportaciones.
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

$('opRun').addEventListener('click', opRun);
async function opRun() {
  try {
    readBase();
    if (!diarioCfg) diarioCfg = await loadGridConfig();
    const posInicial = (diarioCfg && diarioCfg.posInicial) || 'si';
    const posInicialTxt = posInicial === 'no' ? 'no' : (posInicial === 'auto' ? 'automática' : 'sí');

    let sym = $('op_sym').value.trim().toUpperCase();
    if (sym && !sym.endsWith('USDT') && !sym.endsWith('USD') && !sym.endsWith('PERP')) sym = sym + 'USDT';
    if (!/^[A-Z0-9]+$/.test(sym)) throw new Error('símbolo inválido');
    setStatus('Analizando ' + sym + '…');
    let nowH = Date.now(); nowH -= nowH % 3600000;
    const d = await labAssetData(sym, nowH - 300 * DAY, nowH);
    if (!d.H || d.H.length < 3000) throw new Error('sin datos suficientes de ' + sym + ' (¿existe el perp en Binance?)');
    const pre = labPre(d.H, d.B, d.F);
    const H = d.H, atr = pre.atr, atrM = pre.atrMean30;
    const atrNow = atr[H.length - 1], atrMedia = atrM[H.length - 1];
    const volOk = atrNow > atrMedia;
    const atrPct = +((atrNow / atrMedia) * 100).toFixed(0);
    const P0 = H[H.length - 1].c;
    // distribución del horizonte (7d, trailing 180d)
    const dT = pre.dayT;
    const tEnd = nowH - 7 * DAY;
    const d0 = lbIdx(dT, tEnd - 180 * DAY), d1 = lbIdx(dT, tEnd);
    const sl2 = pre.dayMin.slice(d0, d1), sh2 = pre.dayMax.slice(d0, d1);
    if (sl2.length < 60) throw new Error('sin historial suficiente para calibrar el rango');
    const q = (arr, p2) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p2 * (s.length - 1))))]; };
    const loF = q(sl2, .10), hiF = q(sh2, .90);
    const lo = P0 * (1 + loF), hi = P0 * (1 + hiF);
    if (hi <= lo) throw new Error('rango degenerado');
    let stays = 0; for (let k = 0; k < sl2.length; k++) if (sl2[k] >= loF && sh2[k] <= hiF) stays++;
    const staysP = stays / sl2.length;
    // beta + proyección
    const p0 = lbIdx(pre.pairT, nowH - 60 * DAY);
    const pw = pre.pairs.slice(p0, pre.pairs.length);
    const bt = estimateBeta(pw);
    const proj = project(P0, pw, { beta: bt.beta, days: 7, paths: 800, seed: 20261213, volDays: 7, volScale: true });
    // tamaño del bot: el apalancamiento se recomienda por la claridad del caso
    // (2x–apalancamientoClaro según la confianza) y el margen es el mínimo viable para esa 'x'
    const mnMap = await getMinNot();
    const mn = mnMap[sym] || 5;
    const minFactor = (diarioCfg && diarioCfg.minFactor) || 1.6;
    const capLev = (diarioCfg && diarioCfg.apalancamientoClaro) || (diarioCfg && diarioCfg.apalancamiento) || 6;
    let N = Math.max(5, Math.min(490, Math.round(0.6 * (hi - lo) / Math.max(atrNow, 1e-9))));
    let lev, margen, confPct = null;
    {
      // apalancamiento por claridad: 2x–apalancamientoClaro según la confianza del caso
      // (misma fórmula que el motor del diario); liquidación siempre fuera del P5–P95
      const staysScore = Math.max(0, Math.min(1, (staysP - 0.55) / 0.4));
      const dirScore = Math.max(0, Math.min(1, (Math.abs(proj.probAbove - 0.5) - 0.05) / 0.25));
      const conf = 0.6 * staysScore + 0.4 * dirScore;
      confPct = Math.round(conf * 100);
      lev = Math.max(2, Math.min(capLev, Math.round(2 + conf * (capLev - 2))));
      margen = Math.ceil(mn * minFactor * (N + 1) / lev * 1.02);
    }
    const paso = (hi - lo) / N;
    // aval OOS desde config.json (fuente única, la misma que lee el diario en Node)
    const AVAL = (diarioCfg && diarioCfg.avalOOS) || {};
    const oos = AVAL[sym];
    // edad del movimiento: la misma puerta de tardía que aplica el diario
    const atrRatio = atrNow / Math.max(atrMedia, 1e-12);
    const min45 = Math.min(...H.slice(-45 * 24).map(c => c.l)), max45 = Math.max(...H.slice(-45 * 24).map(c => c.h));
    const runUp = (P0 / min45 - 1) * 100, runDown = (1 - P0 / max45) * 100;
    const rangoPos = max45 > min45 ? (P0 - min45) / (max45 - min45) * 100 : 50;
    const reg = trendStat(H.slice(Math.max(0, H.length - 45 * 24), H.length), 7);
    let trendDias = 0;
    for (let d = 1; d <= 30; d++) { const seg = H.slice(Math.max(0, H.length - 45 * 24), H.length - d * 24); if (seg.length < 24 * 7) break; if (reg.dir !== 'flat' && trendStat(seg, 7).dir === reg.dir) trendDias = d; else break; }
    // veredicto: solo candidato para paper si todo pasa; nunca autoriza dinero real.
    const checks = [];
    const PT = (diarioCfg && diarioCfg.puertaTardia) || null;
    checks.push({ ok: volOk, t: 'Volatilidad viva', d: 'ATR actual ' + nf(atrNow, 2) + ' = ' + nf(atrRatio, 2) + '× su media 30d. ' + (volOk ? 'Pasa.' : 'Por debajo de la media: el grid se muere de hambre de oscilación.') });
    checks.push({ ok: staysP >= 0.55, t: 'El rango se sostiene', d: 'P(de mantenerse 7 días) = ' + nf(staysP * 100, 0) + '% (mínimo 55%). ' + (staysP >= 0.55 ? 'Pasa.' : 'Lo probable es que el precio salga del rango antes de tiempo.') });
    // estabilidad: ayer también pasaba volatilidad y rango (racha de 2 días, como el diario)
    const atrAyer = pre.atr[H.length - 25], mediaAyer = pre.atrMean30[H.length - 25];
    const d0a = lbIdx(pre.dayT, tEnd - DAY - 180 * DAY), d1a = lbIdx(pre.dayT, tEnd - DAY);
    const wMinA = pre.dayMin.slice(d0a, d1a), wMaxA = pre.dayMax.slice(d0a, d1a);
    const loFa = q(wMinA, .10), hiFa = q(wMaxA, .90);
    let staysA = 0; for (let k = 0; k < wMinA.length; k++) if (wMinA[k] >= loFa && wMaxA[k] <= hiFa) staysA++;
    const estable = atrAyer > mediaAyer && wMinA.length > 0 && (staysA / wMinA.length) >= 0.55;
    checks.push({ ok: estable, t: 'Condiciones estables (2 días)', d: 'Ayer también pasaba volatilidad y rango: ' + (estable ? 'sí — no es un destello de un día.' : 'no — las condiciones de hoy son un destello; se esperará a que se sostengan.') });
    const dirLate = recModeLate(proj.probAbove, runUp, runDown);
    if (PT) {
      let tardeOk = true; const motivos = [];
      if (PT.atrRatioMax && atrRatio > PT.atrRatioMax) { tardeOk = false; motivos.push('ATR ' + nf(atrRatio, 2) + '× media (máx ' + PT.atrRatioMax + '×): espiga, no expansión'); }
      if (PT.avanceMaxPct && dirLate > PT.avanceMaxPct) { tardeOk = false; motivos.push('recorrido ya hecho ' + nf(dirLate, 0) + '% (máx ' + PT.avanceMaxPct + '%)'); }
      if (PT.rangoPosMax) { const posAdj = proj.probAbove >= 0.5 ? rangoPos : 100 - rangoPos; if (posAdj > PT.rangoPosMax) { tardeOk = false; motivos.push('pegado al extremo favorable del rango (' + nf(posAdj, 0) + '%)'); } }
      if (PT.trendDiasMax && trendDias > PT.trendDiasMax) { tardeOk = false; motivos.push('tendencia de ' + trendDias + ' días (máx ' + PT.trendDiasMax + '): cerca del giro'); }
      checks.push({ ok: tardeOk, t: 'No es una entrada tardía', d: tardeOk ? 'El movimiento aún tiene recorrido por delante (tendencia de ' + trendDias + ' días, recorrido ' + nf(dirLate, 0) + '%).' : 'No abre: ' + motivos.join('; ') + '.' });
    }
    checks.push({ ok: oos !== undefined ? oos > 0 : false, t: 'Aval fuera de muestra', d: oos !== undefined ? ('El perfil registrado rindió ' + (oos > 0 ? '+' : '') + nf(oos, 2) + ' USDT/grid en su prueba OOS histórica; no garantiza resultados futuros.') : 'No hay un aval OOS positivo registrado para este activo. «Sugerencia» solo genera un candidato de investigación y no habilita abrirlo.' });
    // EL veredicto + el estudio documentado: una sola fuente (el dossier) para veredicto y parámetros
    const fundingRows = await api('/fapi/v1/fundingRate?symbol=' + sym + '&limit=3').then(a => a.map(f => [+new Date(f.fundingTime), +f.fundingRate])).catch(() => null);
    const est = INDV2.estudio(d.H, d.B.map(b => ({ t: b.t, c: b.c })), fundingRows, sym, mn);
    const ver = INDV2.veredicto(est, oos);
    const vCls = ver.estado === 'verde' ? 'v-open' : (ver.estado === 'papel' ? 'v-warn' : 'v-no');
    // render — distill: certezas primero (veredicto → acción); el resto, revelación progresiva
    const autoriza = ver.estado === 'verde';
    let html = `<div class="card ${vCls}" style="padding:14px"><b>${ver.titulo}</b><div class="small" style="margin-top:4px">${sym} · precio actual ${nf(est.P0, 2)} USDT · ${ver.motivo}</div></div>`;
    const lo2 = est.lo2, hi2 = est.hi2, N2 = est.N2, margen2 = est.margen2, paso2 = est.paso2;
    const ctxHtml = (est.contextos && est.contextos.length)
      ? est.contextos.map(c => `<div class="chk"><span class="chk-ok">✔</span><div><b>${c.txt}</b><div class="small">validado en dos mitades: descubrimiento ${c.desc >= 0 ? '+' : ''}${nf(c.desc, 2)}% sem-pond → validación ${c.val >= 0 ? '+' : ''}${nf(c.val, 2)}%</div></div></div>`).join('')
      : '<div class="chk"><span class="chk-no">✘</span><div><b>Sin contexto validado</b><div class="small">La moneda no está en ninguno de los contextos que sobrevivieron la validación: expectativa de referencia = la base (+0,64%/sem en validación).</div></div></div>';
    const trampasHtml = (est.trampas && est.trampas.length) ? `<div class="chk"><span class="chk-no">✘</span><div><b>Trampa conocida</b><div class="small">${est.trampas.join('; ')}</div></div></div>` : '';
    const ctxRefs = (est.contextos && est.contextos.length) ? est.contextos.map(c => c.val).join(' / ') + '%' : '0,64%';
    // LA acción: los parámetros que copiar a Binance, lo primero tras el veredicto
    const paramsInner = `<div class="pbox">
      Par: <b>${sym}</b> · Modo: <b>LARGO</b> (orden inicial: ${posInicialTxt})<br>
      Horizonte: <b>2 días</b> (revisar/renovar cada 2 días si las condiciones persisten)<br>
      Rango: <b>${nf(lo2, 1)} – ${nf(hi2, 1)} USDT</b> · Grids: <b>${N2}</b> · paso ≈ ${nf(paso2, 2)} USDT<br>
      Margen: <b>${margen2} USDT</b> · Apalancamiento: <b>2x</b><br>
      SL: cerrar todo si el patrimonio cae a <b>−${Math.round(margen2 / 2)} USDT</b><br>
      Salida: cerrar el bot al <b>primer cierre 1h fuera del rango</b> (sin confirmación — la regla de la batería v2 validada)</div>
      <div class="small" style="margin-top:4px">Variante con mejor resultado en pruebas: <b>grid cubierto</b> — añade un corto de BTC de notional ≈ β (correlación 30d) × margen×2, que convierte la deriva adversa en aliada (+0,90/sem en validación vs +0,64 sin cubrir). Requiere gestionar dos bots a la vez.</div>
      <div class="small" style="margin-top:4px">⚠ Si el formulario de Binance pide un margen mayor, <b>usa la cifra de Binance</b>. Antes de crear el bot, verifica que su precio de liquidación quede por debajo de ${nf(proj.pMin.p5, 1)} (P5 de mínimos); si no, no abras.</div>`;
    if (autoriza) html += `<div class="card"><h3>Parámetros para Binance (futuros USDⓈ-M, margen AISLADO)</h3>${paramsInner}</div>`;
    else html += `<details class="dtl"><summary>Parámetros de referencia — el veredicto no autoriza abrir</summary><div class="dtl-body">${paramsInner}</div></details>`;
    // el estudio consolidado (el contexto validado vive aquí: antes estaba duplicado en dos tarjetas)
    html += `<details class="dtl"><summary>¿Por qué este veredicto? — el estudio completo, cada decisión con su evidencia</summary><div class="dtl-body">
      <div class="chk"><span class="chk-ok">✔</span><div><b>Contexto de la moneda</b><div class="small">RSI-14 ${nf(est.rsi14, 0)} · Bollinger %B ${est.bb_pb === null ? '—' : nf(est.bb_pb, 2)} · ancho BB ${est.bb_w === null ? '—' : nf(est.bb_w, 1)}% · z-score vs SMA-20 ${est.z20 === null ? '—' : nf(est.z20, 2)} ATR · ret 24h ${nf(est.ret24, 1)}% · ret 7d ${nf(est.ret7, 1)}% · ATR ${est.atrRatio === null ? '—' : nf(est.atrRatio, 2)}× su media 30d · SMA-20 ${est.sma20rel === null ? '—' : nf(est.sma20rel, 1)}% · SMA-50 ${est.sma50rel === null ? '—' : nf(est.sma50rel, 1)}%</div></div></div>
      <div class="chk"><span class="chk-ok">✔</span><div><b>Contexto de BTC</b><div class="small">drawdown 30d ${est.btc_dd30 === null ? '—' : nf(est.btc_dd30, 1)}% · ret 7d ${est.btc_ret7 === null ? '—' : nf(est.btc_ret7, 1)}% · ret 30d ${est.btc_ret30 === null ? '—' : nf(est.btc_ret30, 1)}% · RSI-14 BTC ${est.btc_rsi14 === null ? '—' : nf(est.btc_rsi14, 0)}</div></div></div>
      <div class="chk"><span class="chk-ok">✔</span><div><b>Posicionamiento y microestructura</b><div class="small">funding ${est.fundingTxt} · liquidez 24h ≈ ${nf(est.liq24 / 1e6, 1)}M USDT · RVOL ${est.rvol === null ? '—' : nf(est.rvol, 2)} · correlación 30d con BTC ${est.corr30 === null ? '—' : nf(est.corr30, 2)} · β ${est.beta30 === null ? '—' : nf(est.beta30, 2)}</div></div></div>
      <div class="chk"><span class="chk-ok">✔</span><div><b>Dirección evaluada: ${est.dir.elegida}</b><div class="small">${est.dir.familia}. Descartadas por evidencia: ${est.dir.descartadas.map(d => d.op + ' (' + d.razon + ')').join('; ')}.</div></div></div>
      ${ctxHtml}${trampasHtml}
      <div class="chk"><span class="chk-ok">✔</span><div><b>Condición de stop y salida</b><div class="small">SL −50% del margen: la cola de SL fue el 0,6% de las operaciones pero el 21% del dinero perdido — el margen mínimo viable + SL acotan esa cola. Salida: primer cierre fuera del rango (la batería v2 validada salía inmediatamente). Horizonte 2 días: renovar solo si el contexto persiste.</div></div></div>
      ${(est.riesgos && est.riesgos.length) ? `<div class="chk"><span class="chk-no">✘</span><div><b>Riesgos documentados</b><div class="small">${est.riesgos.join(' · ')}</div></div></div>` : ''}
      <div class="small" style="margin-top:6px">Expectativa de referencia (validación jun-dic 2026): ${ctxRefs} sem-pond sobre margen · base sin contexto: +0,64%. Validado en dos mitades — <b>no</b> es aval de dinero real: exige protocolo walk-forward en papel.</div>
      </div></details>`;
    // alternativas: los tres certezas visibles (chips); la tabla completa plegada
    try {
      const alt = opVariantesData(d.H, d.F, mn, (diarioCfg.comisionMaker || 0.018) / 100, (diarioCfg.comisionTaker || 0.045) / 100);
      if (alt && alt.variantes.length >= 5) {
        const peorPct = v => v.peor / (v.margen || 1) * 100;
        const clase = v => v.liq > 0 ? ['MUY ALTO', 'badge-liq'] : (peorPct(v) >= -30 ? ['BAJO', 'badge-lo'] : (peorPct(v) >= -60 ? ['MEDIO', 'badge-md'] : ['ALTO', 'badge-hi']));
        const filas = [...alt.variantes].sort((a, b) => b.media - a.media);
        const mejorMedia = filas[0], mejorPeor = [...alt.variantes].sort((a, b) => peorPct(b) - peorPct(a))[0], masRiesgo = [...alt.variantes].sort((a, b) => peorPct(a) - peorPct(b))[0];
        html += `<div class="chips">
          <div class="chip">📈 <b>Mejor resultado</b>: ${mejorMedia.nombre} · <span class="${mejorMedia.media >= 0 ? 'pos' : 'neg'}">${mejorMedia.media >= 0 ? '+' : ''}${nf(mejorMedia.media, 2)} USDT/op</span> (${nf(mejorMedia.pct, 2)}% del margen)</div>
          <div class="chip">🛡️ <b>Mejor peor-caso</b>: ${mejorPeor.nombre} · peor operación ${nf(peorPct(mejorPeor), 0)}% del margen</div>
          <div class="chip">⚠️ <b>Mayor riesgo</b>: ${masRiesgo.nombre} · peor operación ${nf(peorPct(masRiesgo), 0)}%${masRiesgo.liq ? ' · <span class="neg">con liquidación</span>' : ''}</div>
        </div>`;
        html += `<details class="dtl"><summary>Las ${filas.length} alternativas: tabla completa y cómo leerla</summary><div class="dtl-body">
        <table><thead><tr><th>Alternativa</th><th>Riesgo</th><th>Grids</th><th>Lev</th><th>Salida</th><th>Media/op</th><th>% margen</th><th>p10</th><th>Peor (% margen)</th><th>Liq·SL</th><th>Evidencia global</th></tr></thead><tbody>` +
          filas.map(v => {
            const [ctxt, ccls] = clase(v);
            return `<tr${v.id === 'base' ? ' class="base-row"' : ''}>
            <td style="text-align:left">${v.nombre}${v.id === 'base' ? ' <b style="color:var(--grn)">← recomendada</b>' : ''}</td>
            <td><span class="badge ${ccls}">${ctxt}</span></td>
            <td>${v.N ?? '—'}</td><td>${v.lev}x</td><td>${v.exC === 1 ? 'inmediata' : '2 cierres'}</td>
            <td class="${v.media >= 0 ? 'pos' : 'neg'}">${v.media >= 0 ? '+' : ''}${nf(v.media, 2)}</td>
            <td class="${v.pct >= 0 ? 'pos' : 'neg'}">${v.pct === null ? '—' : (v.pct >= 0 ? '+' : '') + nf(v.pct, 2) + '%'}</td>
            <td class="${v.p10 >= 0 ? 'pos' : 'neg'}">${nf(v.p10, 2)}</td>
            <td class="neg">${nf(v.peor, 2)} (${nf(peorPct(v), 0)}%)</td>
            <td>${v.liq || v.sl ? `<span class="neg">${v.liq}·${v.sl}</span>` : '0·0'}</td>
            <td class="small" style="text-align:left">${v.ref}</td></tr>`;
          }).join('') +
          `</tbody></table>
        <div class="small" style="margin-top:8px"><b>Cómo leerla:</b> las mismas entradas (apertura de cada día con 180d de historial) se simulan para TODAS las variantes — la comparación entre filas aísla el efecto del parámetro. Filas ordenadas por resultado medio. <b>Riesgo</b> = peor operación como % del margen (BAJO ≥ −30% · MEDIO −30 a −60% · ALTO < −60% · MUY ALTO: alguna liquidación). Grids N se recalculan en cada entrada; la columna muestra el de la última. Las medias <b>incluyen entradas fuera del contexto validado</b> (sin puerta): compara entre filas, no contra el veredicto con puerta. «Evidencia global» = batería v2 sobre todas las monedas, dos mitades.</div>
        <div class="small" style="margin-top:4px">⚠ La recomendación congelada del protocolo walk-forward <b>no</b> cambia con esta tabla: retocar parámetros a mitad de ventana invalidaría la prueba. Las variantes «no está en el barrido» son candidato a pre-registro aparte, no a operación.</div>
        </div></details>`;
      }
    } catch (e) { html += `<div class="small" style="color:var(--mut)">Alternativas no disponibles: ${(e.message || '').slice(0, 80)}</div>`; }
    // chequeo clásico: informativo, plegado
    html += `<details class="dtl"><summary>Chequeo clásico (informativo — no decide el veredicto)</summary><div class="dtl-body">`;
    for (const c of checks) {
      const ic = c.ok === true ? '<span class="chk-ok">✔</span>' : '<span class="chk-no">✘</span>';
      html += `<div class="chk">${ic}<div><b>${c.t}</b><div class="small">${c.d}</div></div></div>`;
    }
    html += '</div></details>';
    html += `<div class="small" style="margin-top:6px">Pulsa «Analizar ahora» de nuevo para recalcular con el precio del momento.</div>`;
    $('opOut').innerHTML = html;
    setStatus('✔ análisis de ' + sym + ' completado');
  } catch (e) { showError(e.message); }
}
/* Alternativas a la recomendación: para CADA variante (grids, rango, apalancamiento, salida)
   simula las MISMAS ventanas de entrada (comparación emparejada) sobre los datos ya
   descargados de esta moneda. Puro, sin DOM — el guardia la ejercita con datos sintéticos. */
function opVariantesData(H, F, mnNum, maker, taker) {
  if (!H || H.length < 200 * 24) return null;
  const DAY_MS = 86400000;
  // cierres diarios (para los movimientos por horizonte, el método de la batería validada)
  const dc = []; for (let i = 23; i < H.length; i += 24) dc.push(H[i].c);
  // ATR-14 1h por índice (para N por ventana)
  const atr = new Array(H.length); atr[0] = H[0].h - H[0].l;
  for (let i = 1; i < H.length; i++) { const tr = Math.max(H[i].h - H[i].l, Math.abs(H[i].h - H[i - 1].c), Math.abs(H[i].l - H[i - 1].c)); atr[i] = (atr[i - 1] * 13 + tr) / 14; }
  const fundT = (F || []).map(f => f.t);
  // movimientos de `hor` días: min/max de los cierres dentro de cada ventana diaria (sin look-ahead)
  const movs = {};
  for (const hor of [1, 2, 5]) {
    const mn = [], mx = [];
    for (let d = hor; d < dc.length; d++) { let a = Infinity, b = -Infinity; for (let k = d - hor + 1; k <= d; k++) { const r2 = dc[k] / dc[d - hor] - 1; if (r2 < a) a = r2; if (r2 > b) b = r2; } mn.push(a); mx.push(b); }
    movs[hor] = { mn, mx };
  }
  const qde = (arr, p2) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p2 * (s.length - 1))))]; };
  const VAR = [
    { id: 'base', nombre: 'Recomendada — 2d · densidad 0,6 · 2x · salida inmediata', hor: 2, mul: 0.6, qLo: 0.10, qHi: 0.90, lev: 2, exC: 1, ref: 'batería v2: +0,64 % sem-pond en validación' },
    { id: 'm13', nombre: 'Más grids (densidad 1,3)', hor: 2, mul: 1.3, qLo: 0.10, qHi: 0.90, lev: 2, exC: 1, ref: 'batería v2: +0,58 % en validación' },
    { id: 'm03', nombre: 'Menos grids (densidad 0,3)', hor: 2, mul: 0.3, qLo: 0.10, qHi: 0.90, lev: 2, exC: 1, ref: 'no está en el barrido de la batería' },
    { id: 'estrecho', nombre: 'Rango estrecho (p25/p75)', hor: 2, mul: 0.6, qLo: 0.25, qHi: 0.75, lev: 2, exC: 1, ref: 'no está en el barrido de la batería' },
    { id: 'amplio', nombre: 'Rango amplio (p05/p95)', hor: 2, mul: 0.6, qLo: 0.05, qHi: 0.95, lev: 2, exC: 1, ref: 'no está en el barrido de la batería' },
    { id: 'hor1', nombre: 'Horizonte 1 día', hor: 1, mul: 0.6, qLo: 0.10, qHi: 0.90, lev: 2, exC: 1, ref: 'batería v2: +0,46 % en validación' },
    { id: 'hor5', nombre: 'Horizonte 5 días', hor: 5, mul: 0.6, qLo: 0.10, qHi: 0.90, lev: 2, exC: 1, ref: 'batería v2: +0,48 % en validación' },
    { id: 'lev3', nombre: 'Apalancamiento 3x (menos margen, mismo notional)', hor: 2, mul: 0.6, qLo: 0.10, qHi: 0.90, lev: 3, exC: 1, ref: 'batería 2x–6x: PnL casi plano, 0 liquidaciones' },
    { id: 'conf2', nombre: 'Salida confirmada: 2 cierres 1h fuera del rango', hor: 2, mul: 0.6, qLo: 0.10, qHi: 0.90, lev: 2, exC: 2, ref: 'regla del perfil 7d anterior; no en la batería v2' },
  ];
  const res = {}; for (const v of VAR) res[v.id] = { ...v, n: 0, sum: 0, pnls: [], liq: 0, sl: 0, margen: null, N: null, lo: null, hi: null };
  // ventanas ancladas a la apertura de cada día, con 180d de movimientos por delante y hor×24 velas detrás
  const iMin = 180 * 24, iMax = H.length - 5 * 24 - 1;
  if (iMax <= iMin) return null;
  for (let i0 = iMin; i0 <= iMax; i0 += 24) {
    const P0 = H[i0].o, tE = H[i0].t, dIdx = i0 / 24;
    for (const v of VAR) {
      const r = res[v.id], mv = movs[v.hor];
      // movimientos disponibles: ventanas que terminan en el día dIdx-1 (el último cierre conocido)
      const jMax = dIdx - 1 - v.hor;
      if (jMax < 119) continue;
      const mnS = mv.mn.slice(Math.max(0, jMax - 179), jMax + 1), mxS = mv.mx.slice(Math.max(0, jMax - 179), jMax + 1);
      const lo = P0 * (1 + qde(mnS, v.qLo)), hi = P0 * (1 + qde(mxS, v.qHi));
      if (!(hi > lo)) continue;
      const aE = atr[i0 - 1] || atr[i0];
      const N = Math.max(5, Math.min(490, Math.round(v.mul * (hi - lo) / Math.max(aE, 1e-9))));
      const margen = Math.ceil(mnNum * 1.6 * (N + 1) / v.lev * 1.02);
      const C = H.slice(i0, i0 + v.hor * 24);
      if (C.length < v.hor * 24 * 0.9) continue;
      const iF0 = lbIdx(fundT, tE), iF1 = lbIdx(fundT, tE + v.hor * DAY_MS);
      let sim;
      try { sim = simulate(C, { lo, hi, N, mode: 'long', leverage: v.lev, margin: margen, sizing: 'binance', closeOnExit: true, maker, taker, mmr: 0.005, itv: '1h', snapDays: [v.hor], keepDetail: false, audit: false, fund: F ? F.slice(iF0, iF1) : null, sl: 0.5, tp: 0, exitConfirm: v.exC, inicialPos: 'si' }); } catch (e) { continue; }
      r.n++; r.sum += sim.pnlEnd; r.pnls.push(sim.pnlEnd);
      if (sim.liqDay !== null && sim.liqDay !== undefined) r.liq++;
      if (sim.slDay !== null && sim.slDay !== undefined) r.sl++;
      r.margen = margen; r.N = N; r.lo = lo; r.hi = hi;
    }
  }
  const out = [];
  for (const v of VAR) {
    const r = res[v.id];
    if (!r.n) continue;
    out.push({ id: r.id, nombre: r.nombre, ref: r.ref, n: r.n, N: r.N, margen: r.margen, lo: r.lo, hi: r.hi, media: r.sum / r.n, p10: qde(r.pnls, 0.10), peor: Math.min(...r.pnls), liq: r.liq, sl: r.sl, pct: r.margen ? r.sum / r.n / r.margen * 100 : null, lev: r.lev, exC: r.exC });
  }
  return { variantes: out, dias: (iMax - iMin) / 24 };
}
/* recorrido ya hecho según la dirección que sugiere la proyección (para la puerta de tardía) */
function recModeLate(probUp, runUp, runDown) {
  return probUp >= 0.55 ? runUp : (probUp <= 0.45 ? runDown : Math.max(runUp, runDown));
}
let minNotCache = null;
async function getMinNot() { // notional mínimo por orden de cada par (Binance exchangeInfo, caché 7 días)
  if (minNotCache) return minNotCache;
  try { const t = JSON.parse(localStorage.getItem('gl:minNot_v4') || 'null'); if (t && t.map && t.ts > Date.now() - 7 * DAY) { minNotCache = t.map; return minNotCache; } } catch (e) { }
  try {
    const ex = await api('/fapi/v1/exchangeInfo');
    const m = {}; for (const s of ex.symbols || []) { const f = (s.filters || []).find(f => f.filterType === 'MIN_NOTIONAL'); if (f) m[s.symbol] = +f.notional; }
    minNotCache = m; // el factor 1.6 (minFactor) se aplica aparte: aquí solo el MIN_NOTIONAL oficial
    try { localStorage.setItem('gl:minNot_v4', JSON.stringify({ ts: Date.now(), map: m })); } catch (e) { }
  } catch (e) { return { BTCUSDT: 50, ETHUSDT: 20, LTCUSDT: 20, LINKUSDT: 20 }; }
  return minNotCache;
}
let diagBusy = false;
async function opDiag() {
  if (diagBusy) return; diagBusy = true;
  const el = $('opDiag');
  el.innerHTML = 'probando conexión con Binance…';
  let msg = '';
  try {
    const a = await fetch('https://fapi.binance.com/fapi/v1/klines?symbol=BNBUSDT&interval=1h&limit=2', { cache: 'no-store' });
    const arr = a.ok ? await a.json() : null;
    msg += ' · conexión Binance: ' + (a.ok && Array.isArray(arr) ? '✓ (' + arr.length + ' velas de prueba)' : '✘ HTTP ' + a.status);
  } catch (e) { msg += ' · conexión Binance: ✘ (' + (e.message || 'bloqueada') + ')'; }
  try { if (navigator.brave && await navigator.brave.isBrave()) msg += ' · Brave detectado: si la conexión falla, baja los Shields (🦁 junto a la barra de direcciones) para este sitio'; } catch (e) { }
  try { const has = localStorage.getItem('gl:lab2024'); msg += ' · caché de velas: ' + (has ? 'presente' : 'no'); } catch (e) { }
  el.innerHTML = msg;
  diagBusy = false;
}
window.addEventListener('error', e => { const el = $('errBanner'); if (el) { el.style.display = 'block'; el.innerHTML = '⚠ ' + (e.message || 'error') + ' · ' + (e.filename || '').slice(-24) + ':' + (e.lineno || '?'); } });
window.addEventListener('unhandledrejection', e => { const el = $('errBanner'); if (el) { const r = e.reason; el.style.display = 'block'; el.innerHTML = '⚠ ' + (r && r.message ? r.message : String(r)); } });

/* ================= diario automático (GitHub Actions) ================= */
let diarioData = null, diarioCfg = null, diarioExp = null, diarioSal = null, diarioAnios = null, diarioApal = null;
function diarioChip(txt, cls) { return '<span class="chip ' + (cls || '') + '">' + txt + '</span>'; }
function fs2(v, d = 2) { return (v > 0 ? '+' : '') + nf(v, d); }
function pf(v) { const a = Math.abs(v); const d = a >= 1000 ? 1 : (a >= 100 ? 2 : (a >= 1 ? 3 : (a >= 0.1 ? 4 : 6))); return nf(v, d); }
function tradeCfg(o) { // configuración usada, para revisar cada operación
  const mg = o.margen || (diarioCfg && diarioCfg.margen) || 200;
  const mn = o.mn || ((diarioCfg && diarioCfg.minNotional && (diarioCfg.minNotional[o.sym] ?? diarioCfg.minNotional._default)) || 5);
  const mf = (diarioCfg && diarioCfg.minFactor) || 1.6;
  return '<table style="max-width:560px">'
    + '<tr><td>modo</td><td><b>' + (o.mode || 'long') + '</b> · ' + o.lev + 'x · margen <b>' + nf(mg, 0) + ' USDT</b> aislado (mínimo viable: ' + (o.N + 1) + ' niveles × ' + mf + ' × ' + mn + ' ÷ ' + o.lev + ' +2%)</td></tr>'
    + '<tr><td>orden</td><td>≈ ' + nf(mg * o.lev / (2 * o.N), 2) + ' USDT de notional por nivel · mínimo Binance ' + mn + ' por intervalo</td></tr>'
    + '<tr><td>rango</td><td>' + pf(o.lo) + ' – ' + pf(o.hi) + ' (ancho ' + nf((o.hi / o.lo - 1) * 100, 1) + '%)</td></tr>'
    + '<tr><td>grids</td><td>' + o.N + ' (aritméticos, 0.6×ATR)</td></tr>'
    + '<tr><td>SL</td><td>−' + nf(o.sl, 0) + '% · horizonte ' + nf(o.horizonteDias, 0) + ' días · ' + (diarioCfg && diarioCfg.exitMode === 'rango-2h' ? 'cierre al salir del rango (2 h confirmadas fuera)' : (diarioCfg && diarioCfg.exitMode === 'solo-horizonte' ? 'sin cierre por rango (solo SL y horizonte)' : 'cierre al salir del rango')) + '</td></tr>'
    + '<tr><td>entrada</td><td>' + dmy(o.tApertura) + ' · P0 ' + pf(o.P0) + '</td></tr>'
    + '<tr><td>señal</td><td>P(se mantiene) ' + nf(o.staysP || 0, 0) + '% · P(sube) ' + nf(o.probUp || 0, 0) + '% · beta BTC ' + nf(o.beta || 0, 2) + ' · régimen 7d: ' + (o.regime || '—') + '</td></tr>'
    + (o.tCierre ? '<tr><td>salida</td><td>' + dmy(o.tCierre) + ' · precio ' + pf(o.exitP) + ' · motivo: <b>' + (o.fin || '—') + '</b></td></tr>'
      + '<tr><td title="Pago periódico del perpetuo para anclarlo al spot: con tasa positiva los largos pagan a los cortos; negativa, al revés. Ya descontado del PnL.">funding ⓘ</td><td class="' + pctCls(-(o.funding || 0)) + '">' + fs2(-(o.funding || 0)) + ' USDT</td></tr>' : '')
    + '</table>';
}
function tradeRow(o, cerrada) {
  const pnl = o.pnl, pc = o.pnlPct;
  const head = (cerrada
    ? (pnl > 0 ? '✅' : '❌') + ' <b>' + o.sym + '</b> · ' + (o.mode || 'long') + ' ' + o.lev + 'x · ' + dmy(o.tApertura) + ' → ' + dmy(o.tCierre) + ' (' + nf(o.dias, 1) + ' d) · <span class="' + pctCls(pnl) + '">' + fs2(pnl) + ' USDT (' + fs2(pc, 1) + '%)</span> · ' + (o.fin || '')
    : '📈 <b>' + o.sym + '</b> · ' + (o.mode || 'long') + ' ' + o.lev + 'x · desde ' + dmy(o.tApertura) + ' (' + nf(o.diasActual || ((Date.now() - o.tApertura) / DAY), 1) + ' d) · <span class="' + pctCls(o.pnlActual || 0) + '">' + fs2(o.pnlActual || 0) + ' USDT flotante</span>');
  return '<details style="border:1px solid var(--line);border-radius:6px;padding:4px 10px;margin:4px 0;background:var(--card2,transparent)">'
    + '<summary style="cursor:pointer;font-size:13px">' + head + '</summary>'
    + '<div style="margin-top:6px">' + tradeCfg(o)
    + (cerrada ? '<div class="small" style="margin-top:4px">peor patrimonio durante la operación: <span class="neg">' + nf(o.minEq, 1) + '%</span> del margen</div>' : (typeof o.minEqActual === 'number' ? '<div class="small" style="margin-top:4px">peor patrimonio hasta hoy: <span class="neg">' + nf(o.minEqActual, 1) + '%</span></div>' : ''))
    + '</div></details>';
}
function diarioStats(C) {
  const fins = {}, syms = {};
  for (const c of C) {
    fins[c.fin] = (fins[c.fin] || { n: 0, w: 0, p: 0 }); fins[c.fin].n++; if (c.pnl > 0) fins[c.fin].w++; fins[c.fin].p += c.pnl;
    syms[c.sym] = (syms[c.sym] || { n: 0, w: 0, p: 0, pct: 0, mg: 0 }); syms[c.sym].n++; if (c.pnl > 0) syms[c.sym].w++; syms[c.sym].p += c.pnl; syms[c.sym].pct += (c.pnlPct || 0); syms[c.sym].mg += (c.margen || 0);
  }
  const finTxt = { horizonte: 'horizonte 7d', sl: 'SL −50%', liq: 'liquidación', 'salida-arriba': 'salió por arriba', 'salida-abajo': 'salió por abajo' };
  let h = '<div style="display:flex;gap:24px;flex-wrap:wrap;margin-top:10px">';
  h += '<div><div class="small" style="font-weight:600">Por motivo de salida</div><table style="max-width:340px"><tr><th>motivo</th><th>n</th><th>éxitos</th><th>PnL</th></tr>'
    + Object.keys(fins).sort((a, b) => fins[b].n - fins[a].n).map(f => '<tr><td>' + finTxt[f] + '</td><td>' + fins[f].n + '</td><td>' + fins[f].w + '</td><td class="' + pctCls(fins[f].p) + '">' + fs2(fins[f].p) + '</td></tr>').join('') + '</table></div>';
  h += '<div><div class="small" style="font-weight:600">Por activo</div><table style="max-width:420px"><tr><th>activo</th><th>n</th><th>éxitos</th><th>margin medio</th><th>PnL</th><th>% medio</th></tr>'
    + Object.keys(syms).sort((a, b) => syms[b].p - syms[a].p).map(s => '<tr><td><b>' + s.replace('USDT', '') + '</b></td><td>' + syms[s].n + '</td><td>' + syms[s].w + '</td><td>' + nf(syms[s].mg / syms[s].n, 0) + '</td><td class="' + pctCls(syms[s].p) + '">' + fs2(syms[s].p) + '</td><td class="' + pctCls(syms[s].pct) + '">' + fs2(syms[s].pct / syms[s].n, 1) + '%</td></tr>').join('') + '</table></div>';
  h += '</div>';
  return h;
}
let diarioView = { sort: 'fecha', sym: '', page: 1, n: 20 };
function diarioCerradasHTML(C) {
  const syms = [...new Set(C.map(c => c.sym))].sort();
  const S = { fecha: (a, b) => b.tCierre - a.tCierre, fechaAsc: (a, b) => a.tCierre - b.tCierre, pnl: (a, b) => b.pnl - a.pnl, pnlAsc: (a, b) => a.pnl - b.pnl, pct: (a, b) => b.pnlPct - a.pnlPct, pctAsc: (a, b) => a.pnlPct - b.pnlPct, dias: (a, b) => b.dias - a.dias };
  let list = diarioView.sym ? C.filter(c => c.sym === diarioView.sym) : C.slice();
  list.sort(S[diarioView.sort] || S.fecha);
  const pages = Math.max(1, Math.ceil(list.length / diarioView.n));
  diarioView.page = Math.max(1, Math.min(diarioView.page, pages));
  const a = (diarioView.page - 1) * diarioView.n, b = Math.min(list.length, a + diarioView.n);
  const pg = list.slice(a, b);
  const sel = c => c ? ' selected' : '';
  let h = '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:4px 0 8px">'
    + '<label class="small">ordenar <select onchange="dSort(this.value)">'
    + '<option value="fecha"' + sel(diarioView.sort === 'fecha') + '>más recientes</option>'
    + '<option value="fechaAsc"' + sel(diarioView.sort === 'fechaAsc') + '>más antiguas</option>'
    + '<option value="pnl"' + sel(diarioView.sort === 'pnl') + '>más lucrativas (USDT)</option>'
    + '<option value="pnlAsc"' + sel(diarioView.sort === 'pnlAsc') + '>menos lucrativas (USDT)</option>'
    + '<option value="pct"' + sel(diarioView.sort === 'pct') + '>mayor % del margen</option>'
    + '<option value="pctAsc"' + sel(diarioView.sort === 'pctAsc') + '>menor % del margen</option>'
    + '<option value="dias"' + sel(diarioView.sort === 'dias') + '>mayor duración</option>'
    + '</select></label>'
    + '<label class="small">moneda <select onchange="dSym(this.value)"><option value="">todas (' + C.length + ')</option>'
    + syms.map(s => '<option value="' + s + '"' + sel(diarioView.sym === s) + '>' + s.replace('USDT', '') + ' (' + C.filter(c => c.sym === s).length + ')</option>').join('')
    + '</select></label>'
    + '<span class="small muted">mostrando ' + (list.length ? a + 1 : 0) + '–' + b + ' de ' + list.length + '</span>'
    + '</div>';
  h += pg.map(c => tradeRow(c, true)).join('');
  if (pages > 1) {
    h += '<div style="display:flex;gap:6px;align-items:center;justify-content:center;margin-top:8px">'
    + '<button class="sec mini" onclick="dPage(1)"' + (diarioView.page === 1 ? ' disabled' : '') + '>&laquo;</button>'
    + '<button class="sec mini" onclick="dPage(' + (diarioView.page - 1) + ')"' + (diarioView.page === 1 ? ' disabled' : '') + '>&lsaquo;</button>'
    + '<span class="small">página ' + diarioView.page + ' / ' + pages + '</span>'
    + '<button class="sec mini" onclick="dPage(' + (diarioView.page + 1) + ')"' + (diarioView.page === pages ? ' disabled' : '') + '>&rsaquo;</button>'
    + '<button class="sec mini" onclick="dPage(' + pages + ')"' + (diarioView.page === pages ? ' disabled' : '') + '>&raquo;</button>'
    + '</div>';
  }
  return h;
}
window.dSort = v => { diarioView.sort = v; diarioView.page = 1; renderDiario(); };
window.dSym = v => { diarioView.sym = v; diarioView.page = 1; renderDiario(); };
window.dPage = p => { diarioView.page = p; renderDiario(); $('opDiarioOut').scrollIntoView({ block: 'start' }); };
function diarioExpHTML() {
  if (!diarioExp) return '';
  const periodos = diarioExp.periodos || (diarioExp.resultados ? [{ desde: diarioExp.desde, resultados: diarioExp.resultados }] : []);
  if (!periodos.length) return '';
  const H = (diarioCfg && diarioCfg.horizonteDias) || 7;
  const margTxt = typeof diarioExp.margen === 'number' ? ('margen ' + diarioExp.margen + ' USDT,') : (diarioExp.margen ? diarioExp.margen + ',' : '');
  const tabla = (rs, desde) => {
    const rows = [...rs].sort((a, b) => b.pnl - a.pnl);
    let t = '<div class="small" style="font-weight:600;margin:10px 0 4px">Recorrido desde ' + desde + ' (sin lookahead, ' + margTxt + ' mismos activos)</div><table style="max-width:680px"><tr><th>horizonte</th><th>cerradas</th><th>éxitos</th><th>PnL</th><th>media/op</th><th>USDT por día-op</th><th>peor op</th></tr>';
    for (const m of rows) { t += '<tr' + (m.horizonteDias === H ? ' style="background:rgba(36,86,214,.09);font-weight:600"' : '') + '><td>' + (m.horizonteDias === H ? '► ' : '') + m.horizonteDias + ' días</td><td>' + m.cerradas + '</td><td>' + m.winPct + '%</td><td class="' + pctCls(m.pnl) + '">' + fs2(m.pnl) + '</td><td class="' + pctCls(m.media) + '">' + fs2(m.media) + '</td><td>' + nf(m.pnlDiaOp, 3) + '</td><td class="neg">' + nf(m.peor, 1) + '</td></tr>'; }
    return t + '</table>';
  };
  let h = '<details class="gu" style="border:1px solid var(--line);border-radius:6px;padding:6px 10px;margin-top:10px"><summary style="cursor:pointer;font-weight:600">🧪 Experimento: ¿conviene cerrar a 7 días? (' + periodos[0].resultados.length + ' horizontes probados × ' + periodos.length + ' periodos) — pulsa para ver</summary><div>'
    + '<div class="small" style="margin-top:6px">Mismo recorrido día a día (misma lógica y semillas), cambiando únicamente el límite de días. «USDT/día-op» = PnL por día de capital ocupado, para comparar horizontes justamente. La fila ► es el horizonte en uso.</div>';
  periodos.forEach(p => { h += tabla(p.resultados, p.desde); });
  h += '<div class="small" style="margin-top:6px">Lectura honesta: ningún valor gana en todos los periodos — la diferencia entre 5, 10 y 14 días es pequeña y sensible al régimen del mercado; 3 y 21 días pierden claramente. Para repetir: <code>node analizar.js --backfill=FECHA --horizontes=3,5,7,10,14,21</code> (no toca el diario).</div></div></details>';
  return h;
}
function diarioSalHTML() {
  if (!diarioSal) return '';
  const periodos = diarioSal.periodos || (diarioSal.resultados ? [{ desde: diarioSal.desde, resultados: diarioSal.resultados }] : []);
  if (!periodos.length) return '';
  const margTxt = typeof diarioSal.margen === 'number' ? ('margen ' + diarioSal.margen + ' USDT,') : (diarioSal.margen ? diarioSal.margen + ',' : '');
  const tabla = (rs, desde) => {
    const rows = [...rs].sort((a, b) => b.pnl - a.pnl);
    let t = '<div class="small" style="font-weight:600;margin:10px 0 4px">Recorrido desde ' + desde + ' (sin lookahead)</div><table style="max-width:680px"><tr><th>gestión de salida</th><th>cerradas</th><th>éxitos</th><th>PnL</th><th>media/op</th><th>peor op</th></tr>';
    for (const m of rows) {
      const actual = m.exitMode === ((diarioCfg && diarioCfg.exitMode) || 'rango') && m.slPct === ((diarioCfg && diarioCfg.slPct) || 50);
      t += '<tr' + (actual ? ' style="background:rgba(36,86,214,.09);font-weight:600"' : '') + '><td>' + (actual ? '► ' : '') + m.variante + '</td><td>' + m.cerradas + '</td><td>' + m.winPct + '%</td><td class="' + pctCls(m.pnl) + '">' + fs2(m.pnl) + '</td><td class="' + pctCls(m.media) + '">' + fs2(m.media) + '</td><td class="neg">' + nf(m.peor, 1) + '</td></tr>';
    }
    return t + '</table>';
  };
  let h = '<details class="gu" style="border:1px solid var(--line);border-radius:6px;padding:6px 10px;margin-top:10px"><summary style="cursor:pointer;font-weight:600">🧪 Experimento: gestión de la salida — ¿cuándo cerrar al salir del rango? (' + periodos[0].resultados.length + ' variantes × ' + periodos.length + ' periodos)</summary><div>'
    + '<div class="small" style="margin-top:6px">El SL −50% nunca llega a actuar porque el cierre por rango salta antes: aquí se compara cerrar inmediatamente al salir, esperar confirmación (2 o 4 velas horarias fuera), no cerrar por rango (solo SL y horizonte) y un SL más apretado. La fila ► es la gestión en uso.</div>';
  periodos.forEach(p => { h += tabla(p.resultados, p.desde); });
  h += '<div class="small" style="margin-top:6px">Lectura honesta: cerrar al instante pierde frente a esperar confirmación o no cerrar por rango en ambos periodos, pero las diferencias son moderadas y sensibles al régimen. Para repetir: <code>node analizar.js --backfill=FECHA --salidas</code> (no toca el diario).</div></div></details>';
  return h;
}
function diarioAniosHTML() {
  if (!diarioAnios) return '';
  const rows = (diarioAnios.periodos && diarioAnios.periodos[0] && diarioAnios.periodos[0].resultados) || diarioAnios.resultados || [];
  if (!rows.length) return '';
  const tot = rows.reduce((s, m) => s + m.pnl, 0), nOp = rows.reduce((s, m) => s + m.cerradas, 0), nWin = rows.reduce((s, m) => s + m.exitos, 0);
  const positivas = rows.filter(m => m.pnl > 0).length;
  let t = '<div class="small" style="font-weight:600;margin:10px 0 4px">Ventanas de 90 días, fechas aleatorias (semilla fija 20261215, sin lookahead, margen mínimo viable)</div><table style="max-width:720px"><tr><th>ventana</th><th>cerradas</th><th>éxitos</th><th>PnL</th><th>media/op</th><th>capital máx</th><th>peor op</th></tr>'
    + rows.map(m => '<tr><td>' + m.desde + ' → ' + m.hasta + '</td><td>' + m.cerradas + '</td><td>' + m.winPct + '%</td><td class="' + pctCls(m.pnl) + '">' + fs2(m.pnl) + '</td><td class="' + pctCls(m.media) + '">' + fs2(m.media) + '</td><td>' + nf(m.capMax || 0, 0) + '</td><td class="neg">' + nf(m.peor, 1) + '</td></tr>').join('')
    + '<tr style="font-weight:600;border-top:2px solid var(--line)"><td>TOTAL (' + positivas + '/' + rows.length + ' ventanas +)</td><td>' + nOp + '</td><td>' + nf(nOp ? nWin / nOp * 100 : 0, 1) + '%</td><td class="' + pctCls(tot) + '">' + fs2(tot) + '</td><td colspan="3"></td></tr></table>';
  return '<details class="gu" style="border:1px solid var(--line);border-radius:6px;padding:6px 10px;margin-top:10px"><summary style="cursor:pointer;font-weight:600">🧪 Validación multi-año: ' + rows.length + ' ventanas aleatorias 2021–2026 — pulsa para ver</summary><div>'
    + '<div class="small" style="margin-top:6px">Cada ventana es un recorrido día a día completo con el perfil vigente (mismos activos y reglas), empezando en una fecha aleatoria entre 2021 y 2026: escenarios de tendencia, rango, crisis y exuberancia distintos. No toca el diario real. Para repetir o ampliar: <code>node analizar.js --backfill=HOY --validar-anios=12</code>.</div>'
    + t + '</div></details>';
}
function diarioApalHTML() {
  if (!diarioApal) return '';
  const periodos = diarioApal.periodos || (diarioApal.resultados ? [{ desde: diarioApal.desde, resultados: diarioApal.resultados }] : []);
  if (!periodos.length) return '';
  const LA = (diarioCfg && diarioCfg.apalancamiento) || 2;
  const tabla = (rs, desde) => {
    const rows = [...rs].sort((a, b) => (a.apalancamiento || 0) - (b.apalancamiento || 0));
    let t = '<div class="small" style="font-weight:600;margin:10px 0 4px">Recorrido desde ' + desde + ' (margen mínimo viable por operación: más apalancamiento = menos margen bloqueado, mismo notional)</div><table style="max-width:720px"><tr><th>apal. máx</th><th>lev media usada</th><th>liquidaciones</th><th>cerradas</th><th>éxitos</th><th>PnL</th><th>media/op</th><th>peor op</th></tr>'
      + rows.map(m => {
        const act = m.apalancamiento === LA;
        return '<tr' + (act ? ' style="background:rgba(36,86,214,.09);font-weight:600"' : '') + '><td>' + (act ? '► ' : '') + m.apalancamiento + 'x</td><td>' + nf(m.levMedia || 0, 2) + 'x</td><td>' + (m.liqs || 0) + '</td><td>' + m.cerradas + '</td><td>' + m.winPct + '%</td><td class="' + pctCls(m.pnl) + '">' + fs2(m.pnl) + '</td><td class="' + pctCls(m.media) + '">' + fs2(m.media) + '</td><td class="neg">' + nf(m.peor, 1) + '</td></tr>';
      }).join('')
      + '</table>';
    return t;
  };
  let h = '<details class="gu" style="border:1px solid var(--line);border-radius:6px;padding:6px 10px;margin-top:10px"><summary style="cursor:pointer;font-weight:600">🧪 Experimento: ¿más de 2x? (' + periodos[0].resultados.length + ' topes probados × ' + periodos.length + ' periodos)</summary><div>'
    + '<div class="small" style="margin-top:6px">Con margen mínimo viable, subir el tope de apalancamiento no agranda la posición: libera margen y acerca la liquidación. El motor ya sube el apalancamiento por caso (según confianza y si la liquidación queda fuera del P5–P95) hasta el tope probado. La fila ► es el tope en uso.</div>';
  periodos.forEach(p => { h += tabla(p.resultados, p.desde); });
  h += '<div class="small" style="margin-top:6px">Para repetir: <code>node analizar.js --backfill=FECHA --apalancamientos=2,3,4,5,6</code> (no toca el diario).</div></div></details>';
  return h;
}
function renderDiario() {
  const out = $('opDiarioOut'); if (!diarioData) { out.innerHTML = ''; return; }
  const A = diarioData.abiertas || [], C = (diarioData.cerradas || []).slice().sort((x, y) => x.tCierre - y.tCierre);
  const act = diarioData.actualizado ? isoDT(new Date(diarioData.actualizado).getTime()) + ' UTC' : '—';
  const exitos = C.filter(c => c.pnl > 0).length;
  const pnlC = C.reduce((s, c) => s + c.pnl, 0), pnlF = A.reduce((s, o) => s + (o.pnlActual || 0), 0);
  const win = C.length ? exitos / C.length * 100 : 0;
  const worst = Math.min(0, ...C.map(c => c.minEq).filter(v => typeof v === 'number'));
  const kv = diarioData.curva || [];
  const margenes = C.map(c => c.margen).filter(Number.isFinite);
  const MG = margenes.length ? margenes.reduce((s, x) => s + x, 0) / margenes.length : ((diarioCfg && diarioCfg.margen) || 200);
  const MAXP = (diarioCfg && diarioCfg.maxParalelas) || 10;
  const maxPar = Math.max(A.length, ...kv.map(p => p.abiertas || 0));
  const capMax = Math.max(A.reduce((s, o) => s + (o.margen || 0), 0), ...kv.map(p => p.capital || 0));
  const retMax = capMax ? pnlC / capMax * 100 : 0;
  const avgPar = kv.length ? kv.reduce((s, p) => s + p.abiertas, 0) / kv.length : A.length;
  const pnls = C.map(c => c.pnl);
  const best = Math.max(...pnls), worstPnl = Math.min(...pnls);
  const avg = C.length ? pnlC / C.length : 0, medP = C.length ? med(pnls) : 0;
  const avgD = C.length ? C.reduce((s, c) => s + c.dias, 0) / C.length : 0;
  const fundTot = C.reduce((s, c) => s + (c.funding || 0), 0);
  let h = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">'
    + diarioChip('⏱ actualizado ' + act, 'muted')
    + diarioChip('📈 abiertas: ' + A.length + (A.length ? ' (' + fs2(pnlF) + ' flotante)' : ''), pnlF > 0 ? 'pos' : (pnlF < 0 ? 'neg' : 'muted'))
    + diarioChip('✔ cerradas: ' + C.length, 'muted')
    + (C.length ? diarioChip('acumulado ' + fs2(pnlC) + ' USDT', pnlC > 0 ? 'pos' : 'neg')
      + diarioChip('éxitos ' + exitos + '/' + C.length + ' (' + nf(win, 0) + '%)', win >= 50 ? 'pos' : 'muted')
      + diarioChip('media ' + fs2(avg) + '/op', avg > 0 ? 'pos' : 'neg')
      + diarioChip('mediana ' + fs2(medP), medP > 0 ? 'pos' : 'neg')
      + diarioChip('mejor ' + fs2(best), 'pos') + diarioChip('peor ' + fs2(worstPnl), 'neg')
      + diarioChip('duración media ' + nf(avgD, 1) + ' d', 'muted')
      + diarioChip('<span title="Suma del funding de todas las cerradas (ya descontado del PnL): con tasa positiva los largos pagan a los cortos cada 8 h">funding neto ⓘ</span> ' + fs2(fundTot), fundTot > 0 ? 'pos' : 'neg')
      + diarioChip('peor drawdown ' + nf(worst, 1) + '%', 'neg')
      + diarioChip('<span title="Cada operación usa el margen mínimo viable: N grids × notional mínimo del par / apalancamiento (+2% de holgura). Varía por activo y por rango.">margen mín. viable ⓘ (media ' + nf(MG, 0) + ')</span>', 'muted')
      + diarioChip('capital máx en uso: ' + nf(capMax, 0) + ' USDT', 'muted')
      + diarioChip('sobre capital máx usado: ' + nf(retMax, 1) + '%', retMax > 0 ? 'pos' : 'neg') : '')
    + '</div>';
  if (!C.length && !A.length) { h += '<div class="small">Aún no hay operaciones: el flujo diario abre solo cuando algún activo pasa la puerta de volatilidad. También puedes forzar una pasada desde la pestaña Actions del repositorio («Run workflow»).</div>'; }
  if ((diarioData.curva || []).length > 1) h += diarioCurve(diarioData.curva, pnlC, pnlF);
  else if (C.length) h += diarioChart(C, pnlC);
  if (C.length) h += diarioStats(C);
  h += diarioExpHTML();
  h += diarioSalHTML();
  h += diarioAniosHTML();
  h += diarioApalHTML();
  if (A.length) { h += '<h3 style="margin:12px 0 4px">Abiertas (' + A.length + ')</h3>' + A.map(o => tradeRow(o, false)).join(''); }
  if (C.length) {
    h += '<h3 style="margin:12px 0 4px">Cerradas (' + C.length + ') — ordena, filtra y pulsa una fila para revisar la configuración usada</h3>' + diarioCerradasHTML(C)
    + '<div class="small" style="margin-top:6px">«fin»: salida-arriba/abajo = el precio cerró fuera del rango · sl = stop · liq = liquidación · horizonte = 7 días cumplidos. «funding»: pago periódico del perpetuo (largos pagan a cortos si la tasa es positiva) — ya está descontado del PnL.</div>';
  }
  h += '<div class="small det" style="margin-top:8px"><b>Qué asume la curva:</b> cada operación usa el <b>margen mínimo viable</b> para su config (N grids × notional mínimo del par / apalancamiento, +2% de holgura) — por eso varía entre activos y entre operaciones; la media de este histórico es ' + nf(MG, 0) + ' USDT/op. El PnL de todas se <b>suma en USDT sin reinversión</b> — el eje empieza en 0 (es ganancia acumulada, no el saldo de una cuenta), y el área clara es el <b>capital en uso</b> (suma de márgenes de las operaciones abiertas; máximo ' + nf(capMax, 0) + ' USDT, media ' + nf(kv.length ? kv.reduce((s, p) => s + (p.capital || 0), 0) / kv.length : 0, 0) + '). Las operaciones en paralelo tienen tope de ' + MAXP + '. No hay interés compuesto: el resultado no crece exponencialmente porque nunca se reinvierte. El histórico se llenó una vez con un recorrido simulado desde el 01-09-2026: cada día decidió solo con datos anteriores a ese día (sin mirar el futuro). Desde entonces, GitHub Actions añade cada día real. El P&L es de <b>llenado simulado</b> (compras/ventas a los niveles del grid con velas de 1 h, comisiones y funding reales): sin slippage ni llenados parciales. Es el diario para demostrar si la ventaja existe antes de arriesgar dinero real.</div>';
  out.innerHTML = h;
}
function diarioChart(C, total) {
  const W = Math.min(860, Math.max(320, ($('opDiarioOut').clientWidth || 600) - 24)), H = 190;
  let cum = 0; const pts = C.map(c => { cum += c.pnl; return { sym: c.sym, cum: +cum.toFixed(2), pnl: c.pnl }; });
  const mx = Math.max(1, ...pts.map(p => Math.abs(p.cum))) * 1.15;
  const x0 = 44, x1 = W - 10, yMid = (16 + H - 30) / 2;
  const sy = v => yMid - (v / mx) * (yMid - 16), sx = i => pts.length > 1 ? x0 + (x1 - x0) * i / (pts.length - 1) : (x0 + x1) / 2;
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;border:1px solid rgba(0,0,0,.08);border-radius:6px;background:#fff">';
  s += '<line x1="' + x0 + '" y1="' + sy(0) + '" x2="' + x1 + '" y2="' + sy(0) + '" stroke="#999" stroke-dasharray="3 3"/>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(mx) + 4) + '" font-size="10" fill="#666" text-anchor="end">+' + nf(mx, 0) + '</text>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(0) + 4) + '" font-size="10" fill="#666" text-anchor="end">0</text>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(-mx) + 4) + '" font-size="10" fill="#666" text-anchor="end">−' + nf(mx, 0) + '</text>';
  let d = ''; pts.forEach((p, i) => { d += (i ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(p.cum).toFixed(1) + ' '; });
  s += '<path d="' + d + '" fill="none" stroke="#2456d6" stroke-width="2"/>';
  pts.forEach((p, i) => { s += '<circle cx="' + sx(i).toFixed(1) + '" cy="' + sy(p.cum).toFixed(1) + '" r="3" fill="' + (p.pnl > 0 ? '#1a9850' : '#d73027') + '"><title>' + p.sym + ' ' + fs2(p.pnl) + ' · acumulado ' + fs2(p.cum) + '</title></circle>'; });
  s += '<text x="' + (W - 8) + '" y="14" font-size="11" fill="#333" text-anchor="end">PnL acumulado por operación cerrada: ' + fs2(total) + ' USDT (' + pts.length + ')</text>';
  s += '</svg>';
  return s;
}
function diarioCurve(curva, pnlC, pnlF) {
  const W = Math.min(860, Math.max(320, ($('opDiarioOut').clientWidth || 600) - 24)), H = 210;
  const P = curva, n = P.length;
  const real = P.map(p => p.realizado), tot = P.map(p => p.realizado + p.flotante);
  const caps = P.map(p => p.capital || 0), hasCap = caps.some(v => v > 0), mxCap = Math.max(1, ...caps);
  const mx = Math.max(1, ...real.map(Math.abs), ...tot.map(Math.abs)) * 1.15;
  const x0 = 52, x1 = W - 12, yMid = (16 + H - 34) / 2;
  const sy = v => yMid - (v / mx) * (yMid - 16), sx = i => n > 1 ? x0 + (x1 - x0) * i / (n - 1) : (x0 + x1) / 2;
  const yCap = v => (H - 30) - ((v / mxCap) * ((H - 30) - 18));
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;border:1px solid rgba(0,0,0,.08);border-radius:6px;background:#fff">';
  s += '<line x1="' + x0 + '" y1="' + sy(0) + '" x2="' + x1 + '" y2="' + sy(0) + '" stroke="#999" stroke-dasharray="3 3"/>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(mx) + 4) + '" font-size="10" fill="#666" text-anchor="end">+' + nf(mx, 0) + '</text>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(0) + 4) + '" font-size="10" fill="#666" text-anchor="end">0</text>';
  s += '<text x="' + (x0 - 4) + '" y="' + (sy(-mx) + 4) + '" font-size="10" fill="#666" text-anchor="end">−' + nf(mx, 0) + '</text>';
  if (hasCap) {
    let area = 'M' + x0 + ' ' + (H - 30) + ' ';
    caps.forEach((v, i) => { area += 'L' + sx(i).toFixed(1) + ' ' + yCap(v).toFixed(1) + ' '; });
    area += 'L' + sx(n - 1).toFixed(1) + ' ' + (H - 30) + ' Z';
    s += '<path d="' + area + '" fill="rgba(127,167,232,.18)" stroke="none"/>';
    let dc = ''; caps.forEach((v, i) => { dc += (i ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + yCap(v).toFixed(1) + ' '; });
    s += '<path d="' + dc + '" fill="none" stroke="#7fa7e8" stroke-width="1.3" stroke-dasharray="5 3"/>';
    s += '<text x="' + x1 + '" y="14" font-size="10.5" fill="#7fa7e8" text-anchor="end">capital en uso (máx ' + nf(mxCap, 0) + ' USDT, escala propia)</text>';
  }
  const line = arr => { let d = ''; arr.forEach((v, i) => { d += (i ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(v).toFixed(1) + ' '; }); return d; };
  s += '<path d="' + line(tot) + '" fill="none" stroke="#8a93a5" stroke-width="1.4" stroke-dasharray="4 3"/>';
  s += '<path d="' + line(real) + '" fill="none" stroke="#2456d6" stroke-width="2"/>';
  const labels = [0, Math.floor(n / 2), n - 1];
  labels.forEach(i => { s += '<text x="' + sx(i).toFixed(1) + '" y="' + (H - 6) + '" font-size="10" fill="#666" text-anchor="' + (i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle')) + '">' + dmy(P[i].t).slice(0, 5) + '</text>'; });
  s += '<circle cx="' + sx(n - 1).toFixed(1) + '" cy="' + sy(real[n - 1]).toFixed(1) + '" r="3.5" fill="#2456d6"><title>hoy: ' + fs2(real[n - 1]) + ' realizado</title></circle>';
  s += '<text x="' + (x0 + 4) + '" y="14" font-size="11" fill="#333">';
  s += '<tspan fill="#2456d6">■</tspan> realizado ' + fs2(pnlC) + ' USDT · <tspan fill="#8a93a5">■</tspan> total (con flotante ' + fs2(pnlF) + ') · ' + n + ' días</text>';
  s += '<text x="' + x0 + '" y="' + (H - 16) + '" font-size="10" fill="#666">eje Y: PnL acumulado en USDT, sin reinversión — no es el saldo de una cuenta</text>';
  s += '</svg>';
  return s;
}
async function loadDiario() {
  $('opDiarioEst').textContent = 'cargando…';
  try {
    diarioCfg = await loadGridConfig();
    try { const re = await fetch('estado/experimento-horizonte.json', { cache: 'no-store' }); if (re.ok) diarioExp = await re.json(); } catch (e) { }
    try { const rs = await fetch('estado/experimento-salidas.json', { cache: 'no-store' }); if (rs.ok) diarioSal = await rs.json(); } catch (e) { }
    try { const ra = await fetch('estado/experimento-anios.json', { cache: 'no-store' }); if (ra.ok) diarioAnios = await ra.json(); } catch (e) { }
    try { const rl = await fetch('estado/experimento-apalancamiento.json', { cache: 'no-store' }); if (rl.ok) diarioApal = await rl.json(); } catch (e) { }
    const r = await fetch('estado/operaciones.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    diarioData = await r.json();
    $('opDiarioEst').textContent = '';
    renderDiario();
  } catch (e) {
    $('opDiarioEst').innerHTML = '<span class="neg">no se pudo leer estado/operaciones.json (' + e.message + ')</span>';
    $('opDiarioOut').innerHTML = '<div class="small">Si abres la página como <b>archivo local</b> (file://) el navegador bloquea la lectura de archivos vecinos: usa «cargar operaciones.json a mano» (descárgalo del repo) o abre la herramienta desde GitHub Pages, donde se lee solo.</div>';
  }
}
$('opDiarioBtn').addEventListener('click', loadDiario);
$('opDiarioCsv').addEventListener('click', () => {
  if (!diarioData || !(diarioData.cerradas || []).length) { $('opDiarioEst').innerHTML = '<span class="neg">no hay cerradas todavía</span>'; return; }
  const head = 'sym,apertura,cierre,dias,modo,P0,rango_inf,rango_sup,grids,apalancamiento,sl_pct,fin,salida_precio,pnl_usdt,pnl_pct,funding_usdt,peor_patrimonio_pct,p_stays,prob_up,beta,regimen,resultado';
  const rows = diarioData.cerradas.map(c => [c.sym, new Date(c.tApertura).toISOString(), new Date(c.tCierre).toISOString(), c.dias, c.mode || 'long', c.P0, c.lo, c.hi, c.N, c.lev, c.sl, c.fin, c.exitP, c.pnl, c.pnlPct, c.funding ?? '', c.minEq, c.staysP ?? '', c.probUp ?? '', c.beta ?? '', c.regime ?? '', c.pnl > 0 ? 'exito' : 'fracaso'].join(','));
  const blob = new Blob([head + '\n' + rows.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'cerradas-diario.csv'; a.click();
});
$('opDiarioFile').addEventListener('change', ev => {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => { try { diarioData = JSON.parse(rd.result); $('opDiarioEst').textContent = ''; renderDiario(); } catch (e) { $('opDiarioEst').innerHTML = '<span class="neg">JSON inválido: ' + e.message + '</span>'; } };
  rd.readAsText(f);
});
