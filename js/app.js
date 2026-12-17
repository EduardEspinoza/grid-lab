'use strict';
/* app.js — navegación entre módulos, dial de profundidad y arranque.
   Los módulos (nucleo, motor, gráficos, vistas) comparten scope global con este archivo. */

/* ---------- dial de profundidad (1 Sencillo · 2 Detalle · 3 Entrañas) ---------- */
function setNivel(n) {
  n = Math.max(1, Math.min(3, +n || 1));
  document.body.dataset.nivel = n;
  document.querySelectorAll('#nivelDial button').forEach(b => b.classList.toggle('on', +b.dataset.n === n));
  try { localStorage.setItem('gl:nivel', String(n)); } catch (e) { }
}
document.querySelectorAll('#nivelDial button').forEach(b => b.addEventListener('click', () => setNivel(b.dataset.n)));
try { setNivel(localStorage.getItem('gl:nivel') || 1); } catch (e) { setNivel(1); }

/* ---------- modo demo (antes era un botón sin función: ahora alterna de verdad) ---------- */
$('demoBtn').addEventListener('click', () => {
  state.demo = !state.demo;
  $('demoBtn').textContent = state.demo ? 'Salir del demo' : 'Modo demo';
  state.daily = null; state.dailySym = '';
  setStatus(state.demo
    ? 'modo demo: datos sintéticos con semilla fija, sin internet'
    : 'datos reales de Binance');
});

/* ---------- navegación entre módulos ---------- */
const SECCIONES = ['hoy', 'sim', 'proy', 'lab', 'entranas'];
document.querySelectorAll('#mainNav .navlink').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('#mainNav .navlink').forEach(x => x.classList.toggle('on', x === t));
  const faltantes = [];
  SECCIONES.forEach(id => {
    const el = document.getElementById('tab-' + id);
    if (el) el.style.display = t.dataset.tab === id ? '' : 'none';
    else faltantes.push(id);
  });
  if (faltantes.length) {
    const el = $('errBanner');
    if (el) { el.style.display = 'block'; el.innerHTML = '⚠ secciones no encontradas: ' + faltantes.join(', '); }
  } else {
    const el = $('errBanner');
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  }
  window.scrollTo(0, 0);
  const noSide = ['hoy', 'retro', 'lab', 'entranas'].includes(t.dataset.tab);
  document.getElementById('sidebar').style.display = noSide ? 'none' : '';
  document.getElementById('wrap').style.gridTemplateColumns = noSide ? '1fr' : '';
  if (t.dataset.tab === 'hoy') { if (!$('opOut').innerHTML) opRun(); if (!diarioData && !$('opDiarioOut').innerHTML) loadDiario(); }
  if (t.dataset.tab === 'entranas' && !$('testOut').innerHTML) $('runTests').click();
}));

/* ---------- perfil validado persistente ---------- */
try {
  if (!localStorage.getItem('gl:validated_v2')) {
    localStorage.setItem('gl:validated_v2', JSON.stringify({ mode: 'long', atrMul: 0.6, lev: 3, sl: 0.5, close: true, hor: 7, ts: Date.now(),
      evidence: 'perfil largo · 0.6×ATR · SL −50% · tope 3x (0 liqs en 1.466 ops probadas; PnL plano 2x-6x, libera margen) · década: +3.420/2.517 ops, 0 liq' }));
  }
} catch (e) { }
function applyValidated() {
  let v = null; try { v = JSON.parse(localStorage.getItem('gl:validated_v2')); } catch (e) { }
  if (!v || !v.mode) return null;
  $('p_mode').value = v.mode; $('p_sl').value = (v.sl * 100).toFixed(0); $('p_atrmul').value = v.atrMul;
  $('p_levmode').value = 'cap'; $('r_levcap').value = v.lev;
  $('r_reg').value = 'long'; $('r_levmode').value = 'fixed'; $('r_levcap2').value = v.lev; $('r_atrmul').value = v.atrMul;
  $('r_sl').value = (v.sl * 100).toFixed(0); $('r_close2').checked = v.close !== false; $('r_tp').value = 0;
  $('lab_lev').value = v.lev; $('lab_atrmul').value = v.atrMul; $('lab_sl').value = (v.sl * 200).toFixed(0); $('lab_tp').value = 0; $('lab_close').checked = v.close !== false;
  $('vBanner').innerHTML = '✔ perfil validado aplicado: largo · ' + v.atrMul + '×ATR · SL −' + nf(v.sl * 100, 0) + '% · ' + v.lev + 'x';
  return v;
}
applyValidated();

/* nota del panel de parámetros (detalle) */
try {
  const pi = document.getElementById('pinfo');
  if (pi) pi.innerHTML = '<b>Tamaño por orden</b> (Binance medido): margen × apalancamiento ÷ (2 × grids × precio de entrada). La recomendación recalcula modo, rango y grids con 0.6×ATR.';
} catch (e) { }

/* ---------- arranque: módulo Hoy; ?sym=XXX preselecciona y analiza ---------- */
(function () {
  try {
    const q = new URLSearchParams(location.search).get('sym') || (location.hash.match(/sym=([^&]+)/) || [])[1];
    if (q) {
      let s = q.trim().toUpperCase();
      if (s && !s.endsWith('USDT') && !s.endsWith('USD') && !s.endsWith('PERP')) s = s + 'USDT';
      $('op_sym').value = s;
    }
  } catch (e) { }
  const hoy = document.querySelector('#mainNav .navlink[data-tab="hoy"]');
  if (hoy) hoy.dispatchEvent(new Event('click'));
  opDiag();
})();
