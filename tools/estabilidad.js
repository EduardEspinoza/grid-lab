'use strict';
/* ¿cuánto estables son las puertas de entrada? Mide, por activo y a paso diario:
   cuántos días pasa cada puerta, cuántas veces cambia de estado y cuánto dura cada
   racha. Compara los umbrales actuales (1.00/0.55) con los propuestos (1.05/0.60). */
const path = require('path');
const { atr14, trendStat } = require('../analizar.js');
const DAY = 86400000;
const cfg = require('../config.json');

async function j(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function velas(sym, desde, hasta) {
  let out = [], cur = desde;
  while (cur <= hasta && out.length < 20000) {
    const a = await j(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1h&startTime=${cur}&limit=1500`);
    if (!Array.isArray(a) || !a.length) break;
    for (const k of a) { if (k[0] > hasta) { cur = hasta + 1; break; } out.push({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }); }
    if (a.length < 1500) break;
    cur = a[a.length - 1][0] + 3600000;
  }
  return out;
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };

function evaluaDia(pastH, dayMin, dayMax, i) {
  // i = índice horario (múltiplo de 24); pastH = velas hasta i
  const atrN = atr14(pastH);
  const trs = []; for (let k = 1; k < pastH.length; k++) { const tr = Math.max(pastH[k].h - pastH[k].l, Math.abs(pastH[k].h - pastH[k - 1].c), Math.abs(pastH[k].l - pastH[k - 1].c)); trs.push(tr); }
  const atrMedia = trs.slice(-720).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(720, trs.length));
  const atrRatio = atrN / Math.max(atrMedia, 1e-12);
  const reg = trendStat(pastH, 7);
  let trendDias = 0;
  for (let d = 1; d <= 30; d++) { const seg = pastH.slice(0, pastH.length - d * 24); if (seg.length < 24 * 7) break; if (reg.dir !== 'flat' && trendStat(seg, 7).dir === reg.dir) trendDias = d; else break; }
  const nDias = dayMin.length;
  const desde = Math.max(0, nDias - 173), hasta = nDias - 7; // trailing 180d con horizonte 7d
  const wMin = dayMin.slice(desde, hasta), wMax = dayMax.slice(desde, hasta);
  const loF = q(wMin, .10), hiF = q(wMax, .90);
  let stays = 0; for (let k = 0; k < wMin.length; k++) if (wMin[k] >= loF && wMax[k] <= hiF) stays++;
  const staysP = wMin.length ? stays / wMin.length : 0;
  return { atrRatio, staysP, trendDias, dirLate: Math.max((1 - P0d(pastH) / Math.max(...pastH.map(c => c.h))) * 100, (P0d(pastH) / Math.min(...pastH.map(c => c.l)) - 1) * 100) };
}
const P0d = pastH => pastH[pastH.length - 1].c;

(async () => {
  let ahora = Date.now(); ahora -= ahora % 3600000;
  const resumen = [];
  for (const sym of cfg.activos) {
    const H = await velas(sym, ahora - 260 * DAY, ahora);
    if (H.length < 90 * 24) { console.log(sym + ': sin datos suficientes'); continue; }
    // movimientos de 7 días por día (para staysP)
    const dayMin = [], dayMax = [];
    for (let i = 168; i < H.length; i += 24) { const base = H[i - 168].c; let mn = Infinity, mx = -Infinity; for (let k = i - 167; k <= i; k++) { const r = H[k].c / base - 1; if (r < mn) mn = r; if (r > mx) mx = r; } dayMin.push(mn); dayMax.push(mx); }
    const estado = { viejo: null, nuevo: null };
    const conteo = { viejo: { dias: 0, cambios: 0, rachas: [] }, nuevo: { dias: 0, cambios: 0, rachas: [] } };
    let dia = 0;
    for (let i = 120 * 24; i + 24 <= H.length; i += 24, dia++) {
      const e = evaluaDia(H.slice(0, i), dayMin.slice(0, Math.floor(i / 24)), dayMax.slice(0, Math.floor(i / 24)), i);
      const viejo = e.atrRatio > 1 && e.staysP >= 0.55 && e.trendDias <= 7;
      const nuevo = e.atrRatio > 1.05 && e.staysP >= 0.60 && e.trendDias <= 7;
      for (const [nombre, pasa] of [['viejo', viejo], ['nuevo', nuevo]]) {
        const c = conteo[nombre];
        if (pasa) c.dias++;
        if (estado[nombre] !== null && pasa !== estado[nombre]) c.cambios++;
        if (pasa) c.rachas.push(estado[nombre] === true ? (c.rachas.pop() || 0) + 1 : 1);
        estado[nombre] = pasa;
      }
    }
    const medRacha = r => { const v = r.filter((x, i) => !r[i + 1]); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0; };
    resumen.push({ sym, dias: dia, viejo: conteo.viejo, nuevo: conteo.nuevo, medViejo: medRacha(conteo.viejo.rachas), medNuevo: medRacha(conteo.nuevo.rachas) });
    console.log(`${sym.padEnd(9)} días analizados ${String(dia).padStart(3)} | ACTUAL (1.00/0.55): pasa ${String(conteo.viejo.dias).padStart(3)} d (${nf(conteo.viejo.dias / dia * 100, 0)}%), ${conteo.viejo.cambios} cambios, racha media ${nf(medRacha(conteo.viejo.rachas), 1)} d | PROPUESTO (1.05/0.60): pasa ${String(conteo.nuevo.dias).padStart(3)} d (${nf(conteo.nuevo.dias / dia * 100, 0)}%), ${conteo.nuevo.cambios} cambios, racha media ${nf(medRacha(conteo.nuevo.rachas), 1)} d`);
  }
  const agg = clave => { const d = resumen.reduce((s, r) => s + r[clave].dias, 0), c = resumen.reduce((s, r) => s + r[clave].cambios, 0), dd = resumen.reduce((s, r) => s + r.dias, 0); return `${nf(d / dd * 100, 0)}% del tiempo · un cambio cada ${nf(dd / Math.max(1, c), 1)} días por activo`; };
  console.log(`\nAGREGADO  · ACTUAL: ${agg('viejo')}  · PROPUESTO: ${agg('nuevo')}`);
})().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
function nf(v, d = 1) { return new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); }
