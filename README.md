# Grid Lab — laboratorio de grids de futuros

Herramienta para analizar, validar y operar grids de futuros de Binance. Sin servidores, sin cuentas, sin instalaciones: se abre en el navegador y todo corre local. Organizada en módulos (`index.html` + `estilos.css` + `js/*.js`) con un **dial de profundidad** en la cabecera: *Sencillo* (lo esencial), *Detalle* (gráficos y parámetros avanzados) y *Entrañas* (método, fórmulas, pruebas del motor y arquitectura).

## Uso rápido

1. Doble clic en `index.html` (o desde tu GitHub Pages cuando lo publiques).
2. Pestaña **"Operar ahora"**: escribe el activo (p. ej. `SOL` o `SOLUSDT`) → "Analizar ahora" → veredicto **binario** con el mismo estándar estricto del diario: 🟢 **ABRIR** solo si pasa TODO (volatilidad viva 2 días seguidos, rango que se sostiene ≥55%, sin entrada tardía y aval fuera de muestra positivo); 🔴 **NO ABRIR** con el motivo. Sin zona intermedia: es dinero real.
3. Pestaña **Laboratorio** → escáner del top 100 por volumen, con el MISMO veredicto binario por moneda (🟢 solo con aval OOS positivo; 🔴 con el motivo en la fila) y botón "análisis ↗" que abre el análisis completo en una pestaña nueva.
4. El resto de pestañas (Simulador, Proyección, Retro-prueba, validación cruzada, Pruebas de control) están bajo el botón **"avanzado ⚙"** del encabezado.

## Cómo se publica en GitHub

1. Sube esta carpeta a un repositorio (por ejemplo `grid-lab`) con el `index.html` en la raíz.
2. En el repositorio: Settings → Pages → Source: branch `main`, carpeta `/ (root)` → Save.
3. La herramienta quedará en `https://tuusuario.github.io/grid-lab/`.

No requiere build ni dependencias: HTML estático con módulos JS sin empaquetar (script clásicos, sin `type=module`), así que funciona con doble clic (`file://`) y en GitHub Pages.

## Diario automático (paper-trading con GitHub Actions)

La carpeta incluye un circuito que registra solo las recomendaciones y su resultado real:

- **`analizar.js`** — el motor en Node (sin dependencias): descarga velas de 1 h de cada activo de `config.json`, aplica el perfil validado (puerta de volatilidad ATR > media 30 días, proyección referenciada en BTC, P(se mantiene) ≥ 55%), abre operaciones de papel y las cierra calculando el P&L con velas reales (salida del rango, SL −50% u horizonte de 7 días). Escribe `estado/operaciones.json` (con la curva diaria de PnL) y `estado/cerradas.csv`.
  - El histórico arrancó con **un backfill único** (`node analizar.js --backfill=2026-09-01`): recorrió día a día desde el 1 de septiembre decidiendo cada día solo con datos anteriores a ese día. Se corre una vez; el resto lo va generando la pasada diaria.
  - Cada operación guarda su **edad de movimiento al abrir** (`tarde`): expansión del ATR respecto a su media 30 días, recorrido ya hecho en la dirección de la operación, posición del precio en su rango de 45 días y días que lleva la tendencia en marcha. Sirve para diagnosticar las entradas tardías.
  - **Posición inicial al crear el grid** (`posInicial` en `config.json`): `si` abre mercado junto al grid (comportamiento clásico y veredicto de las pruebas: +811 vs +31 de solo grid en 5 ventanas 2023-2026), `no` arranca el grid en base cero (acumula solo cuando el precio atraviesa niveles; conservador: mejora el peor caso en algunas ventanas pero cede casi todo el rendimiento en tendencia) y `auto` decide operación a operación según el borde direccional `posUmbral` (probado y descartado: la señal no es estable entre regímenes). Experimento: `node analizar.js --backfill=2026-09-01 --inicial[=fecha_fin]` — corre el mismo recorrido con y sin posición, empareja las operaciones y desglosa cuándo conviene cada una (`estado/experimento-inicial.json`).
  - **Puerta de entrada tardía** (`puertaTardia` en `config.json`): si al abrir, el ATR es una espiga (> N× su media), el precio ya recorrió demasiado, está pegado al extremo favorable del rango o la tendencia lleva demasiados días, no abre: el movimiento está maduro y el grid entraría sin recorrido por delante. Fija los umbrales con el experimento de abajo y compáralos en `estado/experimento-tarde.json`.
  - Experimento de entradas tardías: `node analizar.js --backfill=2026-09-01 --tarde` — pasada 1 desglosa los resultados por edad del movimiento; pasada 2 repite el recorrido con la `puertaTardia` de `config.json` y compara sin → con puerta.
  - **Validación por década**: `node analizar.js --validar-decada=10:BLOQUE` — ventanas aleatorias de 90 días sobre todo el histórico disponible de perps (2019-09 → hoy), con el perfil congelado. Cada ventana se clasifica por escenario de mercado (alcista / lateral / oso / crash ≥20%) y como **fresca** si su periodo nunca se usó en el ajuste (la parte que valida de verdad, contra el data snooping). Guardado incremental en `estado/experimento-decada.json`; cambia `BLOQUE` (0, 1, 2…) para sortear ventanas nuevas sin repetir. La descarga completa queda en caché local (`tools/cache-decada.json`, no subir al repo).
- **`.github/workflows/grid-diario.yml`** — lo corre GitHub cada día a las 13:05 UTC y guarda el resultado como commit (usa el `GITHUB_TOKEN` interno: no hay tokens que proteger). También se puede forzar a mano: pestaña **Actions → Diario grid → Run workflow**.
  - ⚠️ **Comprobado en la práctica (17-12-2026): Binance responde HTTP 451 a los runners de GitHub** (bloqueo legal de sus IPs) — la pasada diaria no puede correr allí. Usa el **diario local**: `tools/diario-local.ps1` corre la pasada y publica el estado; para automizarlo en Windows: `schtasks /Create /TN "GridLab diario" /TR "powershell -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\laragon\www\variados\grid-lab\tools\diario-local.ps1" /SC DAILY /ST 14:05` (14:05 de tu hora local = 13:05 UTC en invierno peninsular). El workflow queda como respaldo para el día que se use proxy.
- **Vista**: en la herramienta, pestaña "Operar ahora" → sección **"Diario automático"** muestra abiertas, cerradas, gráfico de PnL acumulado y % de acierto, leyendo `estado/operaciones.json` del propio repo.

Para probarlo en local sin GitHub: `node analizar.js` en esta carpeta.

## Notas técnicas

- Los datos de velas y funding se descargan del API público de Binance Futures (`/fapi/v1`) y se guardan en caché local del navegador; el primer análisis de cada activo descarga, los siguientes usan caché.
- El motor (proyecciones, retro-pruebas, 109.500+ simulaciones acumuladas en el historial de la herramienta) corre íntegramente en el navegador: sin IA, sin backend.
- Al abrir por primera vez en un dominio nuevo, la página puede recargarse una vez sola: es la comprobación de versión de caché, es normal.
- La primera vez que el navegador acceda a `localStorage` en `file://`, algunos navegadores lo bloquean: si pasa, usa GitHub Pages o baja los Shields del navegador.
