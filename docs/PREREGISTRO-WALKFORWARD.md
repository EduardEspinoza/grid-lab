# Pre-registro walk-forward — hipótesis v2 (grids largos de 2 días)

> **Fecha de registro: 2026-12-19** · commit de este fichero sella el protocolo ANTES de
> que exista una sola operación del periodo. Este documento no se edita durante el
> protocolo; los resultados se registran aparte (herramienta de verificación abajo).

## 1. Hipótesis (declarada antes de los datos)

Los grids largos con horizonte de **2 días** sobre activos con **aval OOS positivo**
y en **contexto v2** (moneda sobreextendida o en compresión de volatilidad, sin las
trampas validadas) tienen expectativa positiva neta de tarifas, suficientemente firme
como para operar en la plataforma real si el protocolo de 6 semanas lo confirma.

Base empírica previa (in-sample, dos mitades — NO es la prueba): `informe-v2-gridl.md`
— familia grid-l: descubrimiento +1,66/+1,83 % sem-pond → validación +0,41/+0,90 %;
contexto sobreextendido +10,7/+13,2; BTC drawdown +15,25/+9,55.

## 2. Configuración exacta (congelada en `config.json`)

- Grid **largo**, orden inicial sí, **horizonte 2 días**, salida al primer cierre 1h
  fuera del rango (sin confirmación), SL −50 % del margen, sin TP.
- **Rango por distribución**: p10/p90 de los movimientos de 2 días sobre los últimos
  180 días, anclado al precio de entrada.
- **N** = 0,6 × (rango) / ATR-14 1h, acotado 5-490 · margen = mínimo viable
  (`minNotional × 1,6 × (N+1) / 2 × 1,02`) · **apalancamiento 2x**.
- **Universo**: los activos de `config.json` con aval OOS positivo
  (BTC +1,56 · SOL +4,78 · LTC +0,50 · XRP +0,93). ETH (−0,17) y el resto, excluidos.
- **Contexto de entrada (puerta v2)**: Bollinger %B > 0,8 **o** RSI-14 > 70 **o**
  z-score > 2 **o** ancho Bollinger < 10 %, y ATR ≤ 1,5× media y ret 24h > −2 %.
- Cupo 10 en paralelo · comisiones maker 0,018 % / taker 0,045 % · funding simulado.

Lo que **NO** lleva esta configuración (y por qué): las puertas del perfil 7d anterior
(volatilidad viva, 2 días de estabilidad, entrada tardía) no formaban parte de la
batería v2 validada; la selectividad la aporta la puerta de contexto v2. Cambiarlas
durante el protocolo invalida el test.

## 3. Protocolo

- **Ventana**: 2026-12-19 → 2027-01-30 (6 semanas). Corre en papel: el diario local
  (`node tools/diario-local.ps1` cada día) abre/cierra con estas reglas exactas.
- **Criterio de éxito** (todo debe cumplirse al cierre):
  1. ≥ 20 operaciones cerradas en la ventana.
  2. Media ≥ **+0,50 USDT/op**.
  3. Peor operación > **−55 USDT**.
  4. **Cero liquidaciones**.
- **Criterio de fallo**: no cumplir los cuatro → la hipótesis v2 se ARCHIVA (no se
  re-intenta con otros parámetros sobre los mismos datos; solo un nuevo registro).
- Prohibido durante el protocolo: cambiar parámetros, añadir monedas a `avalOOS`,
  retocar puertas, o usar operaciones anteriores al inicio como evidencia.

## 4. Verificación

```sh
node tools/validar-protocolo.js
```

Lee `config.protocolo` + `estado/operaciones.json`, filtra las operaciones abiertas
desde la fecha de inicio y emite el estado: **EN CURSO / CUMPLIDO / FALLIDO** con el
detalle (ops, media, peor, liquidaciones, desglose por activo).

## 5. Si se cumple

La familia v2 pasa de candidato a **validada prospectivamente** — el único estado en
que la plataforma autoriza considerar dinero real (con tamaño mínimo y divergencia
paper/real bajo observación). Si no se cumple, el proyecto vuelve a investigación
sin castigo ni segundo intento sobre los mismos datos.
