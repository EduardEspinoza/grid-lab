# Informe de escenarios — 500 entradas aleatorias de la década

Entradas: 2492 en descubrimiento (< 2025-12-01) y 1772 en validación (≥), sobre 30 monedas con ≥ 2 años de historial.
Batería: 6 variantes de grid (5d/10d × long/short/neutro) y 10 estrategias direccionales con cierre en 24h/48h/72h/7d — incluidas las contrarias al movimiento. PnL expresado en **% del notional desplegado** (comparable entre estrategias); sin funding ni slippage (sesgo levemente optimista, uniforme).

## 1. Cada estrategia, sin condiciones

| Estrategia | DESC ops | DESC media/op | DESC acierto | VAL ops | VAL media/op | VAL acierto | Sobrevive |
|---|---|---|---|---|---|---|---|
| grid-L-5d | 292 | -0.54% | 53% | 208 | -0.30% | 56% | ✗ |
| grid-S-5d | 292 | -0.12% | 62% | 208 | -0.28% | 64% | ✗ |
| grid-N-5d | 292 | -0.12% | 62% | 208 | -0.26% | 63% | ✗ |
| grid-L-10d | 292 | -0.25% | 58% | 208 | -0.56% | 52% | ✗ |
| grid-S-10d | 292 | -0.50% | 62% | 208 | -0.64% | 63% | ✗ |
| grid-N-10d | 292 | -0.11% | 65% | 208 | -0.55% | 56% | ✗ |
| momento-S-24h | 83 | -0.31% | 42% | 64 | -0.23% | 50% | ✗ |
| contra-L-48h | 83 | +0.76% | 49% | 64 | -0.26% | 42% | ✗ |
| momento-L-24h | 76 | -0.16% | 39% | 51 | +0.58% | 45% | ✗ |
| momento-S-72h | 93 | -1.54% | 35% | 72 | +0.54% | 51% | ✗ |
| contra-S-48h | 76 | -0.83% | 37% | 51 | +0.22% | 51% | ✗ |
| contra7d-L-7d | 93 | -0.74% | 41% | 72 | -0.07% | 38% | ✗ |
| rsi-L-48h | 33 | +4.53% | 70% | 35 | -0.39% | 43% | ✗ |
| momento-L-72h | 81 | -1.14% | 25% | 50 | +0.85% | 34% | ✗ |
| contra7d-S-7d | 81 | +1.38% | 46% | 50 | +1.99% | 54% | ✔ |
| rsi-S-48h | 41 | -0.99% | 32% | 15 | +2.87% | 73% | ✗ |

## 2. La mejor estrategia por estado de mercado

La mejor de descubrimiento y lo que hizo en validación. Un sí aquí es lo único que sería operable — con el aviso de que la elección fue a posteriori.

| Estado (tendencia 7d · BTC/SMA50) | Mejor en DESC | DESC ops | DESC media | DESC acierto | Misma estrategia en VAL | VAL media | VAL acierto | Veredicto |
|---|---|---|---|---|---|---|---|---|
| down · bajo | rsi-L-48h | 26 | +4.05% | 65% | 29 ops | -1.14% | 41% | ✗ no sobrevive |
| up · bajo | contra7d-S-7d | 16 | +2.76% | 56% | 15 ops | +3.51% | 60% | ✔ sobrevive |
| up · sobre | momento-S-24h | 20 | +1.38% | 60% | 10 ops | -0.89% | 50% | ✗ no sobrevive |
| down · sobre | momento-L-24h | 16 | +2.18% | 50% | 8 ops | +0.99% | 50% | ✗ no sobrevive |
| flat · bajo | (ninguna estrategia con ≥15 ops: 81 ops totales) | — | — | — | — | — | — | — |
| flat · sobre | (ninguna estrategia con ≥15 ops: 107 ops totales) | — | — | — | — | — | — | — |

## 3. Lectura honesta

Estrategias que sobreviven sin condiciones (1 de 16): contra7d-S-7d (DESC +1.38% → VAL +1.99%).
Estas son las únicas candidatas a hipótesis walk-forward — y aun así deben pasar su protocolo pre-registrado en periodo nuevo antes de tocar dinero real.

Recordatorios de método: las etiquetas de estado se calculan con datos del momento de apertura (sin look-ahead); los resultados en validación usan el mismo motor corregido y auditado; y cualquier candidata que sobreviva sigue necesitando su protocolo pre-registrado antes de dinero real.