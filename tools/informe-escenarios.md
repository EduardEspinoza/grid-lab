# Informe de escenarios — 500 entradas aleatorias de la década

Entradas: 2492 en descubrimiento (< 2025-12-01) y 1772 en validación (≥), sobre 30 monedas con ≥ 2 años de historial.
Batería: 6 variantes de grid (5d/10d × long/short/neutro) y 10 estrategias direccionales con cierre en 24h/48h/72h/7d — incluidas las contrarias al movimiento. PnL expresado en **% del notional desplegado**, neto de las comisiones taker de entrada y salida; sin funding ni slippage (sesgo optimista).

## 1. Cada estrategia, sin condiciones

| Estrategia | DESC ops | DESC media/op | DESC acierto | VAL ops | VAL media/op | VAL acierto | Sobrevive |
|---|---|---|---|---|---|---|---|
| grid-L-5d | 292 | -0.54% | 53% | 208 | -0.30% | 56% | ✗ |
| grid-S-5d | 292 | -0.12% | 62% | 208 | -0.28% | 64% | ✗ |
| grid-N-5d | 292 | -0.12% | 62% | 208 | -0.26% | 63% | ✗ |
| grid-L-10d | 292 | -0.25% | 58% | 208 | -0.56% | 52% | ✗ |
| grid-S-10d | 292 | -0.50% | 62% | 208 | -0.64% | 63% | ✗ |
| grid-N-10d | 292 | -0.11% | 65% | 208 | -0.55% | 56% | ✗ |
| momento-S-24h | 83 | -0.40% | 42% | 64 | -0.32% | 50% | ✗ |
| contra-L-48h | 83 | +0.67% | 49% | 64 | -0.35% | 42% | ✗ |
| momento-L-24h | 76 | -0.25% | 39% | 51 | +0.49% | 43% | ✗ |
| momento-S-72h | 93 | -1.63% | 34% | 72 | +0.45% | 51% | ✗ |
| contra-S-48h | 76 | -0.92% | 37% | 51 | +0.13% | 51% | ✗ |
| contra7d-L-7d | 93 | -0.83% | 39% | 72 | -0.16% | 38% | ✗ |
| rsi-L-48h | 33 | +4.44% | 70% | 35 | -0.48% | 43% | ✗ |
| momento-L-72h | 81 | -1.23% | 25% | 50 | +0.76% | 34% | ✗ |
| contra7d-S-7d | 81 | +1.29% | 44% | 50 | +1.90% | 54% | ✔ |
| rsi-S-48h | 41 | -1.08% | 32% | 15 | +2.78% | 73% | ✗ |

## 2. La mejor estrategia por estado de mercado

La mejor de descubrimiento y lo que hizo en validación. Las etiquetas positivas solo identifican candidatas para una prueba walk-forward pre-registrada; no autorizan operar.

| Estado (tendencia 7d · BTC/SMA50) | Mejor en DESC | DESC ops | DESC media | DESC acierto | Misma estrategia en VAL | VAL media | VAL acierto | Veredicto |
|---|---|---|---|---|---|---|---|---|
| down · bajo | rsi-L-48h | 26 | +3.96% | 65% | 29 ops | -1.23% | 41% | ✗ no positiva / insuficiente |
| up · bajo | contra7d-S-7d | 16 | +2.67% | 56% | 15 ops | +3.42% | 60% | ✔ positiva (exploratoria) |
| up · sobre | momento-S-24h | 20 | +1.29% | 60% | 10 ops | -0.98% | 50% | ✗ no positiva / insuficiente |
| down · sobre | momento-L-24h | 16 | +2.09% | 50% | 8 ops | +0.90% | 50% | ✗ no positiva / insuficiente |
| flat · bajo | (ninguna estrategia con ≥15 ops: 81 ops totales) | — | — | — | — | — | — | — |
| flat · sobre | (ninguna estrategia con ≥15 ops: 107 ops totales) | — | — | — | — | — | — | — |

## 3. Lectura honesta

Estrategias que sobreviven sin condiciones (1 de 16): contra7d-S-7d (DESC +1.29% → VAL +1.90%).
Estas son las únicas candidatas a hipótesis walk-forward — y aun así deben pasar su protocolo pre-registrado en periodo nuevo antes de tocar dinero real.

Recordatorios de método: las etiquetas de estado se calculan con datos del momento de apertura (sin look-ahead); los resultados en validación usan el mismo motor corregido y auditado; y cualquier candidata que sobreviva sigue necesitando su protocolo pre-registrado antes de dinero real.