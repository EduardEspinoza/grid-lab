'use strict';
/* Gráficos canvas (Chart, Bars), tooltip y ticks.
   Extraído verbatim del index.html original (v13). Comparte scope global con el resto de módulos. */

/* ================= gráficos ================= */
const tipEl = $('tooltip');
function showTip(x,y,lines){ tipEl.textContent=lines.join('\n'); tipEl.style.display='block';
  const w=tipEl.offsetWidth,hh=tipEl.offsetHeight;
  tipEl.style.left=Math.min(x+14, innerWidth-w-8)+'px';
  tipEl.style.top=Math.max(8, y-hh-10)+'px'; }
function hideTip(){ tipEl.style.display='none'; }

function niceTicks(a,b,n=5){
  const span=(b-a)||1, raw=span/n, mag=Math.pow(10,Math.floor(Math.log10(raw))), norm=raw/mag;
  const step=(norm<1.5?1:norm<3?2:norm<7?5:10)*mag;
  const t0=Math.ceil(a/step)*step, ts=[];
  for(let t=t0;t<=b+step*1e-6;t+=step) ts.push(t);
  if(!ts.length) ts.push(a,(a+b)/2,b);
  return ts;
}
function niceTimeStep(span){
  const c=[6*36e5, DAY, 2*DAY, 7*DAY, 14*DAY, 30*DAY, 90*DAY, 180*DAY, 365*DAY];
  for(const s of c) if(span/s<=7) return s;
  return 365*DAY;
}
const dfmt1 = new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'});
const dfmt2 = new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
function Chart(cv){
  const ctx=cv.getContext('2d');
  let o=null;
  function render(){
    const rect=cv.getBoundingClientRect();
    if(rect.width<10) return;
    const dpr=window.devicePixelRatio||1;
    if(cv.width!==Math.round(rect.width*dpr)||cv.height!==Math.round(rect.height*dpr)){ cv.width=Math.round(rect.width*dpr); cv.height=Math.round(rect.height*dpr); }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const W=rect.width,H=rect.height;
    ctx.clearRect(0,0,W,H);
    if(!o){ ctx.fillStyle=THEME.mut; ctx.font='12px system-ui'; ctx.fillText('Sin datos',12,22); return; }
    const pad={l:58,r:12,t:20,b:22};
    let y0=Infinity,y1=-Infinity,x0=Infinity,x1=-Infinity;
    for(const s of o.series) for(const pt of s.data){ if(pt.y<y0)y0=pt.y; if(pt.y>y1)y1=pt.y; if(pt.x<x0)x0=pt.x; if(pt.x>x1)x1=pt.x; }
    for(const h of (o.hLines||[])){ if(h.y<y0)y0=h.y; if(h.y>y1)y1=h.y; }
    for(const b of (o.bands||[])){ if(b.lo<y0)y0=b.lo; if(b.hi>y1)y1=b.hi; }
    if(!isFinite(y0)){ ctx.fillStyle=THEME.mut; ctx.fillText('Sin datos',12,22); return; }
    if(y0===y1){y0-=1;y1+=1;}
    const ticks=niceTicks(y0,y1,5);
    const spanX=(x1-x0)||1;
    const X=x=>pad.l+(x-x0)/spanX*(W-pad.l-pad.r);
    const Y=y=>H-pad.b-(y-ticks[0])/(ticks[ticks.length-1]-ticks[0])*(H-pad.t-pad.b);
    const Y0=ticks[0],Y1=ticks[ticks.length-1];
    for(const b of (o.bands||[])){ ctx.fillStyle=b.color||'rgba(79,140,255,.07)'; ctx.fillRect(X(x0),Y(b.hi),W-pad.l-pad.r,Math.max(1,Y(b.lo)-Y(b.hi))); }
    // fills de bandas entre series (proyecciones)
    for(const f of (o.fills||[])){ if(!f.upper||!f.lower||!f.upper.length) continue;
      ctx.fillStyle=f.color||'rgba(79,140,255,.10)'; ctx.beginPath();
      f.upper.forEach((pt,i)=>{ const x=X(pt.x),y=Y(pt.y); i?ctx.lineTo(x,y):ctx.moveTo(x,y); });
      for(let i=f.lower.length-1;i>=0;i--) ctx.lineTo(X(f.lower[i].x),Y(f.lower[i].y));
      ctx.closePath(); ctx.fill(); }
    ctx.font='10.5px system-ui'; ctx.textAlign='right';
    for(const t of ticks){ ctx.strokeStyle=THEME.grid; ctx.beginPath(); ctx.moveTo(pad.l,Y(t)); ctx.lineTo(W-pad.r,Y(t)); ctx.stroke(); ctx.fillStyle=THEME.mut; ctx.fillText(o.fmtY?o.fmtY(t):nf(t,0), pad.l-5, Y(t)+3.5); }
    const ts=niceTimeStep(spanX); ctx.textAlign='center';
    for(let t=Math.ceil(x0/ts)*ts;t<=x1;t+=ts){ ctx.strokeStyle=THEME.grid2; ctx.beginPath(); ctx.moveTo(X(t),pad.t); ctx.lineTo(X(t),H-pad.b); ctx.stroke(); ctx.fillStyle=THEME.mut; ctx.fillText(tspep(t,ts), X(t), H-7); }
    for(const h of (o.hLines||[])){ ctx.strokeStyle=h.color; ctx.setLineDash(h.dash||[5,4]); ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(pad.l,Y(h.y)); ctx.lineTo(W-pad.r,Y(h.y)); ctx.stroke(); ctx.setLineDash([]);
      if(h.label){ ctx.fillStyle=h.color; ctx.textAlign='right'; ctx.fillText(h.label, W-pad.r-3, Y(h.y)-3); } }
    for(const b of (o.bands||[])){} // dibujado arriba
    for(const v of (o.vLines||[])){ ctx.strokeStyle=v.color; ctx.setLineDash(v.dash||[3,3]); ctx.beginPath(); ctx.moveTo(X(v.x),pad.t); ctx.lineTo(X(v.x),H-pad.b); ctx.stroke(); ctx.setLineDash([]); }
    for(const s of o.series){ ctx.strokeStyle=s.color; ctx.lineWidth=s.width||1.4; if(s.dash)ctx.setLineDash(s.dash);
      ctx.beginPath(); let started=false;
      for(const pt of s.data){ const x=X(pt.x),y=Y(pt.y); if(!started){ctx.moveTo(x,y);started=true;} else ctx.lineTo(x,y); }
      ctx.stroke(); ctx.setLineDash([]); }
    for(const m of (o.markers||[])){ drawTri(X(m.x),Y(m.y),m.dir,m.color); }
    if(o.legend!==false){ let lx=pad.l; ctx.textAlign='left'; ctx.font='10.5px system-ui';
      for(const s of o.series){ if(!s.label) continue; ctx.fillStyle=s.color; ctx.fillRect(lx,4,9,9); ctx.fillStyle=THEME.legendTx; ctx.fillText(s.label,lx+13,12); lx+=13+ctx.measureText(s.label).width+16; } }
    cv._c={o,pad,x0,x1,X,Y,W,H};
  }
  function drawTri(x,y,dir,color){ ctx.fillStyle=color; ctx.beginPath();
    if(dir>0){ ctx.moveTo(x,y+7); ctx.lineTo(x-5,y-3); ctx.lineTo(x+5,y-3); } else { ctx.moveTo(x,y-7); ctx.lineTo(x-5,y+3); ctx.lineTo(x+5,y+3); }
    ctx.closePath(); ctx.fill(); }
  function tspep(t,step){ return step>=DAY? dmy(t) : dmyHM(t); }
  cv.addEventListener('mousemove',e=>{
    const c=cv._c; if(!c||!c.o.tipFn) { hideTip(); return; }
    const r=cv.getBoundingClientRect(); const mx=e.clientX-r.left;
    const s=c.o.series[0]; if(!s||!s.data.length){ hideTip(); return; }
    const xv=c.x0+(mx-c.pad.l)/(c.W-c.pad.l-c.pad.r)*(c.x1-c.x0);
    let lo=0,hi=s.data.length-1;
    if(xv<=s.data[0].x) lo=hi=0; else if(xv>=s.data[s.data.length-1].x) lo=hi=s.data.length-1;
    else { while(hi-lo>1){ const mid=(lo+hi)>>1; if(s.data[mid].x<xv) lo=mid; else hi=mid; }
      if(Math.abs(s.data[lo].x-xv)>Math.abs(s.data[hi].x-xv)) lo=hi; }
    showTip(e.clientX,e.clientY,c.o.tipFn(lo));
  });
  cv.addEventListener('mouseleave',hideTip);
  window.addEventListener('resize',()=>{ render(); });
  return {draw(o2){ o=o2; render(); }, render};
}

function Bars(cv, groups){
  const ctx=cv.getContext('2d');
  let o=null;
  function render(){
    const rect=cv.getBoundingClientRect(); if(rect.width<10) return;
    const dpr=window.devicePixelRatio||1;
    if(cv.width!==Math.round(rect.width*dpr)||cv.height!==Math.round(rect.height*dpr)){ cv.width=Math.round(rect.width*dpr); cv.height=Math.round(rect.height*dpr); }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const W=rect.width,H=rect.height; ctx.clearRect(0,0,W,H);
    if(!o||!o.groups.length) return;
    const pad={l:52,r:10,t:20,b:34};
    let mn=0,mx=0;
    for(const g of o.groups) for(const b of g.bars){ if(b.v<mn)mn=b.v; if(b.v>mx)mx=b.v; }
    if(mx===mn){mx+=1;mn-=1;}
    const ticks=niceTicks(Math.min(mn,0),Math.max(mx,0),5);
    const Y=v=>H-pad.b-(v-ticks[0])/(ticks[ticks.length-1]-ticks[0])*(H-pad.t-pad.b);
    ctx.font='10.5px system-ui'; ctx.textAlign='right';
    for(const t of ticks){ ctx.strokeStyle=THEME.grid; ctx.beginPath(); ctx.moveTo(pad.l,Y(t)); ctx.lineTo(W-pad.r,Y(t)); ctx.stroke(); ctx.fillStyle=THEME.mut; ctx.fillText(o.fmt?o.fmt(t):nf(t,0), pad.l-5, Y(t)+3.5); }
    const gw=(W-pad.l-pad.r)/o.groups.length, bw=Math.max(2,(gw*0.7)/Math.max(1,o.groups[0].bars.length));
    o.groups.forEach((g,gi)=>{
      const gx=pad.l+gi*gw+gw*0.15;
      g.bars.forEach((b,bi)=>{
        const x=gx+bi*bw;
        ctx.fillStyle=b.color;
        const y0=Y(0), y1=Y(b.v);
        ctx.fillRect(x, Math.min(y0,y1), bw-1, Math.max(1,Math.abs(y1-y0)));
      });
      ctx.fillStyle=THEME.mut; ctx.textAlign='center'; ctx.font='9.5px system-ui';
      ctx.fillText(g.label, pad.l+gi*gw+gw/2, H-10);
    });
    if(o.legend){ let lx=pad.l; ctx.textAlign='left'; ctx.font='10.5px system-ui';
      for(const s of o.legend){ ctx.fillStyle=s.color; ctx.fillRect(lx,4,9,9); ctx.fillStyle=THEME.legendTx; ctx.fillText(s,lx+13,12); lx+=13+ctx.measureText(s).width+16; } }
    cv._b=o;
  }
  cv.addEventListener('mousemove',e=>{
    const c=cv._b; if(!c) { hideTip(); return; }
    const r=cv.getBoundingClientRect(); const mx=e.clientX-r.left;
    const pad={l:52,r:10}, gw=(r.width-pad.l-pad.r)/c.groups.length;
    const gi=Math.floor((mx-pad.l)/gw);
    if(gi<0||gi>=c.groups.length){ hideTip(); return; }
    showTip(e.clientX,e.clientY, c.groups[gi].bars.map(b=>b.name+': '+nf(b.v,1)+(c.margin?' ('+nf(b.v/c.margin*100,1)+'% del margen)':'')));
  });
  cv.addEventListener('mouseleave',hideTip);
  window.addEventListener('resize',render);
  return {draw(o2){o=o2;render();}, render};
}
