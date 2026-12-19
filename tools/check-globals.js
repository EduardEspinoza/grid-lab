'use strict';
/* Guardia anti-"is not defined": carga TODOS los módulos de la web en un único contexto
   (como el navegador, en orden de <script>), con un Proxy MÁGICO que registra cada
   identificador global leído y no declarado. Luego invoca las funciones puras expuestas
   (INDV2.compute) con datos sintéticos, dentro del mismo contexto. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const DIR = path.join(__dirname, '..', 'js');
const ORDEN = ['nucleo.js', 'motor.js', 'graficos.js', 'indicadores-v2.js', 'vistas-sim.js', 'vistas-lab.js', 'vistas-diario.js', 'app.js'];

const NAVEGADOR = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location', 'fetch', 'console', 'setTimeout', 'setInterval', 'clearTimeout', 'requestAnimationFrame', 'URL', 'URLSearchParams', 'Blob', 'FileReader', 'Event', 'CustomEvent', 'history', 'screen', 'innerWidth', 'innerHeight', 'devicePixelRatio', 'alert', 'confirm', 'crypto', 'performance', 'getComputedStyle', 'addEventListener', 'removeEventListener', 'scrollTo', 'Math', 'JSON', 'Date', 'Intl', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Set', 'Map', 'Infinity', 'NaN', 'undefined', 'globalThis', 'Symbol', 'Proxy', 'Reflect', 'parseFloat', 'parseInt', 'isNaN', 'isFinite', 'Promise', 'Error', 'TypeError', 'RangeError']);

function magico(nombre) {
  const h = {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === 'then' || p === 'constructor' || typeof p !== 'string') return undefined;
      return magico(nombre + '.' + p);
    },
    apply() { return magico(nombre + '()'); },
    construct() { return magico('new ' + nombre); },
    has() { return true; }
  };
  return new Proxy(function () { }, h);
}

const errores = [];
const leidosMap = new Map();
const almacen = {}; // lo que los módulos asignan a globals (window.X, const compartidos)
const declarados = new Set();
// builtins REALES (el código smoked necesita aritmética real; los proxies mágicos son solo para el DOM)
const REALES = new Set(['Math', 'JSON', 'Intl', 'Date', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Set', 'Map', 'Symbol', 'Proxy', 'Reflect', 'parseFloat', 'parseInt', 'isNaN', 'isFinite', 'Promise', 'Error', 'TypeError', 'RangeError']);
for (const f of ORDEN) {
  const s = fs.readFileSync(path.join(DIR, f), 'utf8');
  for (const m of s.matchAll(/(?:^|\n)\s*(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)) declarados.add(m[1]);
  for (const m of s.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) declarados.add(m[1]);
}
const global = new Proxy(almacen, {
  get(t, prop) {
    if (typeof prop !== 'string') return undefined;
    if (prop in t) return t[prop];
    if (REALES.has(prop)) return globalThis[prop]; // builtin real del host
    if (NAVEGADOR.has(prop)) return magico('nav.' + prop);
    if (declarados.has(prop)) return undefined; // declarado pero aún no ejecutado → no registrar
    const m = leidosMap;
    m.set(prop, (m.get(prop) || 0) + 1);
    return magico('global.' + prop);
  },
  set(t, prop, v) { t[prop] = v; declarados.add(prop); return true; },
  has() { return true; }
});
const ctx = vm.createContext(global);
for (const f of ORDEN) {
  try {
    vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
  } catch (e) {
    errores.push(`${f}: excepción en carga: ${e.message}`);
  }
}
const leidos = leidosMap;
if (leidos.size) errores.push(`identificadores LEÍDOS y no declarados → ${[...leidos.keys()].join(', ')}`);

/* invocación con datos sintéticos — en Node puro (trazas reales, sin artefactos de vm) */
try {
  const { atr14: atr14Motor } = require(path.join(__dirname, '..', 'analizar.js'));
  globalThis.atr14 = atr14Motor;
  const H = []; let p = 100;
  for (let i = 0; i < 300 * 24 + 1; i++) { const o = p; p = p * (1 + 0.02 * Math.sin(i / 30)); H.push({ t: Date.now() - (300 * 24 + 1 - i) * 3600000, o, h: Math.max(o, p) * 1.002, l: Math.min(o, p) * 0.998, c: p }); }
  const src = fs.readFileSync(path.join(DIR, 'indicadores-v2.js'), 'utf8').replace(/window\.INDV2 = INDV2;/, 'globalThis.INDV2 = INDV2;');
  (0, eval)(src);
  const esperadas = ['P0', 'ret24', 'ret7', 'bb_pb', 'bb_w', 'rsi14', 'z20', 'sma20rel', 'sma50rel', 'slope20', 'atrRatio', 'atrD', 'btc_dd30', 'btc_ret7', 'btc_ret30', 'contextos', 'trampas', 'score', 'base', 'lo2', 'hi2', 'N2', 'margen2', 'paso2'];
  // ruta 1: la del escáner (compute) · ruta 2: la de «Hoy» (recomienda)
  if (typeof globalThis.INDV2.recomienda !== 'function') errores.push('INDV2.recomienda no es una función (la vista Hoy la usa)');
  const ruta1 = globalThis.INDV2.compute(H, H.map(c => ({ t: c.t, c: c.c })), 5);
  const ruta2 = globalThis.INDV2.recomienda(H, H.map(c => ({ t: c.t, c: c.c })), 5);
  const faltan1 = esperadas.filter(k => !(k in ruta1)), faltan2 = esperadas.filter(k => !(k in ruta2));
  if (ruta1 === undefined || ruta1 === null || faltan1.length) errores.push('compute (escáner): faltan claves → ' + faltan1.join(', '));
  else if (ruta2 === undefined || ruta2 === null || faltan2.length) errores.push('recomienda (Hoy): faltan claves → ' + faltan2.join(', '));
  else console.log(`✔ INDV2: las dos rutas de la web completas · N2 = ${ruta2.N2} · margen2 = ${ruta2.margen2} USDT`);
  // ruta 3: el estudio documentado (dossier) — claves de sección obligatorias + margen correcto
  const estudioClaves = ['sym', 'rsi14', 'bb_pb', 'z20', 'atrRatio', 'btc_dd30', 'btc_rsi14', 'liq24', 'rvol', 'fundingAct', 'corr30', 'beta30', 'dir', 'riesgos', 'lo2', 'hi2', 'N2', 'margen2'];
  const fundRows = H.slice(0, H.length - 20).filter((_, i) => i % 8 === 0).map(c => [c.t + 16 * 3600e3, 0.0001]); // funding sintético cada 8h
  const ruta3 = globalThis.INDV2.estudio(H, H.map(c => ({ t: c.t, c: c.c })), fundRows, 'SINTETICO', 20); // número: notional real del símbolo
  const ruta3b = globalThis.INDV2.estudio(H, H.map(c => ({ t: c.t, c: c.c })), fundRows, 'SINTETICO', { SINTETICO: 20, _default: 5 }); // mapa
  const faltan3 = estudioClaves.filter(k => !(k in ruta3));
  if (!ruta3 || faltan3.length) errores.push('estudio: faltan claves → ' + faltan3.join(', '));
  else {
    // el margen del dossier debe salir del notional real del símbolo (20), no del default (5):
    // margen = ceil(minNot × 1,6 × (N+1) / apalancamiento × 1,02)
    const esperado = Math.ceil(20 * 1.6 * (ruta3.N2 + 1) / 2 * 1.02);
    if (ruta3.margen2 !== esperado || ruta3b.margen2 !== esperado) errores.push(`estudio: margen2 ${ruta3.margen2}/${ruta3b.margen2} ≠ ceil(minNot×1,6×(N+1)/lev×1,02) = ${esperado} (¿el notional real llegó a compute?)`);
    else console.log(`✔ INDV2.estudio: dossier completo · margen2 ${ruta3.margen2} USDT sale del notional del símbolo (20, no el default), número y mapa`);
  }
  if (ruta3 && (ruta3.fundingAct === null || ruta3.fundingAct === undefined)) errores.push('estudio: la ruta de funding no devuelve fundingAct (lowerBound rota)');
} catch (e) {
  errores.push('INDV2 (smoke): ' + e.message + ' | ' + (e.stack || '').split('\n').slice(1, 3).join(' | '));
}
/* ejercicio de opVariantesData (las alternativas de Hoy) en el contexto vm real de los módulos */
try {
  // velas sintéticas construidas con Math REAL (fuera del vm) e inyectadas por el almacen
  const HSINT = []; let pS = 100;
  for (let i = 0; i < 300 * 24 + 1; i++) { const o = pS; pS = pS * (1 + 0.02 * Math.sin(i / 30)); HSINT.push({ t: i * 3600000, o, h: Math.max(o, pS) * 1.002, l: Math.min(o, pS) * 0.998, c: pS, v: 1000 }); }
  const FSINT = []; for (let i = 0; i < 300; i++) FSINT.push({ t: i * 3600000 * 24 + 16 * 3600000, r: 0.0001 });
  almacen.HSINT = HSINT; almacen.FSINT = FSINT;
  const chk = vm.runInContext(`(() => {
    try {
      const r = opVariantesData(HSINT, FSINT, 20, 0.00018, 0.00045);
      if (!r || !r.variantes) return 'sin resultado';
      if (r.variantes.length < 8) return 'solo ' + r.variantes.length + ' variantes con datos (esperado ≥ 8)';
      const sinNum = r.variantes.filter(v => !isFinite(v.media) || !isFinite(v.p10) || !isFinite(v.peor));
      if (sinNum.length) return 'variantes sin números: ' + sinNum.map(v => v.id).join(', ');
      const b = r.variantes.find(v => v.id === 'base'), l3 = r.variantes.find(v => v.id === 'lev3');
      if (b && l3 && !(l3.margen < b.margen)) return 'el margen 3x (' + l3.margen + ') no es menor que el 2x (' + b.margen + ')';
      const c2 = r.variantes.find(v => v.id === 'conf2');
      if (c2 && c2.n !== b.n) return 'ventanas desalineadas entre variantes (conf2 ' + c2.n + ' vs base ' + b.n + ')';
      return null;
    } catch (e) { return e.message + ' | ' + String(e.stack).split('\\n').slice(1, 3).join(' | '); }
  })()`, ctx, { timeout: 120000 });
  if (chk) errores.push('opVariantesData (alternativas): ' + chk);
  else console.log('✔ opVariantesData: 9 alternativas simuladas sobre datos sintéticos, margen 3x < 2x, ventanas emparejadas');
} catch (e) { errores.push('opVariantesData (smoke): ' + e.message); }
console.log(errores.length ? '✘ HALLAZGOS:\n' + errores.map(e => '  - ' + e).join('\n') : '✔ sin referencias huérfanas detectadas');
process.exit(errores.length ? 1 : 0);
