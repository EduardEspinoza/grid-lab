# Grid Lab — documento de revisión para modelo experto

> **Propósito.** Este documento describe con fidelidad un proyecto real de laboratorio de
> trading de grids de futuros (Binance) y enumera las preocupaciones, vacíos y debilidades
> que su autor y su agente de desarrollo han identificado. Está pensado para ser leído por
> un modelo frontera experto en trading cuantitativo, gestión de riesgo y estadística
> aplicada, y para que emita recomendaciones concretas (sección de preguntas al final).
> No requiere acceso al repositorio: todo el contexto relevante está aquí.

---

## 1. Qué es el proyecto

**Grid Lab** es una herramienta de un solo archivo HTML (`index.html`, ~206 KB, 2.622 líneas,
sin dependencias ni build) que corre 100 % en el navegador y analiza, valida y simula
estrategias de **grid trading en perpetuos de Binance Futures**. Se complementa con:

- **`analizar.js`** (591 líneas, Node, sin dependencias): motor del "diario automático".
  Cada día a las 13:05 UTC (GitHub Actions), descarga velas de 1 h de 10 pares USDT
  (BTC, ETH, SOL, BNB, XRP, DOGE, ADA, LTC, LINK, AVAX), decide con los datos del
  propio día, abre operaciones de papel en un `estado/operaciones.json` y las cierra
  calculando P&L con velas reales. Escribe también `estado/cerradas.csv`.
- **`config.json`**: parámetros del perfil (activos, comisiones, MMR, notional mínimo,
  puertas de entrada, etc.), con la justificación de cada decisión en campos `_doc`.
- **`estado/*.json`**: resultados acumulados de los experimentos y del diario.

### La estrategia en una frase

Cuando un activo pasa una puerta de volatilidad (ATR14 > ATR medio de 30 días), se
proyecta su precio 7 días con un Monte Carlo bootstrap referenciado a BTC (beta de 45
días, 800 caminos), se define un rango [p10, p90] de la proyección, y se abre un grid
de N niveles (N auto según ATR) long/short/neutral según P(subida) ≥ 55 % / ≤ 45 %,
**con posición inicial al crear el grid**, margen = "mínimo viable" (notional mínimo
del exchange × factor 1,6 × (N+1) / apalancamiento), apalancamiento tope 2× (limitado
además por el precio de liquidación teórico), SL −50 % del margen, horizonte 7 días
y cierre si el precio sale del rango 2 h consecutivas.

### Puerta de entrada tardía (añadida recientemente)

No se abre si: ATR > 2× su media 30 días (espiga) o la tendencia de 7 días lleva más
de 7 días en marcha. Los umbrales se fijaron con un desglose empírico por "edad del
movimiento" y se ajustaron tras detectar que el umbral original (14 días) fallaba en
una ventana fuera de muestra.

---

## 2. Validación ya realizada (los números)

Todo se validó por **replay determinista**: se recorre el histórico día a día y cada día
solo se usan datos anteriores a ese día (sin lookahead). Cada operación guarda sus
parámetros de entrada y su "edad de movimiento".

| Experimento | Diseño | Resultado clave |
|---|---|---|
| Horizonte | 3/5/7/10/14/21 días × 2 periodos | 7 d como compromiso; 14 d mejor PnL bruto, 5 d mejor por día-op |
| Salidas | 5 variantes (rango inmediato, 2 h, 4 h, solo SL/horizonte, SL −25 %) | "Sin cierre por rango" mejor PnL (+390 vs +369) pero peor caso −55,6 vs −31,4; se eligió rango-2h |
| Apalancamiento | Tope 2×–6× × 3 periodos (1.039 ops en el mayor) | 0 liquidaciones siempre; PnL casi plano; se quedó 2× (margen mínimo viable) |
| Años | 12 ventanas aleatorias de 90 días, 2021-2026, semilla fija | Total +1.709,57 USDT, 1.199 ops, ~64,7 % acierto; 4 ventanas negativas (laterales) |
| Entradas tardías | Desglose por edad del movimiento + puerta | 2026-09: +319,66 → +306,77 con puerta (24 ops menos, mejor peor caso); 2025-03: +3,49 → +112,48; 2023-07: +35,60 → +72,37; 2024-04: +16,22 → +72,88 |
| Posición inicial | Con posición vs grid base cero vs auto por borde direccional | "Con posición" +811,05 vs "solo grid" +30,58 en agregado (5 ventanas); regla auto descartada por inestabilidad entre regímenes (+626) |

Diario real en marcha: el estado se acumula por commits de GitHub Actions.

---

## 3. Preocupaciones, vacíos y debilidades

### A. Metodología estadística

1. **Bootstrap i.i.d. de retornos**: la proyección remuestrea pares de retornos
   (activo, BTC) de 1 h como si fueran independientes. Rompe la autocorrelación y el
   clustering de volatilidad, y submuestrea las colas: los escenarios extremos
   (que son los que liquidan o disparan el SL) están infrarrepresentados. El rango
   [p10, p90] y la P(se mantiene) probablemente están mal calibrados en colas.
2. **Beta puntual sin incertidumbre**: la beta se estima por OLS en una ventana de 45
   días y se usa como constante. Su error de estimación no se propaga a la proyección;
   en regímenes de correlación cambiante la proyección referenciada a BTC puede
   fallar sistemáticamente.
3. **Selección condicional no modelada**: la puerta de volatilidad (ATR > media 30 d)
   dispara la entrada justo cuando el reciente histórico usado para la proyección es
   anómalamente volátil. La distribución condicional "post-señal" nunca se validó por
   separado; el experimento de entradas tardías fue una primera aproximación reactiva,
   no un análisis a priori.
4. **Data snooping**: horizonte, salidas, apalancamiento, puerta de tardía y posición
   inicial se eligieron probando variantes sobre el mismo conjunto de ventanas, sin
   corrección por múltiples pruebas. Los umbrales de la puerta de tardía además se
   reajustaron tras ver una segunda ventana (riesgo de refitting). Con 1.199
   operaciones en total, la ventaja estadística real es incierta.
5. **Ventanas solapadas**: las 12 ventanas de 90 días en 5 años se solapan parcialmente
   (p. ej. dos ventanas de dic-2025 a mar-2026), y 2021 solo está cubierto desde junio.
   El agregado de ventanas no son muestras independientes.
6. **Métricas insuficientes**: se optimiza por PnL bruto y % de acierto. No hay
   Sharpe/Sortino, ni drawdown máximo de la curva de capital, ni distribución de
   resultados por activo, ni normalización por capital en riesgo (el margen varía por
   operación: "mínimo viable"). Un PnL total positivo con peor caso −79,9 y capital
   pico ~3.500 no dice mucho sobre la calidad del riesgo.
7. **Modelo de fills optimista**: el simulador recorre el path intrabar OHLC y ejecuta
   cada nivel de grid exactamente al precio del nivel, con fee de maker y sin spread
   ni slippage. En gaps de más de un paso el orden de fills puede diferir de la
   realidad; en vida real la apertura de la posición inicial paga taker/spread.
8. **MMR fijo 0,5 %**: Binance usa brackets escalonados por notional; con el margen
   "mínimo viable" la posición puede estar en un bracket superior al asumido,
   acercando la liquidación real.
9. **Factor 1,6 del notional mínimo**: calibrado con 3 mediciones en un solo par
   (LTC). Un cambio unilateral de Binance en las reglas de notional invalidaría el
   margen mínimo calculado.
10. **Monte Carlo no cuantificado**: 800 caminos y semilla fija por (activo, día).
    El error de muestreo de las bandas p5–p95 no se reporta nunca; la reproducibilidad
    (semilla fija) también puede acoplar conclusiones a una semilla concreta.

### B. Riesgo de portafolio

11. **Correlación estructural no gestionada**: hasta 10 posiciones paralelas, todas
    proyectadas contra la misma BTC y con betas positivas. En un crash, todas las
    largas caen juntas (y el diario valida su favorabilidad con BTC). No hay límite
    de exposición agregada, ni VaR de portafolio, ni cobertura.
12. **Sin circuit breaker ni presupuesto global**: el cupo de 10 paralelas y el margen
    "mínimo viable" por operación son arbitrarios. No existe regla de parada por
    drawdown de la curva agregada, ni por racha de pérdidas, ni límite de capital
    total comprometido.
13. **Sin gestión post-apertura**: una operación abierta solo sale por rango (2 h),
    SL −50 % u horizonte. El régimen puede cambiar a mitad de vida (la puerta de
    tardía solo evalúa al abrir) y nadie recalibra el rango ni corta antes.
14. **SL −50 % puede quedarse corto**: con gaps fuera del rango el peor caso histórico
    ya fue −79,9 USDT (~44 % del margen medio); el SL por cierre de vela no protege
    intra-vela y la liquidación teórica solo está acotada por el modelo.

### C. Infraestructura y calidad de software

15. **GitHub Actions como única fuente de verdad**: sin reintentos ni alertas si el
    run falla o la API devuelve datos incompletos (el día se pierde silenciosamente);
    el estado vive en el repo, editable a mano, sin respaldo ni checksum.
16. **Cero tests**: ni unitarios ni de regresión. Los experimentos estadísticos no son
    tests: un refactor de `simulate()` o `recommend()` podría cambiar resultados
    numéricos sin que nada lo detecte. `analizar.js` e `index.html` duplican lógica
    (motor de proyección/simulación en dos sitios) que puede divergir.
17. **Monolito de 206 KB en el hilo principal**: ~109.500 simulaciones acumuladas
    corren en el hilo de UI del navegador, sin web workers; la herramienta es difícil
    de auditar y mantener.
18. **Caché en localStorage**: invalidación por versión con recarga; bloqueado en
    `file://` en algunos navegadores; el escáner de top 100 descarga decenas de
    series desde el cliente (rate limits de Binance no gestionados).
19. **El diario mezcla regímenes de estrategia**: al cambiar `config.json` (ya ha
    pasado con la puerta de tardía), la curva histórica combina operaciones con
    reglas distintas; no hay versionado de estrategia por periodo ni marcado de
    "corte de régimen" en la serie.

### D. Estrategia y microestructura

20. **Rango estático calculado en t0**: el [p10, p90] de la proyección no se recalibra
    nunca durante la vida de la operación, y la salida por "2 h fuera del rango" usa
    ese rango fijo. La probabilidad de salir del rango por diseño es ~20 %: la
    estrategia renuncia a un quinto de los escenarios de forma sistemática.
21. **Selección de activos in-sample**: los 10 activos de `config.json` son los mismos
    con los que se validó todo. El escáner de top 100 por volumen no tiene ninguna
    validación; extender el perfil a activos nuevos no está probado.
22. **Funding ignorado en la decisión**: se paga/cobra en la simulación pero no entra
    en ninguna puerta (un funding extremo debería quizá frenar largos caros).
23. **Decisiones a hora fija sin control de calidad del dato**: la pasada diaria usa la
    vela en curso (posiblemente incompleta) y no hay re-chequeo intradía; tampoco se
    verifica la frescura/coherencia de las series antes de decidir.

### E. Producto y paso a real

24. **Gap paper→real sin medir**: fees VIP vs estándar, slippage real de apertura,
    fees del propio grid bot de Binance (que difieren del modelado), latencia entre la
    decisión y la creación real del bot. Nada de esto está cuantificado.
25. **El semáforo transmite más certeza de la que hay**: el veredicto 🟢 ABRIR no
    comunica la incertidumbre estadística real (data snooping, muestra pequeña,
    regímenes no cubiertos). Falta una capa de "confianza calibrada" honesta.
26. **Documentación de decisiones dispersa**: bien intencionada (`_doc` en config,
    README), pero sin changelog formal de la estrategia ni registro de qué versión del
    perfil produjo cada tramo del histórico.

---

## 4. Preguntas concretas para el experto

1. Dado el historial de decisiones tomadas sobre ~12 ventanas solapadas y ~1.200
   operaciones, ¿cómo estimarías la ventaja real de la estrategia tras descontar data
   snooping (deflated Sharpe, White's reality check, walk-forward puro)? ¿Qué protocolo
   de validación mínima recomendarías antes de confiar en el perfil actual?
2. ¿Qué cambio sencillo (sin dependencias, un solo archivo) mejoraría más la
   robustez de la proyección: block bootstrap (p. ej. bloques de 24 h), modelo
   GARCH/EWMA de volatilidad, t-Student para colas, o propagar la incertidumbre de la
   beta? ¿En qué orden y cómo validarías la mejora sin más snooping?
3. ¿Es defendible la política de riesgo actual (margen mínimo viable por operación,
   apalancamiento tope 2×, SL −50 % del margen, 10 posiciones paralelas, sin circuit
   breaker)? ¿Qué presupuesto de capital por operación y qué reglas de parada de
   portafolio recomendarías, y cómo calibrarlas con estos datos?
4. ¿Qué métricas añadirías al reporting (Sortino, Calmar, maxDD de la curva, VaR/ES de
   portafolio con la matriz de correlaciones implícita) y qué umbrales de aceptación
   propondrías para seguir operando o para parar?
5. La puerta de entradas tardías (ATR > 2× media, tendencia > 7 días) se fijó con 2
   ventanas y reajustada tras la segunda. ¿Cómo la reformularías de forma que sea
   robusta (p. ej. regime detection, z-score de volatilidad, duración esperada del
   régimen) y cómo la validarías sin refitting?
6. El experimento mostró que "grid con posición inicial" domina a "grid base cero" en
   agregado, pero que la señal que separa cuándo usar cada uno no es estable entre
   regímenes. ¿Hay una variable de régimen razonable (tendencia vs lateral) que sí
   decida esto, o la respuesta correcta es "siempre posición" y punto?
7. Para el salto paper→real: ¿qué protocolo (capital, duración, métricas de
   divergencia paper vs real, condiciones de parada) recomendarías, y qué señales del
   paper-trading actual justificarían NO pasar a real?
8. Sobre infraestructura: ¿qué mínimos de robustez exigirías a un circuito así
   (reintentos, alertas, checksums de estado, tests de regresión numérica del motor,
   workers) para considerarlo digno de confianza antes de arriesgar dinero real?

---

## 5. Datos clave para razonar (resumen)

- Comisiones usadas: maker 0,018 % / taker 0,045 %; MMR 0,5 %; funding real de la API.
- Margen por operación: mínimo viable (típicamente 80–300 USDT; media ~175).
- Capital pico observado: ~2.900–3.700 USDT (10 ops paralelas).
- Resultado 12 ventanas (perfil sin puerta de tardía): +1.709,57 / 1.199 ops / 64,7 %
  acierto; peor operación −79,9.
- Con puerta de tardía (4 ventanas comparadas): +375 → +564 agregado.
- Rendimiento por ventana muy desigual: las 4 ventanas negativas corresponden a
  mercados laterales/choppy; ninguna liquidación en ninguna prueba.
- Distribución de cierres (ventana 2026-09): mayormente "horizonte" (~85 %), resto
  salida por rango arriba/abajo; SL casi nunca (1 en 1.039 ops en el periodo mayor).

---

## 6. Hallazgos de auditoría interna — 2026-12-17

> Esta sección registra resultados de una lectura inicial del repositorio. Se hizo sin
> ejecutar el motor, sin descargar datos y sin modificar valores de estrategia. Las
> cifras existentes se tratan como evidencia preliminar, no como resultados validados.

### Hallazgos críticos

1. **Contradicción de “posición inicial” en el operador.** `config.json` define
   `posInicial: "si"`, y el motor del diario abre `base` con posición inicial para modo
   largo/corto. Sin embargo, la vista de Operar ahora imprime “Orden inicial: no” en
   todas las recomendaciones. Esto puede llevar a que el usuario cree que está ejecutando
   un grid sin exposición inicial mientras el motor/diario usa exposición inicial. Es
   un bloqueo antes de operar con dinero real: la operación mostrada debe coincidir con
   la operación ejecutada y registrada.

2. **MMR distinto entre diario y interfaz.** `config.json` declara MMR 0,5 %, y el
   diario lo usa como `0,005`. Los campos MMR del simulador HTML arrancan en 1 % y varias
   rutas de laboratorio fijan 1 %. Por tanto, el mismo perfil no tiene el mismo MMR en
   todas las superficies. Antes de comparar o recomendar, el valor activo debería venir
   de una fuente única y coincidir con el bracket real de Binance.

3. **El motor HTML no modela todas las variantes de posición inicial.** En `js/motor.js`,
   el cálculo de `base` siempre abre posición inicial según el modo. `analizar.js` sí
   acepta `inicialPos: "no"` y calcula una simulación base cero. Esto rompe la garantía
   de que las pruebas con posición/no posición sean la misma implementación. La revisión
   debe compararlas con una única función paramétrica antes de aceptar el resultado
   +811 vs +30 como válido.

### Hallazgos altos

4. **Ausencia de cobertura repetible de la implementación.** Solo existe una función
   interactiva de pruebas de control dentro de `js/motor.js`; no se encontró test runner,
   suite de regresión automatizada ni test del motor Node. No hay una comprobación que
   impida que una refactorización cambie el P&L, los fills o las liquidaciones sin
   detectarlo.

5. **El workflow diario tiene un punto único de fallo sin recuperación.** GitHub Actions
   ejecuta una sola pasada de `node analizar.js` y luego hace commit. No hay reintentos,
   validación de schema, alerta si la API falla, comprobación de velas incompletas o
   checksum previo al reemplazo de `operaciones.json`. Una vela diaria perdida o un API
   parcial puede quedar registrado como estado real silenciosamente.

6. **No existe una definición única del perfil aplicado.** `config.json`, los valores por
   defecto de HTML y funciones de laboratorio contienen parámetros duplicados. Esto afecta
   MMR, comisiones, sizing y posición inicial. Antes de dinero real, debería existir una
   versión de estrategia declarativa por operación y una suite que compare diario, HTML y
   laboratorio bajo los mismos parámetros.

### Hallazgos estadísticos pendientes de refutación

7. **La ventana de estudio y el agregado no son independientes.** Las ventanas aleatorias
   pueden solaparse y sumar operaciones relacionadas por activos y fechas. El P&L agregado
   debe tratarse como resultado descríptivo por ventanas, no como una prueba de selección
   independiente ni como base para errores estadísticos estándar.

8. **La calibración puede estar inflada por múltiples pruebas.** Horizonte, salida,
   apalancamiento, posición inicial y puerta tardía se han probado sobre los mismos
   recorridos y activos. La ventaja neta de 2026-12-15 no puede considerarse una tasa
   fuera de muestra hasta congelar configuración y probar periodos nuevos o un esquema
   walk-forward con conteo explícito de todos los comparadores.

9. **Los resultados de entradas tardías necesitan un holdout.** Los umbrales 2× ATR y
   tendencia mayor de 7 días se derivaron y reajustaron usando windows históricas. Las
   mejoras observadas son plausibles pero no prueban que el filtro generalice. La primera
   prueba válida debe fijar los umbrales en un periodo previo y medirlos en periodos
   posteriores no usados.

10. **El cálculo de MDD/capital todavía es insuficiente para decidir tamaño real.** La
    curva diaria usa el capital máximo de márgenes abiertos, pero no contiene una curva
    de patrimonio con P&L realizado + flotante ni un MDD sobre esa curva. La métrica
    presentada no es suficiente para fijar tamaño global ni circuit breakers.

### Reparaciones aplicadas — 2026-12-17

- La vista operativa ahora carga `config.json` y muestra el modo real de posición inicial;
  `si`, `no` y `auto` tienen texto distinto.
- MMR de HTML y laboratorio quedó alineado con `config.json` en 0,5 %.
- El motor acepta explícitamente `inicialPos: "si" | "no"` y tiene una regresión de
  comparación base vs posición inicial.
- El diario tiene reintentos HTTP, validación básica de estado y escritura atómica.
- GitHub Actions ejecuta pruebas antes de cada pasada diaria y reintenta el análisis.

Estas reparaciones resuelven contradicciones operativas y fallos de robustez locales.
No resuelven por sí mismas la validez estadística, que sigue pendiente de holdout, ni
prueban que la microestructura real coincida con el simulador.

### Validación por década (PRIMERA, INVALIDADA) — 2026-12-17

⚠️ **Esta medición quedó invalidada esa misma noche** y se conserva solo como registro
de por qué se llegó a creer en una ventaja: corrió con el motor con bug (horizonte que
cerraba al día ~5,6 y reciclaba operaciones) y con los 10 activos, incluidos los sin aval.
Su +3.420,38 / 2.517 ops proviene de esos dos artefactos, no de una ventaja real.

`node analizar.js --validar-decada=10:BLOQUE` (bloques 0-2, semillas fijas): 30 ventanas
aleatorias de 90 días sobre todo el histórico de perps (2019-10 → 2026-12, ~594k velas de
10 activos), con el perfil congelado (puerta de tardía y posición inicial incluidas).
Resultado global: +3.420,38 USDT en 2.517 operaciones, ~61% de acierto, 0 liquidaciones,
16/30 ventanas en positivo (peor operación −165,3; peor ventana −170,8).

Clasificación re-calibrada por escenario (crash = DD BTC ≤ −30%, oso = retorno ≤ −15%,
alcista = ≥ +30%, resto lateral): los beneficios se concentran en las 12 ventanas
alcistas (+3.980, 62% acierto) y hay fuga moderada en 9 laterales (−228) y 8 crashes
(−293, concentrada en abril-mayo 2021). Las 18 ventanas FRESCAS (que no solapan con
ningún periodo usado en el ajuste) suman +3.174 con 62% de acierto; las 12 que
solapan con periodos de ajuste quedan en +246 con ~60%. **Lectura invalidada**: la
"ventaja concentrada en tendencias" era artefacto del bug y del volumen sin aval.

### Medición de la década con la estrategia final congelada — 2026-12-17 (noche)

Motor corregido (horizonte a 7 días completos, taker de cierre) + criterio estricto
(soloValidados + avalOOS + diasEstables: 2 + apalancamiento por confianza): 30 ventanas
aleatorias de 90 días, 2019-10 → 2026-12.

**Resultado exacto (del JSON, reconciliado): −330,04 USDT en 512 operaciones (~−0,64/op),
54,9% de acierto, 0 liquidaciones, 15/30 ventanas en positivo.** Estadísticamente
indistinguible de cero (SE por operación ~0,9 USDT): **sin evidencia de ventaja en el
histórico con el estándar estricto**. Nota de muestras: las 30 ventanas se solapan
(32 pares se cruzan, solapamiento máximo 88 días) — equivalen a ~15-18 pruebas
independientes, no a 30.

Descomposición de la caída respecto al resultado invalidado (mediciones A/B del mismo
periodo): soloValidados quitó el grueso (95→38 ops, +306→+137), diasEstables añadió otro
recorte (38→18 ops, +137→+73), el horizonte corregido fue neutro (+73→+76). La ventaja
histórica del sistema vivía en (a) operar activos sin aval (selección data-mined: ETH,
con OOS negativo, abría igual) y (b) el reciclado rápido que causaba el bug del horizonte.

### Matriz de sensibilidad (revisor externo) — sin configuración estable en muestra

108 replays sin modificar archivos (12 ventanas históricas × 3 horizontes × 3 topes de
apalancamiento), `npm test` 6/6:

| Horizonte | Tope 2× | Tope 3× | Tope 6× |
|---|---|---|---|
| 5 días | −153,87 | −167,95 | −206,05 |
| **7 días** | **+13,89** | −20,32 | −187,69 |
| 10 días | −237,92 | −257,02 | −605,06 |

La única celda positiva (7 días + tope 2×: +13,89 en 185 ops, 50,8% de acierto, peor
ventana −116,23, drawdown máx 150,37) es **ruido estadístico**, no evidencia. Subir el
tope a 6× la hunde (−187,69): la palanca alta solo agrava. Las etiquetas de régimen
alcista/lateral/crash son descriptivas a posteriori (look-ahead) — no son señal operable.

### Hipótesis pre-registrada para walk-forward (declarada antes de probarse)

Candidata única y conservadora, elegida por doble criterio (la única no negativa en
muestra Y la de menor riesgo): **horizonte 7 días + tope de apalancamiento 2× fijo**,
resto congelado. Estado: hipótesis no probada. Protocolo: corre en papel (diario local)
durante 6 semanas; criterio de éxito declarado por adelantado: **≥ 20 operaciones con
media ≥ +0,50 USDT/op y sin operación peor que −55 USDT**. Si no se cumple, se archiva
la hipótesis y se sigue en investigación; si se cumple, se mantiene en papel hasta
acumular ≥ 60 operaciones y divergencia paper/real acotada.

Condición de paro reafirmada: **no operar dinero real** hasta que una hipótesis pase su
protocolo walk-forward pre-registrado.

### Revisión de consistencia de pruebas — 2026-12-19

La lectura directa de los scripts encontró tres discrepancias que cambian cómo deben
interpretarse las cifras:

1. `tools/miner-analisis.js` llamaba `SOBREVIVE` a cualquier cubeta cuyo PnL tuviera el
   mismo signo en ambos periodos, incluidos resultados negativos. Era estabilidad de
   signo, no rentabilidad. La etiqueta ahora distingue **POSITIVO EN AMBAS**,
   **NEGATIVO EN AMBAS** y **SIN EDGE ESTABLE**. La minería sigue dando medias globales
   negativas (−1,03 y −1,27 USDT/op).
2. El barrido `--apalancamientos` solo cambiaba `apalancamiento`, pero el motor tomaba
   primero `apalancamientoClaro`. Con el perfil actual a 2×, el comando no podía
   reproducir un barrido 2×–6×. Se corrigió para variar ambos límites. El JSON anterior
   al cambio queda como evidencia de la configuración vieja, no del perfil actual.
3. En `tools/escenarios500.js`, los grids de 5d tenían `horDias: 10`, y las pruebas
   direccionales de entrada/salida taker no descontaban comisiones. Se corrigieron ambos
   defectos y se reconstruyó el informe con 4.264 filas. El único superviviente no
   condicionado bajó de +1,38%/+1,99% a +1,29%/+1,90% al descontar fees; todavía excluye
   funding y slippage y se mantiene como hallazgo exploratorio, no como recomendación.

La síntesis conservadora por prueba y por contexto quedó en
`tools/perfiles-contextuales.md`. El resultado operativo no cambia a favorable: no hay
un contexto que haya demostrado expectativa neta positiva de forma independiente.
La contra-tendencia short a 7 días es únicamente una candidata exploratoria, seleccionada
entre 16 escenarios y con muestra de validación pequeña; requiere un holdout futuro
congelado y el walk-forward de papel ya pre-registrado.

Al cruzar las dimensiones que `miner-analisis.js` resumía por separado apareció otro
candidato retrospectivo: BTC 30d > +10%, long, 10d, 2x y paso <1% del precio. Da +0,81%
de margen medio en discovery y +1,30% en validation, pero se eligió después de revisar
ambos splits; validation ya no es holdout intacto. Además, sus 118 symbol-días validados
ocupan solo 28 fechas / 8 semanas y hay una pérdida de −80,30% del margen en discovery.
Es una hipótesis para intentar refutar en papel, no evidencia independiente ni una
contradicción con el NO-GO de la década.
