# Minería de perfiles contextuales — informe de decisión

## Veredicto

**No se encontró un perfil contextual que pueda recomendarse para abrir bots nuevos.**
La búsqueda sí produce reglas históricas con medias positivas, pero ninguna pasa el
filtro de colas aplicado a los perfiles con soporte, el supuesto perfil BTC alcista pierde
en discovery al ponderar por semana y la validación disponible contiene solo siete semanas.
Además, cambiar la trayectoria intravela altera el PnL agregado en más de 130.000 USDT.

La web y el diario deben seguir mostrando como máximo candidatos de investigación/paper.
No se añadieron monedas ni perfiles a `config.json` ni se promovió ningún resultado a
aval operativo.

## Qué estaba mal en la conclusión anterior

1. **Lookahead en indicadores del minero.** El retorno/SMA de BTC y el ATR podían incluir
   la vela que recién abría la operación. Se corrigió para usar únicamente velas cerradas
   antes de la entrada, con regresión en `tests/analizar.test.js`.
2. **El promedio por símbolo-día ocultaba el riesgo de episodio.** La regla que se había
   llamado candidata era BTC 30d > +10%, long, 10d, 2x y paso <1%. Sus medias no son
   estables al reagrupar las operaciones en semanas y ponderar por igual cada semana.
   En la regeneración actual, incluso el promedio por símbolo-día de discovery es
   negativo; el promedio semanal es mucho peor y su peor semana pierde cerca del 80%.
3. **Comparaciones múltiples y dependencia.** Se probaron miles de perfiles sobre los
   mismos activos y fechas. Que cientos o miles resulten positivos en ambos splits no es
   validación independiente: monedas, días, horarios y variantes de estrategia están
   correlacionados, y el periodo llamado validation ya fue inspeccionado repetidamente.
4. **La simulación OHLC dependía de una ruta arbitraria.** Se añadieron escenarios
   high-first y low-first. La magnitud de la diferencia demuestra que el orden intravela
   no se puede tratar como un detalle inocuo.
5. **Funding se liquidaba tarde.** Antes se aplicaba después de procesar los fills de la
   vela y usando el cierre. Ahora se carga al comienzo de la vela, antes de sus fills, con
   la posición previa. Es lo apropiado para el minero horario; el open aproxima el mark
   price, y con velas más gruesas no se puede reconstruir la posición exacta al settlement.

## Datos y protocolo

- 201.576 simulaciones en 70 símbolos USDT, con datos locales del minero; 139.920 en
  discovery (antes de `2026-06-01`) y 61.656 en validation (desde esa fecha). El pool
  incluye algunos mercados tokenizados de acciones/commodities; no extrapolar a símbolos
  fuera de esta muestra. Las velas cubren aproximadamente `2024-05-22` a `2026-12-06`.
- Features de contexto disponibles antes de abrir: retorno BTC 7d/30d y SMA-50, RSI-14,
  ATR relativo, probabilidad histórica de que el rango se mantenga y hora UTC.
- Se probaron interacciones de 1–3 features con modo, apalancamiento, horizonte y paso.
  La búsqueda hace 63 combinaciones de features; no son 63 experimentos independientes.
- Para métricas de perfil, PnL neto se divide por margen estimado
  `ceil(5 × 1,6 × (grids + 1) / leverage × 1,02)`. Es una normalización exploratoria,
  no un modelo de margen de cartera.
- Discovery/validation se agrupan por semana y se ponderan monedas por igual. El split
  de validation ya fue consultado durante el desarrollo y **no es un holdout intacto**.

## Resultados agregados de escenarios

Mismas 201.576 filas y comisiones indicadas; no se incluye slippage ni impacto de libro.

| Supuesto de trayectoria | Maker / taker | PnL total | Media por simulación | Acierto |
|---|---:|---:|---:|---:|
| Direccional original | 0,018% / 0,045% | −223.628,50 USDT | −1,1094 USDT | 59,06% |
| High-first en cada vela | 0,018% / 0,045% | −88.679,40 USDT | −0,4399 USDT | 61,96% |
| Low-first en cada vela | 0,018% / 0,045% | −90.673,59 USDT | −0,4498 USDT | 62,06% |
| Direccional, comisiones ×2 | 0,036% / 0,090% | −248.548,38 USDT | −1,2330 USDT | 58,31% |

High-first y low-first son **sensibilidades**, no límites matemáticos del PnL real. Los
tres escenarios con comisiones base siguen negativos en agregado; duplicar comisiones lo
empeora. El acierto superior al 50% no compensa la distribución de pérdidas. No se debe
seleccionar el modo de trayectoria que dé el mejor backtest.

En la ruta direccional, el PnL sin funding simulado fue −222.291,37 USDT; con funding,
−223.628,50 USDT. La diferencia es −1.337,13 USDT. La suma registrada de pagos netos fue
1.143,77 USDT: no coincide exactamente porque funding también puede cambiar cuándo se
dispara un SL o una salida. En 64 filas la diferencia contra el contrafactual sin funding
no se explica solo restando el pago registrado. El PnL sin funding de la regeneración
coincide fila por fila con el CSV previo, por lo que la diferencia no proviene de cambiar
el motor de fills.

## Reevaluación del candidato BTC > +10%

Regla: BTC 30d > +10%, long, 10d, 2x, paso <1%. Retorno neto / margen estimado. La tabla
se calcula como promedio de símbolo-semana, luego promedio de monedas por semana.

| Trayectoria / coste | Discovery: semanas, media, p10, peor | Validation: semanas, media, p10, peor |
|---|---|---|
| Direccional, base | 20; −6,16%; −47,93%; −80,37% | 7; +1,26%; −4,01%; −4,01% |
| High-first, base | 20; −5,67%; −47,84%; −80,18% | 7; +1,65%; −3,86%; −3,86% |
| Low-first, base | 20; −5,64%; −47,65%; −79,97% | 7; +1,63%; −3,74%; −3,74% |
| Direccional, comisiones ×2 | 20; −6,27%; −48,00%; −80,44% | 7; +1,14%; −4,11%; −4,11% |

El filtro de soporte de la búsqueda exige al menos ocho semanas de validation; esta regla
solo tiene siete. En la ruta direccional hay 234 símbolo-días en discovery y 115 en
validation, repartidos entre 41 símbolos; cada símbolo aporta 1–6 días de validation
(8 símbolos aportan 1 día, 14 aportan 2, 5 aportan 3, 10 aportan 4 y 4 aportan 6).
Su promedio por símbolo-día también es negativo en discovery (−3,49%) y
positivo solo de forma descriptiva en validation (+1,05%), con p10 de −11,89% y −7,04%,
respectivamente. Ninguna de estas medias representa una probabilidad calibrada de éxito.

El antiguo resumen de +0,81% / +1,30% por símbolo-día no se reproduce con la generación
actual. En el CSV antiguo sin la corrección del contexto, el promedio semanal de discovery
ya era −4,04%; con las features corregidas, funding y agrupación uniforme por semana cae
a −6,16%. No es un perfil de éxito.

## Búsqueda amplia y activos

Se probaron 13.122 perfiles agrupados con soporte mínimo en el pool direccional; 1.976
tuvieron media positiva en ambos splits. Por símbolo, 12.432 combinaciones tuvieron
soporte; las medias positivas en ambos fueron 2.422 en direccional, 4.593 en high-first,
4.488 en low-first y 2.169 con comisiones ×2. Esos conteos son el resultado de muchas
comparaciones, no una lista de recomendaciones.

La cantidad de perfiles positivos también depende del supuesto intravela: 4.316 en
high-first, 4.167 en low-first y 1.744 con comisiones ×2. Esa variación con los mismos
precios OHLC es otra señal de fragilidad.

Filtro exploratorio de cola para perfiles pool con soporte (mínimo 20 semanas discovery,
8 validation y 10 activos en cada split): exigir p10 > 0% y peor semana > −20% en ambos
splits. **Resultado: cero perfiles** en direccional, high-first, low-first y comisiones
duplicadas. El filtro no convierte el resto en estrategias válidas; solo descarta reglas
con colas incompatibles con ese umbral.

Por símbolo, con soporte de al menos 15 semanas discovery y 8 validation, la ruta
direccional dejó 1.032 combinaciones en 37 monedas, de las cuales 192 dieron medias
positivas en ambos splits; con high-first fueron 395 y con low-first 386. La variación
de estas cifras y la selección entre miles de reglas impiden aprobar una moneda mirando
solo su mejor resultado histórico.

## Reproducción

Requiere `tools/cache-larga/` y `tools/cache-funding/` locales; si faltan, se descargan
datos públicos con `node tools/miner-descarga.js` y la API de Binance.

```sh
node tools/miner50k.js
node tools/buscar-perfiles-contextuales.js tools/mineria-filas-corregida.csv tools/perfiles-barrido.json
node tools/perfiles-por-moneda.js tools/mineria-filas-corregida.csv

node tools/miner50k.js tools/mineria-path-high.csv 0.00018 0.00045 high-first
node tools/miner50k.js tools/mineria-path-low.csv 0.00018 0.00045 low-first
node tools/miner50k.js tools/mineria-fees-2x.csv 0.00036 0.0009 directional

node tools/buscar-perfiles-contextuales.js tools/mineria-path-high.csv tools/perfiles-path-high.json
node tools/buscar-perfiles-contextuales.js tools/mineria-path-low.csv tools/perfiles-path-low.json
node tools/buscar-perfiles-contextuales.js tools/mineria-fees-2x.csv tools/perfiles-fees-2x.json
```

La firma es `miner50k.js [salida.csv] [makerFee] [takerFee] [directional|high-first|low-first]`.
Todos los CSV y JSON de minería son locales e ignorados por Git. Los informes se regeneran
con `buscar-perfiles-contextuales.js` pasando el CSV y la ruta de salida.

## Decisión para el recomendador

No añadir ninguna moneda ni regla de esta minería a `avalOOS`. Mantener el bloqueo de la
web para símbolos sin aval fuera de muestra aprobado; «Sugerencia» puede producir un
candidato de investigación, no autorizar la apertura de bots. La hipótesis solo debe
volver a evaluarse con parámetros congelados en paper trading prospectivo, incluyendo
funding y costes, sin usar el periodo de validation para elegir otra regla.

Limitaciones restantes: trayectoria intravela y fills maker inferidos desde OHLC horario,
mark price aproximado por el open de la vela, slippage/spread no modelados, liquidez y
exposición de cartera no modeladas. No hay evidencia aquí para afirmar que el éxito será
porcentualmente rentable en el futuro.
