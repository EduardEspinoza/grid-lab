# Grid Lab — laboratorio de grids de futuros

Herramienta de un solo archivo (`index.html`) para analizar, validar y operar grids de futuros de Binance. Sin servidores, sin cuentas, sin instalaciones: se abre en el navegador y todo corre local.

## Uso rápido

1. Doble clic en `index.html` (o desde tu GitHub Pages cuando lo publiques).
2. Pestaña **"Operar ahora"**: escribe el activo (p. ej. `SOL` o `SOLUSDT`) → "Analizar ahora" → veredicto con semáforo:
   - 🟢 **ABRIR** — condiciones cumplidas, con los parámetros para Binance (modo, rango, grids, apalancamiento, SL).
   - 🟠 **CAUTELA** — pasa la puerta pero sin validación OOS en ese activo.
   - 🔴 **NO ABRIR AHORA** — con los motivos en rojo (típicamente volatilidad por debajo de su media).
3. Pestaña **Laboratorio** → escáner del top 100 por volumen, con el mismo semáforo por moneda y botón "análisis ↗" que abre el análisis completo en una pestaña nueva.
4. El resto de pestañas (Simulador, Proyección, Retro-prueba, validación cruzada, Pruebas de control) están bajo el botón **"avanzado ⚙"** del encabezado.

## Cómo se publica en GitHub

1. Sube esta carpeta a un repositorio (por ejemplo `grid-lab`) con el `index.html` en la raíz.
2. En el repositorio: Settings → Pages → Source: branch `main`, carpeta `/ (root)` → Save.
3. La herramienta quedará en `https://tuusuario.github.io/grid-lab/`.

No requiere build ni dependencias: es un único HTML estático.

## Diario automático (paper-trading con GitHub Actions)

La carpeta incluye un circuito que registra solo las recomendaciones y su resultado real:

- **`analizar.js`** — el motor en Node (sin dependencias): descarga velas de 1 h de cada activo de `config.json`, aplica el perfil validado (puerta de volatilidad ATR > media 30 días, proyección referenciada en BTC, P(se mantiene) ≥ 55%), abre operaciones de papel y las cierra calculando el P&L con velas reales (salida del rango, SL −50% u horizonte de 7 días). Escribe `estado/operaciones.json` (con la curva diaria de PnL) y `estado/cerradas.csv`.
  - El histórico arrancó con **un backfill único** (`node analizar.js --backfill=2026-09-01`): recorrió día a día desde el 1 de septiembre decidiendo cada día solo con datos anteriores a ese día. Se corre una vez; el resto lo va generando la pasada diaria.
- **`.github/workflows/grid-diario.yml`** — lo corre GitHub cada día a las 13:05 UTC y guarda el resultado como commit (usa el `GITHUB_TOKEN` interno: no hay tokens que proteger). También se puede forzar a mano: pestaña **Actions → Diario grid → Run workflow**.
- **Vista**: en la herramienta, pestaña "Operar ahora" → sección **"Diario automático"** muestra abiertas, cerradas, gráfico de PnL acumulado y % de acierto, leyendo `estado/operaciones.json` del propio repo.

Para probarlo en local sin GitHub: `node analizar.js` en esta carpeta.

## Notas técnicas

- Los datos de velas y funding se descargan del API público de Binance Futures (`/fapi/v1`) y se guardan en caché local del navegador; el primer análisis de cada activo descarga, los siguientes usan caché.
- El motor (proyecciones, retro-pruebas, 109.500+ simulaciones acumuladas en el historial de la herramienta) corre íntegramente en el navegador: sin IA, sin backend.
- Al abrir por primera vez en un dominio nuevo, la página puede recargarse una vez sola: es la comprobación de versión de caché, es normal.
- La primera vez que el navegador acceda a `localStorage` en `file://`, algunos navegadores lo bloquean: si pasa, usa GitHub Pages o baja los Shields del navegador.
