'use strict';
/* app.js — navegación entre módulos, dial de profundidad y arranque.
   Los módulos (nucleo, motor, gráficos, vistas) comparten scope global con este archivo. */

/* caché: recarga única silenciosa cuando cambia la build (sin mostrar versión) */
try {
  const build = 'b20261219a';
  if (localStorage.getItem('gl:build') !== build) { localStorage.setItem('gl:build', build); location.reload(); }
} catch (e) { }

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

/* No reutilizar el perfil local heredado: contenía evidencia invalidada. */
$('vBanner').className = 'neg';
$('vBanner').textContent = 'Sin perfil global validado para dinero real: la década estricta sigue negativa. Las sugerencias nuevas son solo para investigación y papel.';

/* nota del panel de parámetros (detalle) */
try {
  const pi = document.getElementById('pinfo');
  if (pi) pi.innerHTML = '<b>Tamaño por orden</b> (Binance medido): margen × apalancamiento ÷ (2 × grids × precio de entrada). La configuración es una hipótesis de simulación, no un perfil rentable validado.';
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
