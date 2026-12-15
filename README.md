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

## Notas técnicas

- Los datos de velas y funding se descargan del API público de Binance Futures (`/fapi/v1`) y se guardan en caché local del navegador; el primer análisis de cada activo descarga, los siguientes usan caché.
- El motor (proyecciones, retro-pruebas, 109.500+ simulaciones acumuladas en el historial de la herramienta) corre íntegramente en el navegador: sin IA, sin backend.
- Al abrir por primera vez en un dominio nuevo, la página puede recargarse una vez sola: es la comprobación de versión de caché, es normal.
- La primera vez que el navegador acceda a `localStorage` en `file://`, algunos navegadores lo bloquean: si pasa, usa GitHub Pages o baja los Shields del navegador.
