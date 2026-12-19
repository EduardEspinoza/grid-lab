# Checklist de revisión — Grid Lab

> Índice completo para que un revisor externo audite todo el proyecto: qué hay, dónde está,
> cómo reproducir cada prueba y qué verificar. Continuación de la revisión de `1281a1d`:
> minería contextual, corrección de funding y sensibilidad intravela.

## 1. Cómo empezar (5 minutos)

```sh
cd grid-lab
npm test          # 10 pruebas del motor: deben pasar todas
node --check analizar.js && for f in js/*.js tools/*.js; do node --check "$f"; done
```

- **Web**: doble clic en `index.html` (o `https://eduardespinoza.github.io/grid-lab/`).
- Requisitos: Node ≥ 18 y conexión a `fapi.binance.com` (los datos de mercado son API pública).

## 2. El código y su trazabilidad

| Fichero | Qué es | Verificación |
|---|---|---|
| `analizar.js` | Motor del diario (Node): descarga, proyección, recomendación, simulación, experimentos | `npm test` |
| `js/nucleo.js` · `js/motor.js` · `js/graficos.js` · `js/vistas-*.js` · `js/app.js` | Motor del navegador + UI; reconciliado con el motor Node | `node --check` + pestaña **Entrañas → Pruebas de control** en la web |
| `estilos.css` · `index.html` | Shell del rediseño con dial de profundidad | Revisión visual |
| `config.json` | Parámetros congelados + justificación de cada decisión en campos `_doc` | Lectura |
| `tools/_ids.js` | Integridad: cada id usado por el JS existe en el HTML | `node tools/_ids.js` |

Corrección en el historial: el motor Node y el del navegador se reconciliaron tras la
auditoría del simulador (horizonte por tiempo transcurrido, taker de cierre en horizonte,
sizing `side`/`equal` en ambos, `pairs`/`fills`/`q`/`posEnd` devueltos).

## 3. Pruebas reproducibles (cada una con su dato guardado)

| # | Prueba | Comando | Resultado guardado en | Tiempo aprox. |
|---|---|---|---|---|
| 1 | Validación multi-año (12 ventanas 90d, 2021-2026) | `node analizar.js --backfill=2021-06-01 --validar-anios=12` | `estado/experimento-anios.json` | ~10 min |
| 2 | Horizontes 3-21d | `node analizar.js --backfill=2026-09-01 --horizontes=3,5,7,10,14,21` | `experimento-horizonte.json` | ~5 min |
| 3 | Gestión de salidas | `node analizar.js --backfill=2026-09-01 --salidas` | `experimento-salidas.json` | ~5 min |
| 4 | Tope de apalancamiento 2x-6x | `node analizar.js --backfill=2024-04-05 --apalancamientos=2,3,4,5,6` | `experimento-apalancamiento.json` | ~10 min |
| 5 | Puerta de entradas tardías | `node analizar.js --backfill=2026-09-01 --tarde` | `experimento-tarde.json` | ~5 min |
| 6 | Posición inicial si/no/auto | `node analizar.js --backfill=2026-09-01 --inicial` | `experimento-inicial.json` | ~5 min |
| 7 | Esquema de capital | `node analizar.js --backfill=2026-09-01 --esquemas` | `experimento-esquemas.json` | ~5 min |
| 8 | **Validación de la década (30 ventanas, perfil final congelado)** | `node analizar.js --validar-decada=10:0` y `=10:1`, `=10:2` | `experimento-decada.json` | ~15 min (usa `tools/cache-decada.json`) |
| 9 | Estabilidad de las puertas | `node tools/estabilidad.js` | consola | ~2 min |
| 10 | Minería contextual y sensibilidad de ejecución | `node tools/miner-descarga.js` → `node tools/miner50k.js`; después `node tools/buscar-perfiles-contextuales.js tools/mineria-filas-corregida.csv tools/perfiles-barrido.json` | CSV e informes en `tools/` (local, ignorados por Git) | ~20 min por escenario |
| 11 | Análisis de patrones con discovery/holdout | `node tools/miner-analisis.js` | consola | ~1 min |
| 12 | Autopsia de pérdidas + contrafactuales | `node tools/autopsia.js` | `tools/autopsia-perdidas.md` | ~1 min |
| 13 | Autopsia de los neutrales | `node tools/autopsia-neutral.js` | `tools/autopsia-neutral.md` | ~1 min |
| 14 | 500 entradas × 16 escenarios (incl. contrarios) | `node tools/escenarios500.js` → `node tools/escenarios-informe.js` | `tools/informe-escenarios.md` | ~5 min |
| 15 | Chequeo puntual de un activo | `node tools/chequeo-tarde.js LTCUSDT` | consola | ~1 min |
| 16 | Frecuencia de emparejamientos | `node tools/frecuencia-pares.js LTCUSDT` | consola | ~2 min |

Notas de reproducción:
- Los experimentos 2-7 y 9-16 usan `tools/cache-larga/` o `tools/cache-decada.json` cuando
  existen (local, no en el repo): sin caché se descargan los datos (más lento).
- `tools/mineria-filas.csv`, `tools/mineria-filas-corregida.csv`, escenarios y las cachés
  están **excluidos del repo**
  (`.gitignore`); se regeneran con los comandos de arriba.
- El minero contextual usa `tools/cache-larga/` y `tools/cache-funding/`; las sensibilidades
  reproducibles son `directional`, `high-first`, `low-first` y comisiones maker/taker ×2.
  Ver comandos y cifras en `tools/perfiles-contextuales.md`.
- Semillas fijas → resultados reproducibles; los experimentos acumulan periodos por clave
  `desde` sin duplicar.

## 4. Hallazgos de los revisores y dónde quedó cada resolución

| Revisión | Hallazgo | Resolución / evidencia |
|---|---|---|
| Auditoría simulador (17-12) | Horizonte adelantado (80% de velas) | Corregido: cierre por tiempo transcurrido completo; test «el horizonte cierra a los 7 días completos» |
| 〃 | Sin taker en el cierre por horizonte | Corregido en ambos motores; test «el cierre por horizonte paga taker» |
| 〃 | Web simulaba más de lo que mostraba | Corregido: truncado exacto al horizonte en Simulador y Crashes |
| 〃 | Trayectoria intravela y timing de funding | Funding se liquida antes de los fills con la posición previa; añadidas sensibilidades `high-first`/`low-first` y regresiones. La ruta real y el mark price exacto siguen sin recuperarse de OHLC horario; ver `tools/perfiles-contextuales.md`. |
| 〃 | Sizing desalineado entre motores | Corregido (`side`/`equal` en Node); test del esquema de tamaño |
| Auditoría interna (17-12) | Contradicción «orden inicial: no» | Corregido: la web lee `posInicial` de `config.json` |
| 〃 | MMR 0,5% vs 1% | Alineado en HTML, laboratorio y tests |
| 〃 | Motor sin `inicialPos` | Implementado en ambos motores + regresión |
| 〃 | Sin tests repetibles | `npm test` (10) + paso previo en el workflow |
| 〃 | Workflow sin recuperación | Reintentos + validación de estado + escritura atómica; **nota**: Binance devuelve HTTP 451 a los runners de GitHub → el diario corre local (`tools/diario-local.ps1`) |
| 〃 | Perfil duplicado | Fuente única en `config.json`; la web la carga en runtime |
| Revisión experta (18-12) | Cifras de `experimento-decada.json` ≠ commit/README | Reconciliadas: JSON manda (−330,04 / 512 ops / 54,9% / 15-30); primera década anotada como INVALIDADA en `REVISION-EXPERTA.md` |
| 〃 | Ventanas solapadas (32 pares, máx 88 días) | Anotado en `REVISION-EXPERTA.md` (~15-18 pruebas independientes, no 30) |
| 〃 | Matriz de sensibilidad (108 replays) sin config estable | Documentada; tope fijado 2× como hipótesis pre-registrada |
| 〃 | `REVISION-EXPERTA.md` desactualizado (+3.420) | Anotado como INVALIDADA con la causa (bug del horizonte + activos sin aval) |
| Revisión de resultados (19-12) | Minería rotulaba pérdidas persistentes como «SOBREVIVE» | Etiquetas ahora separan positivo, negativo y ausencia de edge; ver `tools/perfiles-contextuales.md` |
| 〃 | Barrido de apalancamiento no reemplazaba `apalancamientoClaro` | Corregido; el JSON histórico 2x-6x es de una configuración previa y debe regenerarse |
| 〃 | Escenarios 5d corrían con horizonte 10d; estrategias direccionales omitían fees | Corregido y reproducido; `tools/informe-escenarios.md` actualizado (CSV regenerado localmente, no versionado) |

## 5. Documento de conclusiones (y su cadena de validez)

1. `REVISION-EXPERTA.md` — cronología completa: hallazgos, reparaciones, validación
   invalidada, medición final de la década, matriz de sensibilidad e **hipótesis
   pre-registrada** (7d + tope 2×; protocolo 6 semanas, criterio declarado por adelantado).
2. `tools/informe-escenarios.md` — 500 entradas × 16 escenarios: 1 candidato
   exploratorio (contra7d-S-7d; no operable), 15 sin resultado positivo en holdout.
3. `tools/autopsia-perdidas.md` — causas de las pérdidas agrupadas por contexto y
   contrafactuales (todos los filtros mejoran; ninguno cruza a positivo).
4. `tools/autopsia-neutral.md` — lo mismo, dedicado a los grids neutrales.
5. `tools/perfiles-contextuales.md` — minería contextual multi-moneda, funding y sensibilidad
   intravela/comisiones; cero perfiles pasan el filtro de cola exploratorio.

**Veredicto vigente**: no hay evidencia robusta de ventaja neta ni perfil nuevo que
recomendar; la sensibilidad OHLC domina algunos resultados. Mantener el bloqueo operativo
y continuar únicamente con el protocolo prospectivo pre-registrado en papel.

## 6. Estado del diario (paper trading)

- `estado/operaciones.json` + `estado/cerradas.csv` — el diario local. Última pasada: 17-12.
- Ejecutar: `powershell -File tools/diario-local.ps1` (corre la pasada y publica).
- El workflow de Actions existe como respaldo, pero **Binance responde HTTP 451 a las IPs
  de los runners de GitHub** (comprobado el 17-12): el diario debe correr local.

## 7. Documentación para agentes, indicador TradingView y datasets

- **`docs/CALCULOS-V2.md`** — la documentación de cálculos: pipeline completo, fórmulas
  exactas de cada indicador (RSI, Bollinger %B, z-score, pendiente, BTC drawdown,
  ATR-ratio, funding) con su referencia validada, las reglas anti-lookahead, la métrica
  "sem-pond" (ponderación semanal con monedas por igual), por qué se hace así (las tres
  lecciones: lookahead, agregación, comparaciones múltiples) y el índice de datasets.
- **`docs/gridlab-v2.pine`** — indicador de TradingView (Pine v6, overlay en gráfico 1h):
  tabla de decisión con los contextos validados y trampas, niveles del grid de 2 días
  dibujados, caja del rango, fondo por veredicto, alertas, y el patrón no-repaint
  documentado (`expr[1]` + `lookahead_on` en todas las peticiones diarias). Autoexplicativo.
- **`docs/PREREGISTRO-WALKFORWARD.md`** — el protocolo que hace firme el verde, registrado
  el 19-12-2026 ANTES de cualquier operación: hipótesis v2 (grids largos 2d · 2x · contexto
  de moneda + aval OOS), config congelada, criterios de éxito/fallo declarados (6 semanas,
  ≥ 20 ops, media ≥ +0,50 USDT/op, peor > −55, cero liquidaciones) y la regla de archivo.
- **`tools/validar-protocolo.js`** — el verificador semanal del protocolo:
  `node tools/validar-protocolo.js` → EN CURSO / CUMPLIDO / FALLIDO con el detalle.
- **El diario corre ahora el perfil del protocolo**: `config.json` congelado con
  `horizonteDias: 2` · `rangoMetodo: distribucion` · `contextoV2` · `avalOOS` — lo que
  abre el diario en papel ES lo que el escáner marca en verde. Un solo criterio, de la
  web al diario al verificador.
- **Datasets publicados en el repo** (`tools/`): `mineria-v2.csv` (253.910 operaciones con
  features v2, ~65 MB), `mineria-filas.csv`, `mineria-filas-corregida.csv`,
  `escenarios-filas.csv`, `cache-decada.json` (velas 2019-2026 de los 10 activos) y los
  perfiles del revisor. Solo los cachés de velas crudas por moneda quedan locales
  (regenerables con `node tools/miner-descarga.js`).
- **`tools/check-globals.js`** — guardia anti-errores: carga los 8 módulos de la web en un
  sandbox con registro de identificadores huérfanos y hace smoke de `INDV2.compute`.
  `node tools/check-globals.js` → debe terminar en verde.
- **La regla del proyecto tras el fallo `sma20rel`**: cualquier cambio en la web pasa por
  `node tools/check-globals.js` antes de confirmarse.
