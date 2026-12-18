'use strict';
/* Vistas: simulador único, crashes históricos, proyección y retro-prueba.
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

/* ================= simulador único ================= */
$('s_startmode').addEventListener('change',()=>{
  const m=$('s_startmode').value;
  $('s_daywrap').style.display = m==='days'?'':'none';
  $('s_date').style.display = m==='date'?'':'none';
});
$('runSim').addEventListener('click', async ()=>{
  try{
    readBase();
    const P=readParams();
    const sym=$('symbol').value.trim().toUpperCase();
    const horizon=Math.max(1,Math.round(+$('s_horizon').value||60));
    const cpd=CPD[P.itv], intMs=INT_MS[P.itv];
    let startMs;
    const mode=$('s_startmode').value;
    let nowH = Date.now(); nowH -= nowH % intMs;
    if(mode==='days'){ const d=Math.max(1,Math.round(+$('s_days').value||7)); startMs=nowH - d*DAY; }
    else if(mode==='date'){ const v=$('s_date').value; startMs = Date.parse(v+':00Z'); if(!startMs) throw new Error('fecha inválida'); }
    else { startMs = nowH - horizon*DAY; }
    setStatus('Cargando velas '+P.itv+'…');
    const C=await fetchRange(sym,P.itv,startMs,startMs+ (horizon+2)*DAY, (horizon+3)*cpd+5);
    if(!C.length) throw new Error('sin velas en ese rango');
    // simular exactamente el horizonte pedido: ni un día más allá del límite
    C.length = Math.min(C.length, horizon*cpd + 1);
    let loAbs=P.lo, hiAbs=P.hi, simMode=P.mode, simLev=P.leverage, simN=P.N, recTxt='';
    if($('sim_rec').checked){
      const t0=startMs;
      const past=await fetchRange(sym,P.itv,t0-60*DAY,t0-1,60*cpd+5);
      const pastB=await fetchRange('BTCUSDT','1h',t0-60*DAY,t0-1,60*cpd+5);
      if(past.length<500) throw new Error('sin datos previos suficientes para la recomendación');
      const map=new Map();
      for(let i=1;i<pastB.length;i++) map.set(pastB[i].t, Math.log(pastB[i].c/pastB[i-1].c));
      const pairs=[];
      for(let i=1;i<past.length;i++){ const r=map.get(past[i].t); if(r!==undefined) pairs.push([Math.log(past[i].c/past[i-1].c), r]); }
      if(pairs.length<200) throw new Error('no se pudieron alinear '+sym+' y BTC para la recomendación');
      const bt=estimateBeta(pairs);
      const P0r=past[past.length-1].c;
      const reg=trendStat(past.slice(Math.max(0,past.length-168)),7);
      const proj=project(P0r,pairs,{beta:bt.beta,days:horizon,intH:1,paths:800,seed:20261213,volDays:7,volScale:true});
      const rec=recommend(proj,{N:P.N,margin:P.margin,sizing:P.sizing,maker:P.maker,taker:P.taker,mmr:P.mmr,levCap:P.leverage,autoN:$('p_auton').checked,atr:atr14(past),levMode:'conf',regFilter:'none',atrMul:0.6});
      if(rec.skip) throw new Error('sin tendencia clara en los 60 días previos: el perfil no abriría');
      loAbs=rec.lo; hiAbs=rec.hi; simMode=rec.mode; simLev=rec.leverage; simN=rec.N;
      recTxt=' · recomendación usada: '+(rec.mode==='long'?'largo':rec.mode==='short'?'corto':'neutro')+' '+rec.leverage+'x, rango '+nf(rec.lo,1)+'–'+nf(rec.hi,1)+', '+rec.N+' grids (0,6×ATR)';
    } else {
      if(P.rmode==='pct'){ loAbs=C[0].o*(1+P.loPct/100); hiAbs=C[0].o*(1+P.hiPct/100); }
    }
    if(hiAbs<=loAbs) throw new Error('el límite superior debe ser mayor que el inferior');
    let fund=null;
    if(!state.demo){ try{ fund=await fetchFunding(sym,startMs,startMs+(horizon+2)*DAY); }catch(e){} }
    setStatus('Simulando…');
    const p2=Object.assign({},P,{mode:simMode,leverage:simLev,N:simN});
    const res=simulate(C, simParams(p2,loAbs,hiAbs,{keepDetail:true,audit:true,fund}));
    renderSingle(sym,C,res,p2,horizon,recTxt);
    setStatus('✔ simulación completada');
  }catch(e){ showError(e.message); }
});

function renderSingle(sym,C,res,P,horizon,recTxt){
  const pnl=(v)=> v===null?'—':`<span class="${pctCls(v)}">${v>0?'+':''}${nf(v,1)}</span>`;
  const rows=[];
  const kpi=(l,v)=>`<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
  const pnlP = v => v===null?'—':`${pnl(v)} <span class="small">${(v>0?'+':'')+nf(v/P.margin*100,1)}%</span>`;
  const endI=Math.min(C.length-1, Math.round(horizon*CPD[P.itv]));
  rows.push(kpi('Margen invertido', nf(P.margin,0)+' USDT'));
  rows.push(kpi('P&L al fin de los datos', pnlP(res.pnlEnd)));
  rows.push(kpi('P&L a 30 días', pnlP(res.pnl30)));
  rows.push(kpi('P&L a 60 días', pnlP(res.pnl60)));
  rows.push(kpi('Peor patrimonio', `<span class="neg">${nf(res.minEq,0)}%</span>`));
  rows.push(kpi('Pares completados', res.pairs));
  rows.push(kpi('Liquidación', res.liqDay!==null?`<span class="neg">día ${nf(res.liqDay,1)}</span>`:'no'));
  rows.push(kpi('Salida del rango', res.exDay!==null?`día ${nf(res.exDay,1)} (${res.exUp?'arriba':'abajo'})`:'no'));
  rows.push(kpi('Precio a 60 días', res.price60===null?'—':`<span class="${pctCls(res.price60)}">${res.price60>0?'+':''}${nf(res.price60,1)}%</span>`));
  let html=`<div class="card"><h3>Resultado — ${sym} · ${dmy(C[0].t)} → ${dmy(C[endI].t)} · ${nf(C.length,0)} velas de ${P.itv}</h3>
    <div class="kpis">${rows.join('')}</div>
    <div class="small">Entrada a ${nf(res.P0,2)} · rango ${nf(res.lo,2)}–${nf(res.hi,2)} (paso ${nf(res.step,2)}) · ${nf(res.q*res.P0,1)} USDT por orden · comisiones pagadas ${nf(res.fees,2)} USDT · funding incluido ${nf(res.fundingPaid,2)} USDT · beneficio de grid (pares cerrados) ${nf(res.realized,2)} USDT · <b>todas las cuentas sobre el margen invertido de ${nf(P.margin,0)} USDT</b>
    ${res.auditMax<1e-6?' · <span class="pos">contabilidad verificada</span>':' · <span class="neg">⚠ desviación de contabilidad '+nf(res.auditMax,6)+'</span>'}
    ${recTxt?'<br><b>'+recTxt+'</b>':''}</div>
    <div class="small" style="margin-top:4px">Estimación de liquidación si se llenara todo un lado: compra <b>${res.liqLong===null?'—':nf(res.liqLong,0)}</b> · venta <b>${res.liqShort===null?'—':nf(res.liqShort,0)}</b> (aprox.; Binance muestra el suyo al crear el bot).</div></div>`;
  html+=`<div class="grid2">
    <div class="card"><h3>Precio y niveles del grid</h3><canvas id="c_price"></canvas></div>
    <div class="card"><h3>Patrimonio (margen + P&L)</h3><canvas id="c_eq"></canvas></div></div>`;
  $('simOut').innerHTML=html;
  const pc=$('c_price'), ec=$('c_eq');
  const chP=Chart(pc), chE=Chart(ec);
  const levels=[]; for(let i=0;i<=P.N;i++){ const y=res.lo+i*res.step; if(i%Math.max(1,Math.round(P.N/12))===0||i===P.N) levels.push({y,color:'rgba(240,160,75,.55)',dash:[2,4],label:nf(y,0)}); }
  const n=Math.min(C.length,res.eq.length);
  chP.draw({
    series:[{label:'Precio (cierre)',color:'#9aa7bd',data:C.slice(0,n).map(c=>({x:c.t,y:c.c}))}],
    hLines:[...levels,{y:res.lo,color:'#f0a04b',dash:[6,4],label:'inferior'},{y:res.hi,color:'#f0a04b',dash:[6,4],label:'superior'}],
    bands:[{lo:res.lo,hi:res.hi,color:'rgba(240,160,75,.06)'}],
    markers:res.trades.filter(t=>t.i<n).map(t=>({x:C[t.i].t,y:t.price,dir:t.side,color:t.side>0?'#2fbf8f':'#ef5350'})),
    vLines:[{x:C[0].t,color:'#4f8cff'}],
    tipFn:i=>[dmyHM(C[i].t),'precio: '+nf(C[i].c,2),'equity: '+(res.eq[i]!==undefined?nf(res.eq[i],2)+' USDT':'—')],
    fmtY:v=>nf(v,0)
  });
  chE.draw({
    series:[{label:'Patrimonio',color:'#4f8cff',data:res.eq.map((v,i)=>({x:C[i].t,y:v}))}],
    hLines:[{y:P.margin,color:THEME.hline,dash:[2,4],label:'inicial'}],
    tipFn:i=>[dmyHM(C[i].t),'equity: '+(res.eq[i]!==undefined?nf(res.eq[i],2)+' USDT':'—')],
    fmtY:v=>nf(v,0)
  });
}

/* ================= batch ================= */
let CFGS=[
  {name:'Neutro 3x',lev:3,mode:'neutral',sizing:'equal',close:false},
  {name:'Neutro 12x',lev:12,mode:'neutral',sizing:'equal',close:false},
  {name:'Largo 3x',lev:3,mode:'long',sizing:'equal',close:false},
];
let EPISODES=[], BATCH=[];
function renderCfgs(){
  $('cfgList').innerHTML=CFGS.map((c,i)=>`<div class="cfgrow">
    <input value="${c.name}" data-i="${i}" data-f="name" style="width:130px">
    <input type="number" value="${c.lev}" data-i="${i}" data-f="lev" style="width:60px" title="apalancamiento">
    <select data-i="${i}" data-f="mode"><option value="neutral"${c.mode==='neutral'?' selected':''}>neutro</option><option value="long"${c.mode==='long'?' selected':''}>largo</option></select>
    <select data-i="${i}" data-f="sizing"><option value="equal"${c.sizing==='equal'?' selected':''}>repartido</option><option value="side"${c.sizing==='side'?' selected':''}>lado completo</option></select>
    <label class="small"><input type="checkbox" data-i="${i}" data-f="close"${c.close?' checked':''}> cerrar al salir</label>
    <button class="sec mini" data-del="${i}">✕</button></div>`).join('');
  $('cfgList').querySelectorAll('input,select').forEach(el=>el.addEventListener('change',()=>{
    const i=+el.dataset.i, f=el.dataset.f;
    CFGS[i][f] = el.type==='checkbox' ? el.checked : (f==='lev' ? +el.value : el.value);
  }));
  $('cfgList').querySelectorAll('[data-del]').forEach(b=>b.addEventListener('click',()=>{ CFGS.splice(+b.dataset.del,1); renderCfgs(); }));
}
$('addCfg').addEventListener('click',()=>{ CFGS.push({name:'Config '+(CFGS.length+1),lev:3,mode:'neutral',sizing:'equal',close:false}); renderCfgs(); });
renderCfgs();

$('btnDetect').addEventListener('click', async ()=>{
  try{
    readBase();
    const sym=$('symbol').value.trim().toUpperCase();
    setStatus('Cargando datos diarios…');
    const D=await loadDaily(sym);
    const eps=findEpisodes(D, +$('b_thr').value||20, +$('b_days').value||5, +$('b_merge').value||15, +$('b_delay').value||7);
    const horizon=Math.max(5,Math.round(+$('b_horizon').value||60));
    EPISODES=eps.filter(e=> e.entry+horizon < D.length);
    const descart=eps.length-EPISODES.length;
    $('epList').innerHTML=`${EPISODES.length} episodios con datos suficientes`+(descart?` · ${descart} descartados (horizonte incompleto)`:'')+': '+
      EPISODES.map(e=>`<span class="chip">${dmy(D[e.start].t)} → ${dmy(D[e.end].t)}</span>`).join('');
    $('btnRun').disabled=!EPISODES.length;
    setStatus('✔ '+EPISODES.length+' episodios detectados');
  }catch(e){ showError(e.message); }
});

$('btnRun').addEventListener('click', async ()=>{
  try{
    const P=readParams();
    const sym=$('symbol').value.trim().toUpperCase();
    const horizon=Math.max(5,Math.round(+$('b_horizon').value||60));
    if(!CFGS.length) throw new Error('añade al menos una configuración a comparar');
    const loPct=+$('b_lopct').value, hiPct=+$('b_hipct').value;
    if(hiPct<=loPct) throw new Error('el % superior debe ser mayor que el inferior');
    const D=state.daily;
    const cpd=CPD[P.itv];
    BATCH=[];
    setStatus('Descargando velas horarias…'); 
    let done=0;
    const Cs=await Promise.all(EPISODES.map(async e=>{
      const C=await fetchRange(sym,P.itv,D[e.entry].t, D[e.entry].t+(horizon+1)*DAY, horizon*cpd+5);
      C.length = Math.min(C.length, horizon*cpd + 1);
      done++; $('prog').style.width=(done/EPISODES.length*60)+'%';
      return C;
    }));
    setStatus('Simulando…');
    let sdone=0;
    for(let i=0;i<EPISODES.length;i++){
      const C=Cs[i];
      const per=CFGS.map(cfg=>{
        if(!C||C.length<horizon*cpd+1) return null;
        const loAbs=C[0].o*(1+loPct/100), hiAbs=C[0].o*(1+hiPct/100);
        const p2={...simParams(P,loAbs,hiAbs,{keepDetail:true}), leverage:cfg.lev, mode:cfg.mode, sizing:cfg.sizing, closeOnExit:cfg.close};
        return simulate(C,p2);
      });
      BATCH.push({ep:EPISODES[i],C,per});
      sdone++; $('prog').style.width=(60+40*sdone/EPISODES.length)+'%';
    }
    renderBatch(P,horizon);
    $('prog').style.width='0';
    $('btnCsv').disabled=false;
    setStatus('✔ '+BATCH.length+' episodios × '+CFGS.length+' configuraciones');
  }catch(e){ showError(e.message); }
});

function renderBatch(P,horizon){
  const nameCol=CFGS.map(c=>c.name);
  let html=`<div class="card"><h3>Resultados por episodio (P&L a ${horizon} días, USDT)</h3><div class="scroll"><table><thead><tr>
    <th>Entrada</th><th>Precio</th><th>Precio a 30d</th>${nameCol.map(n=>`<th>${n}</th>`).join('')}</tr></thead><tbody>`;
  BATCH.forEach((b,i)=>{
    html+=`<tr class="click" data-ep="${i}"><td>${dmy(b.C[0].t)}</td><td>${nf(b.C[0].o,2)}</td><td>${b.per[0]&&b.per[0].price30!==null?(b.per[0].price30>0?'+':'')+nf(b.per[0].price30,1)+'%':'—'}</td>`+
      b.per.map(r=>{ if(!r) return '<td class="muted">sin datos</td>';
        const flags=[]; if(r.liqDay!==null) flags.push('LIQ d'+nf(r.liqDay,1)); if(r.exDay!==null&&r.pnl60!==null) flags.push((r.exUp?'↑':'↓')+nf(r.exDay,0)+'d');
        const v = r.pnl60===null?'—':(r.pnl60>0?'+':'')+nf(r.pnl60,1);
        const t = r.pnl60===null?'':nf(r.pnl60/P.margin*100,1)+'% del margen';
        return `<td class="${pctCls(r.pnl60)}" title="${t}">${v}${flags.length?' <span class="muted small">('+flags.join(', ')+')</span>':''}</td>`; }).join('')+'</tr>';
  });
  html+='</tbody></table></div><div class="small">LIQ = liquidado · ↑/↓ = cerrado por salida del rango (arriba/abajo). Toca una fila para ver su gráfico.</div></div>';
  // resumen
  html+=`<div class="card"><h3>Resumen por configuración (cuentas sobre ${nf(P.margin,0)} USDT de margen)</h3><table><thead><tr><th>Config</th><th>Casos</th><th>Perdedores</th><th>Liquidados</th><th>Mediana 30d</th><th>Mediana 60d</th><th>Mejor 60d</th><th>Peor 60d</th></tr></thead><tbody>`;
  const mp = v => v===null?'—':`${v>0?'+':''}${nf(v,1)} <span class="small">(${(v>0?'+':'')+nf(v/P.margin*100,1)}%)</span>`;
  CFGS.forEach((c,ci)=>{
    const rs=BATCH.map(b=>b.per[ci]).filter(Boolean);
    const p30=rs.map(r=>r.pnl30).filter(v=>v!==null), p60=rs.map(r=>r.pnl60).filter(v=>v!==null);
    html+=`<tr><td>${c.name}</td><td>${rs.length}</td>
      <td class="${rs.filter(r=>r.pnl60<0).length>rs.length/2?'neg':''}">${rs.filter(r=>r.pnl60<0).length} de ${rs.length}</td>
      <td class="${rs.filter(r=>r.liqDay!==null).length?'neg':''}">${rs.filter(r=>r.liqDay!==null).length}</td>
      <td>${p30.length?mp(med(p30)):'—'}</td>
      <td>${p60.length?mp(med(p60)):'—'}</td>
      <td class="pos">${p60.length?mp(Math.max(...p60)):'—'}</td>
      <td class="neg">${p60.length?mp(Math.min(...p60)):'—'}</td></tr>`;
  });
  html+='</tbody></table></div>';
  html+=`<div class="card"><h3>P&L a ${horizon} días por episodio</h3><canvas id="c_bars"></canvas></div>`;
  html+=`<div class="grid2"><div class="card"><h3 id="detTitle">Detalle de episodio</h3><canvas id="c_epPrice"></canvas></div>
    <div class="card"><h3>Patrimonio del episodio</h3><canvas id="c_epEq"></canvas></div></div>`;
  $('batchOut').innerHTML=html;
  const colors=['#4f8cff','#f0a04b','#2fbf8f','#c678dd','#ef5350','#56b6c2'];
  const bc=Bars($('c_bars'));
  bc.draw({groups:BATCH.map(b=>({label:iso(b.C[0].t).slice(2),bars:CFGS.map((c,ci)=>({v:b.per[ci]?b.per[ci].pnl60||0:0,color:colors[ci%colors.length],name:c.name}))})),
    legend:CFGS.map((c,ci)=>c.name), fmt:v=>nf(v,0), margin:P.margin});
  const selEp=(i)=>{
    const b=BATCH[i]; if(!b) return;
    document.querySelectorAll('#batchOut tr.click').forEach(r=>r.classList.toggle('sel',+r.dataset.ep===i));
    const cfgIdx=0;
    const r=b.per[cfgIdx]; if(!r) return;
    $('detTitle').textContent='Detalle — '+iso(b.C[0].t)+' ('+CFGS[cfgIdx].name+')';
    const loAbs=r.lo, hiAbs=r.hi, N=P.N, st=r.step;
    const levels=[]; for(let k=0;k<=N;k++){ const y=loAbs+k*st; if(k%Math.max(1,Math.round(N/12))===0||k===N) levels.push({y,color:'rgba(240,160,75,.5)',dash:[2,4]}); }
    const n=Math.min(b.C.length,r.eq.length);
    Chart($('c_epPrice')).draw({
      series:[{label:'Precio',color:'#9aa7bd',data:b.C.slice(0,n).map(x=>({x:x.t,y:x.c}))}],
      hLines:[...levels,{y:loAbs,color:'#f0a04b',dash:[6,4]},{y:hiAbs,color:'#f0a04b',dash:[6,4]}],
      bands:[{lo:loAbs,hi:hiAbs,color:'rgba(240,160,75,.06)'}],
      vLines:[{x:b.C[0].t,color:'#4f8cff'}],
      markers:r.trades.filter(t=>t.i<n).map(t=>({x:b.C[t.i].t,y:t.price,dir:t.side,color:t.side>0?'#2fbf8f':'#ef5350'})),
      legend:false, tipFn:idx=>[isoDT(b.C[idx].t),'precio: '+nf(b.C[idx].c,2)], fmtY:v=>nf(v,0)
    });
    Chart($('c_epEq')).draw({
      series:CFGS.map((c,ci)=>({label:c.name,color:colors[ci%colors.length],data:(b.per[ci]?b.per[ci].eq:[]).map((v,k)=>({x:b.C[k].t,y:v}))})),
      hLines:[{y:P.margin,color:THEME.hline,dash:[2,4]}],
      tipFn:idx=>[isoDT(b.C[idx].t)].concat(CFGS.map((c,ci)=>c.name+': '+(b.per[ci]&&b.per[ci].eq[idx]!==undefined?nf(b.per[ci].eq[idx],1):'—'))),
      fmtY:v=>nf(v,0)
    });
  };
  document.querySelectorAll('#batchOut tr.click').forEach(r=>r.addEventListener('click',()=>selEp(+r.dataset.ep)));
  if(BATCH.length) selEp(0);
}

$('btnCsv').addEventListener('click',()=>{
  const head=['episodio','entrada','precio','precio30_pct'].concat(...CFGS.map(c=>[c.name+'_pnl30',c.name+'_pnl60',c.name+'_liq_dia',c.name+'_salida_dia']));
  const lines=[head.join(',')];
  BATCH.forEach(b=>{
    const row=[iso(b.C[0].t),iso(b.C[0].t),nf(b.C[0].o,4),b.per[0]&&b.per[0].price30!==null?b.per[0].price30:''];
    CFGS.forEach((c,ci)=>{ const r=b.per[ci];
      row.push(r?(r.pnl30??''):'', r?(r.pnl60??''):'', r&&r.liqDay!==null?r.liqDay:'', r&&r.exDay!==null?r.exDay+(r.exUp?'(arriba)':'(abajo)'):''); });
    lines.push(row.join(','));
  });
  const blob=new Blob([lines.join('\n')],{type:'text/csv'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='grid-lab.csv'; a.click();
});

function drawFan(cv,proj,t0,fwd,extraH,intMs,ctxData){
  const step=intMs||36e5;
  const line=k=>[{x:t0,y:proj.P0}].concat(proj.bands.map((b,i)=>({x:t0+(i+1)*step,y:b[k]})));
  const series=[{label:'mediana proyectada',color:'#4f8cff',data:line('p50')}];
  if(fwd&&fwd.length) series.push({label:'precio real',color:'#f0a04b',data:[{x:t0,y:fwd[0].o}].concat(fwd.map(c=>({x:c.t+step,y:c.c})))});
  if(ctxData&&ctxData.length) series.push({label:'precio previo (contexto)',color:'#7d8797',width:1,data:ctxData.map(c=>({x:c.t+step,y:c.c}))});
  Chart(cv).draw({
    fills:[{upper:line('p95'),lower:line('p5'),color:'rgba(79,140,255,.10)'},{upper:line('p75'),lower:line('p25'),color:'rgba(79,140,255,.22)'}],
    series,
    hLines:[{y:proj.P0,color:THEME.hline,dash:[2,4],label:'entrada'}].concat(extraH||[]),
    vLines:[{x:t0,color:THEME.mut}],
    tipFn:i=>{ if(i===0) return ['inicio '+dmyHM(t0),'entrada: '+nf(proj.P0,2)];
      const b=proj.bands[Math.min(i-1,proj.bands.length-1)]; const out=[dmyHM(t0+i*step),
      'P50: '+nf(b.p50,2),'P25–P75: '+nf(b.p25,2)+' – '+nf(b.p75,2),'P5–P95: '+nf(b.p5,2)+' – '+nf(b.p95,2)];
      if(fwd&&fwd[i-1]) out.push('real: '+nf(fwd[i-1].c,2)); return out; },
    fmtY:v=>nf(v,0)
  });
}
function projCards(proj,rec,rangeNow,beta,P){
  const pr=v=>nf(v*100,1)+'%';
  const kpi=(l,v)=>`<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
  let html='<div class="kpis">';
  html+=kpi('P(alza al cierre)', pr(rec.probUp));
  html+=kpi('Rango recomendado', nf(rec.lo,0)+'–'+nf(rec.hi,0));
  html+=kpi('Modo recomendado', rec.mode==='long'?'Largo':rec.mode==='short'?'Corto':'Neutro');
  html+=kpi('Apalancamiento recomendado', nf(rec.leverage,0)+'x'+(rec.conf!==null&&rec.conf!==undefined?' <span class="small">(confianza '+nf(rec.conf*100,0)+'%)</span>':''));
  html+=kpi('Grids recomendados', rec.N+(rec.autoN?' <span class="small">(1,3×rango/ATR)</span>':' <span class="small">(fijo)</span>'));
  const ordSz=rec.leverage*P.margin/((P.sizing==='binance'?2:1)*rec.N);
  html+=kpi('Tamaño por orden ≈', `${nf(ordSz,1)} USDT`+(ordSz<5?' <span class="neg">⚠ menor que el mínimo de Binance</span>':''));
  const stepR=(rec.hi-rec.lo)/rec.N;
  html+=kpi('Ganancia por ciclo ≈', nf(stepR/proj.P0*100,2)+'%');
  const lbR=liqBounds(proj.P0,rec.lo,rec.hi,rec.N,rec.leverage,P.sizing,P.margin,P.maker,P.taker,P.mmr,rec.mode);
  const liqTxt = rec.mode==='long'? nf(lbR.liqLong,1) : rec.mode==='short'? nf(lbR.liqShort,1) : nf(lbR.liqLong,0)+' / '+nf(lbR.liqShort,0);
  html+=kpi('LiQ estimada', liqTxt+(rec.mode==='neutral'?' <span class="small">(compra/venta)</span>':'')+' <span class="small">— compara con la que muestra Binance</span>');
  html+=kpi('SL sugerido', `−${nf((P.sl||0.5)*100,0)}% del margen <span class="small">cierra el bot antes de llegar a liquidación; activo en las simulaciones</span>`);
  html+=kpi('P(se mantiene el rango)', pr(rec.probs.stays));
  html+=kpi('P(sale por abajo)', pr(rec.probs.down));
  html+=kpi('P(sale por arriba)', pr(rec.probs.up));
  html+=kpi('Cierre final P5–P95', nf(proj.end.p5,0)+' – '+nf(proj.end.p95,0));
  html+=kpi('Beta BNB/BTC (horaria)', nf(beta,2));
  html+='</div>';
  html+=`<div class="small det">Reglas: rango = P10 de mínimos a P90 de máximos · modo por sesgo del cierre · apalancamiento = el mayor que mantiene la liquidación fuera del escenario P5–P95 del horizonte. <b>Válido para el horizonte proyectado</b>; para plazos mayores usa la pestaña «Crashes históricos» y baja el apalancamiento.</div>`;
  if(rangeNow) html+=`<div class="small" style="margin-top:4px">Con tu rango actual (${nf(rangeNow.lo,0)}–${nf(rangeNow.hi,0)}): P(se mantiene) ${pr(rangeNow.probs.stays)} · P(sale abajo) ${pr(rangeNow.probs.down)} · P(sale arriba) ${pr(rangeNow.probs.up)}</div>`;
  return html;
}
$('btnProj').addEventListener('click', async ()=>{
  try{
    readBase();
    const P=readParams(); const sym=$('symbol').value.trim().toUpperCase();
    const pp=projParams(); const nowH=Date.now();
    setStatus('Cargando velas horarias de '+sym+' y BTC…');
    const past=await fetchRange(sym,'1h',nowH-pp.look*DAY,nowH,pp.look*24+5);
    const pastB=await fetchRange('BTCUSDT','1h',nowH-pp.look*DAY,nowH,pp.look*24+5);
    if(past.length<200||pastB.length<200) throw new Error('datos horarios insuficientes');
    const pairs=alignedRets(past,pastB);
    if(pairs.length<200) throw new Error('no se pudieron alinear '+sym+' y BTC');
    const beta=estimateBeta(pairs);
    const P0=past[past.length-1].c;
    const reg=trendStat(past,7);
    const proj=project(P0,pairs,{beta:beta.beta,days:pp.days,paths:pp.paths,seed:pp.seed,volDays:pp.volDays,volScale:pp.volScale});
    const rec=recommend(proj,{N:P.N,margin:P.margin,sizing:P.sizing,maker:P.maker,taker:P.taker,mmr:P.mmr,levCap:pp.levCap,autoN:pp.autoN,atr:atr14(past),levMode:pp.levMode,reg,regFilter:pp.regFilter,atrMul:pp.atrmul});
    if(rec.skip){
      $('projOut').innerHTML=`<div class="card"><h3>Proyección a ${pp.days} días — sin operación</h3><div class="small">Régimen de los 7 días previos: <b>sin tendencia clara</b> (t=${nf(reg.t,1)}). Con el filtro «alineado y no operar sin tendencia», no se abriría grid. Se muestra la proyección solo informativa.</div><canvas id="c_fan" style="height:300px"></canvas></div>`;
      drawFan($('c_fan'),proj,nowH,null,[],36e5);
      setStatus('✔ sin tendencia clara — no se abriría bot');
      return;
    }
    let rangeNow=null;
    { const lo=P.rmode==='pct'?P0*(1+P.loPct/100):P.lo, hi=P.rmode==='pct'?P0*(1+P.hiPct/100):P.hi;
      if(hi>lo) rangeNow={lo,hi,probs:proj.probRange(lo,hi)}; }
    $('projOut').innerHTML=`<div class="card"><h3>Proyección a ${pp.days} días — ${sym} desde ${nf(P0,2)} (${dmyHM(nowH)} UTC)</h3>${projCards(proj,rec,rangeNow,beta.beta,P)}<canvas id="c_fan" style="height:300px"></canvas></div>`;
    drawFan($('c_fan'),proj,nowH,null,[{y:rec.lo,color:'#f0a04b',dash:[6,4],label:'rango rec.'},{y:rec.hi,color:'#f0a04b',dash:[6,4]}]);
    setStatus('✔ proyección completada ('+proj.S+' rutas, beta '+nf(beta.beta,2)+')');
  }catch(e){ showError(e.message); }
});
$('btnProjDate').addEventListener('click', async ()=>{
  try{
    readBase();
    const P=readParams(); const sym=$('symbol').value.trim().toUpperCase();
    const rp=retroParams(); const itv=rp.itv, intMs=INT_MS[itv], cpd=CPD[itv];
    const v=$('r_date').value; if(!v) throw new Error('elige una fecha de inicio del grid');
    const t=Date.parse(v+'T00:00:00Z'); if(!t||t>=Date.now()) throw new Error('la fecha debe estar en el pasado');
    setStatus('Cargando velas '+itv+' de '+sym+' y BTC alrededor del '+v+'…');
    const needPast=Math.round(rp.look*24/rp.intH), needFwd=Math.round(rp.days*24/rp.intH);
    const past=await fetchRange(sym,itv,t-rp.look*DAY,t-1,needPast+5);
    const pastB=await fetchRange('BTCUSDT',itv,t-rp.look*DAY,t-1,needPast+5);
    const fwd=await fetchRange(sym,itv,t,t+rp.days*DAY,needFwd+5);
    let fund=null;
    if(!state.demo){ try{ fund=await fetchFunding(sym,t,t+rp.days*DAY); }catch(e){} }
    if(past.length<Math.min(100,needPast*0.8)||pastB.length<Math.min(100,needPast*0.8)) throw new Error('sin datos suficientes antes de esa fecha');
    const pairs=alignedRets(past,pastB);
    if(pairs.length<Math.min(60,needPast*0.5)) throw new Error('no se pudieron alinear '+sym+' y BTC en '+itv);
    const beta=estimateBeta(pairs);
    const P0=past[past.length-1].c;
    const reg=trendStat(past,7);
    const proj=project(P0,pairs,{beta:beta.beta,days:rp.days,intH:rp.intH,paths:rp.paths,seed:rp.seed,volDays:rp.volDays,volScale:rp.volScale});
    const P2=Object.assign({},P,{margin:rp.margin,N:rp.Nfix,sizing:rp.sizing,maker:rp.maker,taker:rp.taker,mmr:rp.mmr,closeOnExit:rp.close,sl:rp.sl,tp:rp.tp});
    const rec=recommend(proj,{N:P2.N,margin:P2.margin,sizing:P2.sizing,maker:P2.maker,taker:P2.taker,mmr:P2.mmr,levCap:rp.levCap,autoN:rp.autoN,atr:atr14(past),levMode:rp.levMode,reg,regFilter:rp.regFilter,atrMul:rp.atrmul});
    if(rec.skip){
      $('retroDateOut').innerHTML=`<div class="card"><h3>Grid iniciado el ${dmy(t)} — sin operación</h3><div class="small">Régimen de los 7 días previos: <b>sin tendencia clara</b> (t=${nf(reg.t,1)}). Con el filtro «alineado y no operar sin tendencia», no se abriría grid.</div></div>`;
      setStatus('✔ sin tendencia clara el '+dmy(t)+' — no se operaría');
      return;
    }
    const sim=fwd.length>=Math.round(needFwd*0.8)?simulate(fwd,{lo:rec.lo,hi:rec.hi,N:rec.N,mode:rec.mode,leverage:rec.leverage,margin:P2.margin,sizing:P2.sizing,closeOnExit:P2.closeOnExit,maker:P2.maker,taker:P2.taker,mmr:P2.mmr,sl:P2.sl,tp:P2.tp,itv,snapDays:[rp.days],keepDetail:false,audit:false,fund}):null;
    const aEnd=fwd.length?fwd[fwd.length-1].c:null;
    const in90=aEnd!==null&&aEnd>=proj.end.p5&&aEnd<=proj.end.p95;
    const in50=aEnd!==null&&aEnd>=proj.end.p25&&aEnd<=proj.end.p75;
    const kpi=(l,v2)=>`<div class="kpi"><span>${l}</span><b>${v2}</b></div>`;
    let html=`<div class="card"><h3>Grid iniciado el ${dmy(t)} — proyección vs. realidad</h3>`;
    html+=`<div class="small">El script usó ${rp.look} días anteriores en velas de ${itv} (beta BNB/BTC ${nf(beta.beta,2)}; régimen 7d: <b>${reg.dir==='up'?'alcista':reg.dir==='down'?'bajista':'sin tendencia'}</b>, t=${nf(reg.t,1)}) y recomendó: <b>${rec.mode==='long'?'largo':rec.mode==='short'?'corto':'neutro'} ${rec.leverage}x</b>, rango ${nf(rec.lo,1)}–${nf(rec.hi,1)}, ${rec.N} grids, margen ${nf(P2.margin,0)} USDT.</div>`;
    html+=projCards(proj,rec,null,beta.beta,P2);
    html+=`<canvas id="c_fand" style="height:300px"></canvas>`;
    if(sim){
      html+=`<div class="kpis" style="margin-top:10px">`;
      html+=kpi('P&L del bot recomendado', `<span class="${pctCls(sim.pnlEnd)}">${(sim.pnlEnd>0?'+':'')+nf(sim.pnlEnd,1)}</span> <span class="small">${(sim.pnlEnd>0?'+':'')+nf(sim.pnlEnd/P.margin*100,1)}% del margen</span>`);
      html+=kpi('Movimiento real del precio', `<span class="${pctCls((aEnd/P0-1)*100)}">${((aEnd/P0-1)*100>0?'+':'')+nf((aEnd/P0-1)*100,1)}%</span>`);
      html+=kpi('Peor patrimonio del bot', nf(sim.minEq,1)+'%');
      const finS = sim.endReason==='liq'?'<span class="neg">liquidación d'+nf(sim.liqDay,1)+'</span>' : sim.endReason==='sl'?'<span class="neg">SL d'+nf(sim.slDay,1)+'</span>' : sim.endReason==='tp'?'<span class="pos">TP d'+nf(sim.tpDay,1)+'</span>' : sim.endReason==='salida'?'salida d'+nf(sim.exDay,1)+(sim.exUp?'↑':'↓') : 'horizonte '+rp.days+'d';
      html+=kpi('Fin del bot', finS);
      html+=kpi('Liquidación', sim.liqDay!==null?`<span class="neg">día ${nf(sim.liqDay,1)}</span>`:'no');
      html+=kpi('Cierre real vs proyección', (in90?'dentro de P5–P95':(in50?'dentro de P25–P75':'<span class="neg">fuera de bandas</span>'))+` <span class="small">real ${nf(aEnd,1)} · P50 ${nf(proj.end.p50,1)}</span>`);
      html+=`</div>`;
    } else html+=`<div class="small" style="margin-top:8px">Sin datos posteriores suficientes a esa fecha para comparar el resultado.</div>`;
    html+='</div>';
    $('retroDateOut').innerHTML=html;
    const ctxN=Math.round(48/rp.intH);
    drawFan($('c_fand'),proj,t,fwd.length?fwd:null,[{y:rec.lo,color:'#f0a04b',dash:[6,4],label:'rango rec.'},{y:rec.hi,color:'#f0a04b',dash:[6,4]}],intMs,past.slice(-ctxN));
    setStatus('✔ retro-prueba del '+dmy(t)+' completada');
  }catch(e){ showError(e.message); }
});
$('projDailyBtn').addEventListener('click', async ()=>{
  try{
    readBase();
    const P=readParams(); const sym=$('symbol').value.trim().toUpperCase();
    const pp=projParams();
    const K=Math.max(5,Math.min(200,Math.round(+$('proj_k').value||30)));
    const hor=pp.days, cpd=Math.round(24/pp.intH);
    let nowH=Date.now(); nowH-=nowH%INT_MS[pp.itv];
    const from=nowH-K*DAY-pp.look*DAY;
    setStatus('Retro-proyección diaria: descargando velas de '+sym+' y BTC…');
    setStatus('Cargando velas de '+sym+' y BTC…');
    const d=await labAssetData(sym, from, nowH);
    if(d.H.length<Math.round(pp.look*cpd*0.8)) throw new Error('sin datos suficientes para el lookback');
    const pre=labPre(d.H,d.B,d.F);
    setStatus('Precomputando…');
    const bnbT=pre.bnbT;
    const H=d.H;
    const rows=[];
    for(let j=K;j>=1;j--){
      const t=nowH-j*DAY;
      const i0=lbIdx(bnbT,t);
      if(i0<180) continue;
      const C=H.slice(i0, Math.min(i0+hor*cpd, H.length));
      if(C.length<Math.round(hor*cpd*0.8)) continue;
      const past=H.slice(Math.max(0,i0-pp.look*cpd), i0);
      const p0=lbIdx(pre.pairT,t-pp.look*DAY), p1=lbIdx(pre.pairT,t);
      const pw=pre.pairs.slice(p0,p1);
      if(pw.length<200) continue;
      const beta=estimateBeta(pw);
      const P0=past[past.length-1].c;
      const proj=project(P0,pw,{beta:beta.beta,days:hor,intH:pp.intH,paths:pp.paths,seed:pp.seed,volDays:pp.volDays,volScale:pp.volScale});
      const rec=recommend(proj,{N:P.N,margin:P.margin,sizing:P.sizing,maker:P.maker,taker:P.taker,mmr:P.mmr,levCap:+$('r_levcap').value||2,autoN:pp.autoN,atr:atr14(past),levMode:pp.levMode,regFilter:pp.regFilter,atrMul:pp.atrmul});
      if(rec.skip) continue;
      const f0=lbIdx(pre.fundT,t), f1=lbIdx(pre.fundT,t+hor*DAY);
      const fW=pre.fund.slice(f0,f1);
      let sim;
      try{ sim=simulate(C,{lo:rec.lo,hi:rec.hi,N:rec.N,mode:rec.mode,leverage:rec.leverage,margin:P.margin,sizing:P.sizing,closeOnExit:P.closeOnExit,maker:P.maker,taker:P.taker,mmr:P.mmr,itv:P.itv,snapDays:[hor],keepDetail:false,audit:false,fund:fW,sl:P.sl,tp:P.tp}); }
      catch(e){ console.error('DAILY-SKIP t='+t+' i0='+i0+' Hlen='+H.length+' Clen='+C.length+' | '+(e.stack||e.message||e).split('\n')[1]); continue; }
      const aEnd=C[C.length-1].c;
      const in90=aEnd>=proj.end.p5&&aEnd<=proj.end.p95, in50=aEnd>=proj.end.p25&&aEnd<=proj.end.p75;
      const dirHit=Math.sign(proj.end.p50-P0)===Math.sign(aEnd-P0);
      const held=C.every(c=>c.c>=rec.lo&&c.c<=rec.hi);
      rows.push({t,P0,aEnd,lo:rec.lo,hi:rec.hi,mode:rec.mode,lev:rec.leverage,in90,in50,dirHit,held,
        dev:+((aEnd/proj.end.p50-1)*100).toFixed(1),pnl:sim.pnlEnd,fin:sim.endReason,slF:sim.slDay!==null,exF:sim.exIdx>=0&&P.closeOnExit});
    }
    if(!rows.length) throw new Error('sin ventanas válidas');
    const n=rows.length;
    const pr=v=>nf(v*100,0)+'%';
    const kpi=(l,v)=>`<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
    const in90n=rows.filter(r=>r.in90).length, in50n=rows.filter(r=>r.in50).length, heldn=rows.filter(r=>r.held).length, dirn=rows.filter(r=>r.dirHit).length;
    const medDev=med(rows.map(r=>r.dev)), pnl=rows.map(r=>r.pnl), sum=pnl.reduce((s,v)=>s+v,0), mean=sum/n;
    const fSl=rows.filter(r=>r.fin==='sl').length, fLiq=rows.filter(r=>r.fin==='liq').length, fEx=rows.filter(r=>r.fin==='salida').length, fH=n-fSl-fEx-fLiq;
    let html=`<div class="card"><h3>Retro-proyección diaria — ${n} días de ${hor} (${sym}, velas ${P.itv}, margen ${nf(P.margin,0)} USDT, config. de arriba)</h3>`;
    html+=`<div class="${pctCls(mean)}" style="font-size:14px;margin-bottom:10px"><b>Veredicto:</b> cierres reales dentro de P5–P95 en el ${pr(in90n/n)} (ideal ≈90%) · dentro de P25–P75 en el ${pr(in50n/n)} (ideal ≈50%) · el precio aguantó el rango recomendado en el ${pr(heldn/n)} · la dirección de la mediana acertó en el ${pr(dirn/n)} · el bot acumuló <b>${(sum>0?'+':'')+nf(sum,1)} USDT</b> (media ${(mean>0?'+':'')+nf(mean,2)} por semana).</div>`;
    html+=`<div class="kpis">`;
    html+=kpi('Cierres en P5–P95', `${pr(in90n/n)} <span class="small">(ideal ≈90%)</span>`);
    html+=kpi('Cierres en P25–P75', `${pr(in50n/n)} <span class="small">(ideal ≈50%)</span>`);
    html+=kpi('Rango aguantó', pr(heldn/n));
    html+=kpi('Dirección acertada', pr(dirn/n));
    html+=kpi('Desviación mediana (real vs P50)', nf(medDev,1)+'%');
    html+=kpi('P&L del bot', `${(sum>0?'+':'')+nf(sum,1)} USDT <span class="small">(media ${(mean>0?'+':'')+nf(mean,2)})</span>`);
    html+=kpi('Fines', `SL ${pr(fSl/n)} · salida ${pr(fEx/n)} · horizonte ${pr(fH/n)} · liq ${pr(fLiq/n)}`);
    html+=`</div><div class="scroll"><table><thead><tr><th>Proyección hecha el</th><th>Precio</th><th>Modo</th><th>Lev</th><th>P50 a ${hor}d</th><th>Real a ${hor}d</th><th>Desv.</th><th>Bandas</th><th>Rango aguantó</th><th>Dir.</th><th>P&L bot</th><th>Fin</th></tr></thead><tbody>`;
    rows.forEach(r=>{
      html+=`<tr><td>${dmy(r.t)}</td><td>${nf(r.P0,0)}</td><td>${r.mode==='long'?'largo':(r.mode==='short'?'corto':'neutro')}</td><td>${r.lev}x</td><td>—</td><td>${nf(r.aEnd,0)}</td><td>${(r.dev>0?'+':'')+nf(r.dev,1)}%</td><td>${r.in90?'P90':(r.in50?'P50':'fuera')}</td><td>${r.held?'sí':'no'}</td><td>${r.dirHit?'✔':'✘'}</td><td class="${pctCls(r.pnl)}">${(r.pnl>0?'+':'')+nf(r.pnl,1)}</td><td>${r.fin}</td></tr>`;
    });
    html+='</tbody></table></div></div>';
    setStatus('Renderizando…');
    $('projDailyOut').innerHTML=html;
    setStatus('✔ retro-proyección diaria: '+n+' días');  }catch(e){ showError(e.message+(e.stack?' | '+(e.stack.split('\n')[1]||'').trim().slice(0,150):'')); }
});
$('btnRetro').addEventListener('click', async ()=>{
  try{
    readBase();
    const P=readParams(); const sym=$('symbol').value.trim().toUpperCase();
    const rp=retroParams(); const itv=rp.itv, intMs=INT_MS[itv], cpd=CPD[itv];
    const stepD=Math.max(1,Math.round(+$('r_step').value||7));
    const W=Math.max(5,Math.min(120,Math.round(+$('r_win').value||52)));
    setStatus('Descargando velas '+itv+' de '+sym+' y BTC (~'+Math.round(rp.look+rp.days+(W-1)*stepD)+' días)…');
    const spanStart=Date.now()-(rp.look+rp.days+(W-1)*stepD)*DAY;
    const bnb=await ensureBig(sym,itv,spanStart), btc=await ensureBig('BTCUSDT',itv,spanStart);
    if(bnb.length<100||btc.length<100) throw new Error('datos insuficientes en '+itv);
    const fundAll = state.demo ? [] : await fetchFunding(sym,spanStart,Date.now()).catch(()=>[]);
    const P2=Object.assign({},P,{margin:rp.margin,N:rp.Nfix,sizing:rp.sizing,maker:rp.maker,taker:rp.taker,mmr:rp.mmr,closeOnExit:rp.close,sl:rp.sl,tp:rp.tp});
    const rows=[];
    let times=[];
    if($('r_rand').checked){
      const rndR=mulberry32(rp.seed>>>0);
      const span=Math.max(DAY,Date.now()-(rp.look+rp.days)*DAY-spanStart);
      for(let j=0;j<W;j++) times.push(spanStart+rp.look*DAY+rndR()*span);
      times.sort((a,b)=>a-b);
    } else { for(let j=0;j<W;j++) times.push(spanStart+rp.look*DAY+j*stepD*DAY); }
    for(const t0r of times){
      const t=t0r;
      if(t+rp.days*DAY>Date.now()) break;
      const past=sliceByTime(bnb,t-rp.look*DAY,t-1), pastB=sliceByTime(btc,t-rp.look*DAY,t-1);
      const fwd=sliceByTime(bnb,t,t+rp.days*DAY);
      if(past.length<Math.round(rp.look*cpd*0.8)||fwd.length<Math.round(rp.days*cpd*0.8)) continue;
      const pairs=alignedRets(past,pastB);
      if(pairs.length<50) continue;
      const beta=estimateBeta(pairs);
      const P0=past[past.length-1].c;
      const reg=trendStat(past,7);
      const proj=project(P0,pairs,{beta:beta.beta,days:rp.days,intH:rp.intH,paths:rp.paths,seed:rp.seed,volDays:rp.volDays,volScale:rp.volScale});
      const rec=recommend(proj,{N:P2.N,margin:P2.margin,sizing:P2.sizing,maker:P2.maker,taker:P2.taker,mmr:P2.mmr,levCap:rp.levCap,autoN:rp.autoN,atr:atr14(past),levMode:rp.levMode,reg,regFilter:rp.regFilter,atrMul:rp.atrmul});
      if(rec.skip){ rows.push({t,skipped:true,reg,close:P2.close}); setStatus('Retro-prueba… '+rows.length+' ventanas'); continue; }
      const fW=fundAll.filter(f=>f.t>=t&&f.t<t+rp.days*DAY);
      const sim=simulate(fwd,{lo:rec.lo,hi:rec.hi,N:rec.N,mode:rec.mode,leverage:rec.leverage,margin:P2.margin,sizing:P2.sizing,closeOnExit:P2.closeOnExit,maker:P2.maker,taker:P2.taker,mmr:P2.mmr,sl:P2.sl,tp:P2.tp,itv,snapDays:[rp.days],keepDetail:false,audit:false,fund:fW});
      const aEnd=fwd[fwd.length-1].c;
      const in90=aEnd>=proj.end.p5&&aEnd<=proj.end.p95, in50=aEnd>=proj.end.p25&&aEnd<=proj.end.p75;
      let cross=null; for(let k=0;k<Math.min(fwd.length,proj.steps);k++){ const c=fwd[k].c; if(c<proj.bands[k].p5||c>proj.bands[k].p95){ cross=k; break; } }
      rows.push({t,rec,proj,sim,fwd,P0,aEnd,ret4:(aEnd/P0-1)*100,in90,in50,cross,close:P2.close});
      setStatus('Retro-prueba… '+rows.length+' ventanas');
    }
    renderRetro(rows,P2,rp.days,itv);
    setStatus('✔ retro-prueba: '+rows.length+' ventanas');
  }catch(e){ showError(e.message); }
});
function renderRetro(rows,P,horD,itv){
  const out=$('retroOut');
  if(!rows.length){ out.innerHTML='<div class="small">Sin ventanas con datos suficientes.</div>'; return; }
  const pr=v=>nf(v*100,0)+'%';
  const kpi=(l,v)=>`<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
  const n=rows.length;
  const T=rows.filter(r=>!r.skipped);
  const nSk=n-T.length;
  const in90=T.filter(r=>r.in90).length, in50=T.filter(r=>r.in50).length;
  const held=T.filter(r=>r.sim.exDay===null).length;
  const prof=T.filter(r=>r.sim.pnlEnd>0).length;
  const liqs=T.filter(r=>r.sim.liqDay!==null).length;
  const medPnl=med(T.map(r=>r.sim.pnlEnd)), medRet=med(T.map(r=>r.ret4));
  const modes={}; T.forEach(r=>{ modes[r.rec.mode]=(modes[r.rec.mode]||0)+1; });
  let html=`<div class="card"><h3>Retro-prueba: ${n} ventanas de ${horD} días (velas ${itv}, margen ${nf(P.margin,0)} USDT${nSk?`, ${nSk} sin operación`:''})</h3><div class="kpis">`;
  html+=kpi('Cierre real en P5–P95', `${pr(in90/n)} <span class="small">(ideal ≈90%)</span>`);
  html+=kpi('Cierre real en P25–P75', `${pr(in50/n)} <span class="small">(ideal ≈50%)</span>`);
  html+=kpi('Rangos que aguantaron', pr(held/n));
  html+=kpi('Bots con ganancia', pr(prof/n));
  html+=kpi('Liquidaciones', pr(liqs/n));
  html+=kpi('Mediana por ventana', `${(medPnl>0?'+':'')+nf(medPnl,1)} USDT <span class="small">(${(medPnl>0?'+':'')+nf(medPnl/P.margin*100,1)}%)</span>`);
  html+=kpi('Modos recomendados', Object.keys(modes).map(m=>(m==='long'?'largo':m==='short'?'corto':'neutro')+'×'+modes[m]).join(' · ')||'—');
  html+=kpi('Movimiento real mediano', `${(medRet>0?'+':'')+nf(medRet,1)}%`);
  html+=kpi('N recomendado (mediana)', med(T.map(r=>r.rec.N)));
  html+='</div>';
  html+=`<div class="scroll"><table><thead><tr><th>Proyección hecha el</th><th>Precio</th><th>Modo</th><th>Lev</th><th>Grids</th><th>Rango rec.</th><th>P(alza)</th><th>P&L bot</th><th>Fin</th><th>Calib.</th></tr></thead><tbody>`;
  rows.forEach((r,i)=>{
    if(r.skipped){ html+=`<tr class="muted"><td>${dmy(r.t)}</td><td>${nf(r.P0,0)}</td><td colspan="8" style="text-align:left">sin tendencia clara (t=${nf((r.reg||{}).t,1)}) — no operó</td></tr>`; return; }
    const s=r.sim;
    const fin = s.liqDay!==null ? `<span class="neg">liq d${nf(s.liqDay,1)}</span>` : s.slDay!==null ? `<span class="neg">SL d${nf(s.slDay,1)}</span>` : s.tpDay!==null ? `<span class="pos">TP d${nf(s.tpDay,1)}</span>` : (r.close && s.exDay!==null ? `salida d${nf(s.exDay,1)}${s.exUp?'↑':'↓'}` : (s.exDay!==null? `${horD}d (salió d${nf(s.exDay,1)})` : `${horD}d`));
    html+=`<tr class="click" data-r="${i}"><td>${dmy(r.t)}</td><td>${nf(r.P0,0)}</td><td>${r.rec.mode==='long'?'largo':r.rec.mode==='short'?'corto':'neutro'}</td><td>${r.rec.leverage}x</td><td>${r.rec.N}</td><td>${nf(r.rec.lo,0)}–${nf(r.rec.hi,0)}</td><td>${nf(r.rec.probUp*100,0)}%</td>
      <td class="${pctCls(r.sim.pnlEnd)}">${(r.sim.pnlEnd>0?'+':'')+nf(r.sim.pnlEnd,1)}</td>
      <td>${fin}</td>
      <td>${r.in90?'P90':(r.in50?'P50':'fuera')}</td></tr>`;
  });
  html+='</tbody></table></div><div class="small">Calib.: dónde cayó el cierre real respecto a las bandas proyectadas (P90 = dentro de P5–P95, P50 = dentro de P25–P75). Toca una fila para ver la proyección contra lo que realmente pasó.</div></div>';
  // consolidado
  const cum=[0], bh=[0], cal=[];
  let c90=0, peak=0, dd=0;
  T.forEach((r,i)=>{ cum.push(cum[i]+r.sim.pnlEnd); bh.push(bh[i]+P.margin*r.ret4/100);
    if(r.in90) c90++; cal.push(c90/(i+1)*100);
    peak=Math.max(peak,cum[i+1]); dd=Math.min(dd,cum[i+1]-peak); });
  const pl=T.map(r=>r.sim.pnlEnd);
  const cumEnd=cum[cum.length-1], meanWin=cumEnd/n;
  const worst5=[...pl].sort((a,b)=>a-b).slice(0,5).reduce((s,v)=>s+v,0);
  const winners=T.filter(r=>r.sim.pnlEnd>0).length;
  let htmlC=`<div class="card"><h3>Consolidado</h3>`;
  htmlC+=`<div class="${pctCls(meanWin)}" style="font-size:14px;margin-bottom:10px"><b>Veredicto:</b> en ${n} ventanas operadas de ${horD} días${nSk?` (${nSk} sin tendencia → no operadas)`:''}, el bot recomendado acumuló <b>${(cumEnd>0?'+':'')+nf(cumEnd,1)} USDT</b> (media ${(meanWin>0?'+':'')+nf(meanWin,1)} por ventana) · ganador en ${winners} de ${n} · bandas fiables en el ${nf(cal[cal.length-1],0)}% de los cierres (ideal ≈90%) · las 5 peores ventanas suman ${nf(worst5,1)} USDT.</div>`;
  htmlC+=`<div class="kpis">`;
  htmlC+=kpi('Media por ventana', `<span class="${pctCls(meanWin)}">${(meanWin>0?'+':'')+nf(meanWin,1)} USDT</span> <span class="small">lo que de verdad se acumula</span>`);
  htmlC+=kpi('P&L acumulado', `<span class="${pctCls(cumEnd)}">${(cumEnd>0?'+':'')+nf(cumEnd,1)} USDT</span> <span class="small">${nf(cumEnd/P.margin*100,1)}% del margen</span>`);
  htmlC+=kpi('Las 5 peores ventanas', `${nf(worst5,1)} USDT <span class="small">${cumEnd!==0?nf(worst5/Math.abs(cumEnd)*100,0):'—'}% del acumulado</span>`);
  const fSl=T.filter(r=>r.sim.slDay!==null).length, fTp=T.filter(r=>r.sim.tpDay!==null).length, fLiq=T.filter(r=>r.sim.liqDay!==null).length;
  const fEx=T.filter(r=>r.sim.liqDay===null&&r.sim.slDay===null&&r.sim.tpDay===null&&r.sim.exIdx>=0).length;
  const fH=n-fSl-fTp-fLiq-fEx;
  htmlC+=kpi('Fin de los bots', `SL ${pr(fSl/n)} · salida ${pr(fEx/n)} · horizonte ${pr(fH/n)} · liq ${pr(fLiq/n)}`);
  htmlC+=kpi('Pérdida máxima observada', `<span class="neg">${nf(Math.min(...pl),1)} USDT</span>${P.sl>0?` <span class="small">(SL −${nf(P.sl*100,0)}%)</span>`:''}`);
  htmlC+=kpi('Peor retroceso de la curva', `<span class="neg">${nf(dd,1)} USDT</span>`);
  htmlC+=kpi('P&L por ventana (P10–P90)', `${nf(pctile(pl,.1),1)} … ${(pctile(pl,.9)>0?'+':'')+nf(pctile(pl,.9),1)} USDT`);
  htmlC+=kpi('Referencia: comprar y mantener 1x', `${(bh[bh.length-1]>0?'+':'')+nf(bh[bh.length-1],1)} USDT`);
  htmlC+='</div>';
  const byMode={};
  T.forEach(r=>{ (byMode[r.rec.mode]=byMode[r.rec.mode]||[]).push(r); });
  htmlC+=`<table><thead><tr><th>Modo recomendado</th><th>Casos</th><th>Rango aguantó</th><th>Ganadores</th><th>Media</th><th>Mediana</th><th>Liquidaciones</th><th>Mov. real mediano</th></tr></thead><tbody>`;
  Object.keys(byMode).forEach(m=>{ const g=byMode[m];
    const held=g.filter(r=>r.sim.exDay===null).length, prof=g.filter(r=>r.sim.pnlEnd>0).length, liq=g.filter(r=>r.sim.liqDay!==null).length;
    const mp2=med(g.map(r=>r.sim.pnlEnd)), mr=med(g.map(r=>r.ret4));
    const mean=g.reduce((s,r)=>s+r.sim.pnlEnd,0)/g.length;
    const skew = mp2>0 && mean<0;
    htmlC+=`<tr><td>${m==='long'?'largo':m==='short'?'corto':'neutro'}</td><td>${g.length}</td><td>${pr(held/g.length)}</td><td class="${prof>g.length/2?'pos':''}">${pr(prof/g.length)}</td><td class="${mean<0?'neg':'pos'}">${(mean>0?'+':'')+nf(mean,1)}${skew?' <span class="neg" title="Más de la mitad de las ventanas ganan, pero las pérdidas grandes pesan más: lo que se acumula es la media">⚠</span>':''}</td><td>${(mp2>0?'+':'')+nf(mp2,1)} <span class="small">(${(mp2>0?'+':'')+nf(mp2/P.margin*100,1)}%)</span></td><td class="${liq?'neg':''}">${pr(liq/g.length)}</td><td>${(mr>0?'+':'')+nf(mr,1)}%</td></tr>`;
  });
  htmlC+='</tbody></table>';
  htmlC+=`<canvas id="c_cum" style="height:260px;margin-top:10px"></canvas>`;
  htmlC+=`<canvas id="c_cal" style="height:220px;margin-top:6px"></canvas>`;
  htmlC+=`<div class="small">Azul: suma del P&L del bot recomendado ventana a ventana (margen fijo, sin reinvertir). Gris: referencia de comprar y mantener 1x. Verde: fiabilidad acumulada de las bandas (% de cierres reales dentro de P5–P95; estable cerca de 90% = calibración sana).</div>`;
  htmlC+=`<div class="small neg" style="margin-top:4px">Ojo: la mediana puede ser positiva con mayoría de ganadores y aun así el acumulado negativo — unas pocas pérdidas grandes (liquidación, salida en tendencia) pesan más que muchas ganancias pequeñas. Lo que de verdad se acumula es la <b>media</b> y la <b>curva acumulada</b>, no la mediana.</div></div>`;
  html+=htmlC;
  html+=`<div class="card"><h3 id="rtTitle">Proyección vs. realidad</h3><canvas id="c_rf" style="height:300px"></canvas></div>`;
  out.innerHTML=html;
  Chart($('c_cum')).draw({
    series:[
      {label:'P&L acumulado del bot recomendado',color:'#4f8cff',data:rows.map((r,i)=>({x:r.t,y:cum[i+1]}))},
      {label:'comprar y mantener 1x',color:'#7d8797',data:rows.map((r,i)=>({x:r.t,y:bh[i+1]}))}
    ],
    hLines:[{y:0,color:THEME.hline,dash:[2,4]}],
    tipFn:i=>[dmy(rows[i].t),'bot acumulado: '+nf(cum[i+1],1)+' USDT','mantener 1x: '+nf(bh[i+1],1)+' USDT'],
    fmtY:v=>nf(v,0)
  });
  Chart($('c_cal')).draw({
    series:[{label:'fiabilidad de bandas (acumulada)',color:'#2fbf8f',data:rows.map((r,i)=>({x:r.t,y:cal[i]}))}],
    hLines:[{y:90,color:'#f0a04b',dash:[6,4],label:'ideal ≈90%'}],
    tipFn:i=>[dmy(rows[i].t),'cierres reales en P5–P95 hasta aquí: '+nf(cal[i],1)+'%'],
    fmtY:v=>nf(v,0)
  });
  const sel=i=>{ const r=rows[i]; if(!r||r.skipped) return;
    document.querySelectorAll('#retroOut tr.click').forEach(x=>x.classList.toggle('sel',+x.dataset.r===i));
    $('rtTitle').textContent='Proyección del '+dmy(r.t)+' vs. realidad';
    drawFan($('c_rf'),r.proj,r.t,r.fwd,[{y:r.rec.lo,color:'#f0a04b',dash:[6,4],label:'rango rec.'},{y:r.rec.hi,color:'#f0a04b',dash:[6,4]}],INT_MS[itv]);
  };
  document.querySelectorAll('#retroOut tr.click').forEach(x=>x.addEventListener('click',()=>sel(+x.dataset.r)));
  sel(0);
}
