'use strict';
/* servidor estático mínimo para probar la web con red real (fapi funciona con CORS abierto) */
const http = require('http'), fs = require('fs'), path = require('path');
const RAIZ = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown', '.csv': 'text/csv', '.pine': 'text/plain' };
http.createServer((req, res) => {
  let ruta = decodeURIComponent(req.url.split('?')[0]);
  if (ruta === '/') ruta = '/index.html';
  const fich = path.join(RAIZ, ruta);
  if (!fich.startsWith(RAIZ) || !fs.existsSync(fich) || fs.statSync(fich).isDirectory()) { res.writeHead(404); res.end('no encontrado'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fich)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(fich).pipe(res);
}).listen(8123, () => console.log('servidor en http://localhost:8123'));
