'use strict';
/* verificación de integridad: ids usados por el JS vs ids presentes en el HTML */
const fs = require('fs'), path = require('path');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const html = R('index.html');
const htmlIds = new Set([...html.matchAll(/id="([A-Za-z0-9_]+)"/g)].map(m => m[1]));
const jsFiles = fs.readdirSync(path.join(__dirname, '..', 'js')).filter(f => f.endsWith('.js'));
const usados = new Set();
for (const f of jsFiles) {
  const s = R('js/' + f);
  for (const m of s.matchAll(/\$\('([A-Za-z0-9_]+)'\)/g)) usados.add(m[1]);
  for (const m of s.matchAll(/getElementById\('([A-Za-z0-9_]+)'\)/g)) usados.add(m[1]);
  for (const m of s.matchAll(/document\.getElementById\('([A-Za-z0-9_]+)'\)/g)) usados.add(m[1]);
}
// ids creados dinámicamente por render (canvas de gráficos y nodos insertados)
const dinamicos = new Set(['c_price','c_eq','c_bars','c_epPrice','c_epEq','c_fan','c_fand','c_cum','c_cal','c_rf','detTitle','rtTitle','labCsvGood','labCsvBad','testOut']);
const faltan = [...usados].filter(id => !htmlIds.has(id) && !dinamicos.has(id));
console.log('ids en HTML:', htmlIds.size, '| ids usados por JS:', usados.size);
console.log(faltan.length ? '⚠ FALTAN en el HTML: ' + faltan.join(', ') : '✔ todos los ids usados por el JS existen');
const sinUso = [...htmlIds].filter(id => !usados.has(id) && !dinamicos.has(id));
if (sinUso.length) console.log('· ids del HTML sin referencia JS (informativo):', sinUso.join(', '));
