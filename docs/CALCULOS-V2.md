# Documentación de cálculos v2 — para cualquier agente/revisor

> Este documento explica **cómo** se calcula cada cosa del proyecto Grid Lab, **por qué**
> se hace así, y **dónde** se reproduce. Complementa a `CHECKLIST-REVISION.md` (índice de
> pruebas) y `REVISION-EXPERTA.md` (cronología de hallazgos). Estado: 19-12-2026.

## 0. Resumen en tres frases

1. La familia de estrategia con expectativa **positiva validada en dos mitades
   independientes** (descubrimiento 2024→2026-05 y validación 2026-06→2026-12) es
   **grid largo (2x, orden inicial sí) con horizontes de 1-5 días y margen mínimo viable**:
   descubrimiento +1,7/+1,8 % sem-pond sobre margen, validación +0,4/+0,9 %.
2. La variante con mejor resultado es el **grid cubierto con BTC** (corto de BTC de
   notional ≈ β×margen): descubrimiento +3,56 %, validación +0,90 % — elimina por
   construcción la causa nº1 de pérdidas (deriva adversa del subyacente).
3. Los **contextos de entrada validados** (en ambas mitades) son: moneda sobreextendida
   (Bollinger %B > 0,8 · RSI-14 > 70 · z-score > 2), **BTC en drawdown ≥ 20 %** y
   compresión de volatilidad (ancho Bollinger < 10 %). Las **trampas** validadas como
   perdedoras: ATR > 1,5× media y comprar desplomes fuertes (ret 24h ≤ −2 %).

## 1. Cadena de cálculo (pipeline)

```
Binance /fapi/v1/klines (1h, con volumen)          [API pública]
  └─ tools/miner-descarga.js → tools/cache-v3/*.json   (caché local, ~2,3M velas)
      └─ tools/bateria-v2.js → tools/mineria-v2.csv     (253.910 operaciones)
          ├─ 39 monedas ≥ 2 años del top 100 (por volumen 24h)
          ├─ entradas cada 18 días × horas 00/08/16 UTC
          └─ ~42 escenarios por entrada (batería v2, ver §3)
              └─ tools/analisis-v2.js → tools/informe-v2.md
                  └─ análisis por cubetas: descubrimiento vs validación
                      └─ tools/analisis-v2.js mineria-v2.csv grid-l (filtro de familia)
                          → tools/informe-v2-gridl.md   (los hallazgos positivos)
                              └─ js/indicadores-v2.js (misma fórmula, en la web)
                                  └─ escáner + veredicto "Hoy" + docs/gridlab-v2.pine (TradingView)
```

## 2. Reglas anti-lookahead (bloqueadas con tests)

- La **entrada ocurre en el OPEN de la vela i0**; toda feature se calcula con velas de
  índice **< i0** (cerradas). En el módulo web, los indicadores diarios usan el último
  día COMPLETADO (`dias = floor(len/24) − 1`).
- En Pine, todas las peticiones diarias usan el patrón no-repaint:
  `request.security(syminfo.tickerid, "D", expr[1], lookahead = barmerge.lookahead_on)`
  → devuelven el valor del día anterior confirmado (igual que "velas cerradas").
- Test de regresión: «features del minero excluyen la vela que empieza al entrar».

## 3. Indicadores — fórmulas exactas (web = minero = Pine)

Base: cierres diarios `C[j]` = close de la vela 1h `(j×24+23)`; `P0` = open de la vela de entrada.

| Indicador | Fórmula | Referencia validada (DESC → VAL, sem-pond sobre margen) |
|---|---|---|
| RSI-14 | Wilder clásico sobre los últimos 14 cierres diarios | RSI > 70: +10,73 → **+13,16** |
| Bollinger %B | `(P0 − (SMA20 − 2σ20)) / (SMA20 + 2σ20 − SMA20 + 2σ20)` — bandas 20d, 2σ | %B > 0,8: +10,82 → **+11,35** |
| Ancho Bollinger | `(SMA20+2σ − SMA20+2σ... ) / SMA20 × 100` | < 10 %: +3,90 → **+9,31** |
| z-score | `(P0 − SMA20) / ATR14_diario(abs)` | > 2: +10,60 → +7,28 |
| Pendiente SMA-20 | `(SMA20_hoy / SMA20_hace_5d − 1) × 100` | (no discriminó) |
| BTC drawdown 30d | `(BTC_cierre / BTC_máx_cierre_30d − 1) × 100` | ≤ −20 %: +15,25 → **+9,55** |
| ATR-ratio horario | `ATR14(1h) / media(ATR14) de las últimas 720 velas` | > 1,5 = TRAMPA (murió: −3,69) |
| ret 24h | `close_now / close_hace_24h − 1` | ≤ −2 % = TRAMPA (murió: −1,47) |
| Funding | última tasa ≤ entrada (× 100 para %) | (no discriminó en la minería) |
| Correlación 30d | Pearson de retornos log diarios moneda-BTC | (no discriminó) |
| RVOL | volumen de la última hora cerrada / media de las 480 anteriores | (no discriminó) |

Fuente numérica: `tools/informe-v2-gridl.md` (generado por `tools/analisis-v2.js
mineria-v2.csv grid-l` sobre 60.144 operaciones de la familia grid-l: 50.064 descubrimiento,
10.080 validación; 1.480 semanas descubrimiento, 170 validación).

**Métrica de las medias**: "sem-pond" = por cada semana, sumar el PnL de todas las
operaciones de la semana y dividirlo por el número de MONEDAS distintas de esa semana
(las monedas pesan igual), y promediar ese valor semanal. PnL expresado en **% del
margen** para grids (margen = mínimo viable) y en **% del notional** para direccionales.
p10 = percentil 10 de las medias semanales; "peor" = la peor semana.

## 4. Parámetros del grid recomendado (la "tarjeta" de la web y el Pine)

- **Modo**: largo · **Orden inicial: sí** (la posición inicial es la mitad direccional del bot).
- **Horizonte: 2 días** (variantes 1d y 5d también validadas; 2d = mejor equilibrio).
- **Rango**: `lo = P0 × (1 + p10(2d))`, `hi = P0 × (1 + p90(2d))` donde `p10/p90(2d)` =
  percentiles 10/90 de los movimientos de 2 días (mín y máx) de los últimos 180 días.
- **N grids**: `round(0,6 × (hi − lo) / ATR14_horario)`, acotado 5-490.
- **Paso**: `(hi − lo) / N` — con ATR horario típico el paso sale ≈ 1,7× el ATR de 1h.
- **Margen**: `ceil(minNotional × 1,6 × (N+1) / 2 × 1,02)` (mínimo viable de Binance;
  minNotional = 5 USDT por nivel salvo pares especiales).
- **Apalancamiento 2x** (hipótesis congelada). **SL −50 % del margen** · **salida: 2 velas
  1h consecutivas fuera del rango**.
- **Cobertura opcional** (mejor resultado): corto en BTC de notional ≈ `β × margen × 2`
  con `β` = regresión 30d moneda-BTC. Aproximación de primer orden (el minero la simula
  restando `β × movimiento de BTC en la ventana`; ignora el funding del lado BTC).

## 5. Por qué se calcula así (las tres lecciones del proyecto)

1. **Sin lookahead en todo** — el minero original podía usar la vela de entrada en sus
   features y eso fabricó el candidato "BTC 30d > +10 %" que murió al corregirlo
   (−6,16 % sem-pond). Bloqueado con test.
2. **Ponderación semanal con monedas por igual** — el promedio por símbolo-día esconde
   el riesgo de episodio: una semana catastrófica en una moneda líquida no es
   intercambiable por varias semanas buenas en monedas menores.
3. **Comparaciones múltiples** — con ~13.122 perfiles probados sobre el mismo histórico,
   cientos son positivos por azar. Por eso: (a) split descubrimiento/validación,
   (b) filtro de colas (p10 > 0 y peor semana > −20 % en ambas mitades — dejó **cero**
   perfiles), (c) toda promoción exige **protocolo walk-forward pre-registrado**.

## 6. Datasets publicados (raíz de `tools/`)

| Dataset | Contenido | Tamaño |
|---|---|---|
| `mineria-v2.csv` | 253.910 operaciones (features v2 + resultado de 42 escenarios) — el dataset de los hallazgos v2 | ~65 MB |
| `mineria-filas.csv` | 201.576 operaciones de la minería anterior (contexto BTC/RSI/ATR, sin funding) | ~22 MB |
| `mineria-filas-corregida.csv` | la misma tras corregir el lookahead de features (la que usó el revisor) | ~30 MB |
| `escenarios-filas.csv` | 4.264 resultados de las 500 entradas × 16 escenarios | ~0,5 MB |
| `cache-decada.json` | velas 1h 2019-2026 de los 10 activos del diario (dataset de la validación por década) | ~39 MB |
| `perfiles-*.json` | barridos de perfiles contextuales del revisor | ~80 KB c/u |

Los cachés de velas crudas por moneda (`cache-larga/`, `cache-v3/`) NO se publican:
regenerables con `node tools/miner-descarga.js` (y son redundantes: el dataset resultado
es el CSV). Si el revisor necesita las velas crudas, el comando las reconstruye.

## 7. Veredictos vigentes (no se negocian)

- **Dinero real: NO.** El estándar exige protocolo walk-forward pre-registrado en papel
  (6 semanas, ≥ 20 operaciones, media ≥ +0,50 USDT/op, peor op > −55 USDT).
- Los contextos v2 son **candidatos validados in-sample en dos mitades** — la validación
  fue parcialmente inspeccionada por pruebas anteriores; el holdout íntegro es el futuro.
- Cero liquidaciones en ~2.700 operaciones simuladas bajo el margen mínimo viable.
