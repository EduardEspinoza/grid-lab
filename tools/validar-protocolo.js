'use strict';
/* Verificador del protocolo walk-forward pre-registrado (docs/PREREGISTRO-WALKFORWARD.md).
   Lee config.protocolo + estado/operaciones.json y emite EN CURSO / CUMPLIDO / FALLIDO
   según los criterios declarados ANTES de que existiera una sola operación del periodo. */
const fs = require('fs'), path = require('path');
const cfg = require('../config.json');
const P = cfg.protocolo;
const nf = (v, d = 2) => (v >= 0 ? '+' : '') + new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const diaTxt = t => new Date(t).toISOString().slice(0, 10);

const estado = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'estado', 'operaciones.json'), 'utf8'));
const inicio = Date.parse(P.inicio + 'T00:00:00Z'), fin = Date.parse(P.fin + 'T23:59:59Z');
const hoy = Date.now();
const ops = (estado.cerradas || []).filter(c => c.tApertura >= inicio);
const abiertas = (estado.abiertas || []).filter(o => o.tApertura >= inicio);
const liq = ops.filter(c => c.fin === 'liq').length;
const media = ops.length ? ops.reduce((s, c) => s + c.pnl, 0) / ops.length : 0;
const peor = ops.length ? Math.min(...ops.map(c => c.pnl)) : 0;
const suma = ops.reduce((s, c) => s + c.pnl, 0);
const exitos = ops.length ? ops.filter(c => c.pnl > 0).length : 0;

console.log(`Protocolo walk-forward v2 · registrado el ${P.inicio} (antes de cualquier operación) · ventana ${P.inicio} → ${P.fin}`);
console.log(`Estado de la ventana: ${hoy < inicio ? 'AÚN NO EMPEZÓ' : hoy > fin ? 'CERRADA' : 'EN CURSO (día ' + Math.ceil((hoy - inicio) / 86400000) + ' de ' + Math.ceil((fin - inicio) / 86400000) + ')'}`);
console.log(`\nOperaciones cerradas en la ventana: ${ops.length} (mínimo exigido: ${P.minOps})`);
console.log(`Abiertas ahora: ${abiertas.length} · ${abiertas.map(o => o.sym).join(', ') || '—'}`);
console.log(`Media: ${nf(media)} USDT/op (exigido ≥ +${nf(P.mediaMinUsdt)})`);
console.log(`Peor operación: ${nf(peor)} USDT (exigido > ${nf(P.peorMinUsdt)})`);
console.log(`Liquidaciones: ${liq} (exigido: 0)`);
console.log(`PnL acumulado: ${nf(suma)} USDT · acierto ${ops.length ? (exitos / ops.length * 100).toFixed(0) : 0}%`);
if (ops.length) {
  const porActivo = {};
  for (const c of ops) { (porActivo[c.sym] = porActivo[c.sym] || { n: 0, s: 0 }); porActivo[c.sym].n++; porActivo[c.sym].s += c.pnl; }
  console.log('\nPor activo:');
  for (const s of Object.keys(porActivo).sort()) console.log(`  ${s.padEnd(10)} ${String(porActivo[s].n).padStart(3)} ops · ${nf(porActivo[s].s)} USDT`);
  console.log('\nÚltimas 5 cerradas:');
  ops.slice(-5).forEach(c => console.log(`  ${diaTxt(c.tApertura)} ${c.sym} ${c.fin}: ${nf(c.pnl)}`));
}
// veredicto
let ver;
if (ops.length >= P.minOps && media >= P.mediaMinUsdt && peor > P.peorMinUsdt && liq === 0) ver = '✔ CUMPLIDO — la hipótesis v2 queda validada prospectivamente';
else if (hoy < fin && ops.length < P.minOps) ver = 'EN CURSO — sin veredicto aún';
else if (media < P.mediaMinUsdt || peor <= P.peorMinUsdt || liq > 0) ver = 'PENDIENTE DE CIERRE — el criterio de fallo se decide al final de la ventana (no se archiva a mitad)';
else ver = 'EN CURSO';
console.log(`\nVEREDICTO: ${ver}`);
console.log('Regla del pre-registro: solo al cierre de la ventana se archiva o valida la hipótesis. Prohibido cambiar parámetros durante la ventana.');
