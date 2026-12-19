'use strict';

const fs = require('fs');
const path = require('path');

const correctedPath = path.join(__dirname, 'mineria-filas-corregida.csv');
const csvPath = process.argv[2] || (fs.existsSync(correctedPath) ? correctedPath : path.join(__dirname, 'mineria-filas.csv'));
const cutoff = Date.parse('2026-06-01T00:00:00Z');
const text = fs.readFileSync(csvPath, 'utf8').trim();
const [headerLine, ...lines] = text.split(/\r?\n/);
const headers = headerLine.split(',');
const col = Object.fromEntries(headers.map((name, i) => [name, i]));
const required = ['sym', 'entrada_utc', 'btc_ret30d', 'modo', 'lev', 'horizonte', 'grids', 'paso_pct', 'pnl'];
for (const name of required) {
  if (col[name] === undefined) throw new Error(`columna requerida ausente: ${name}`);
}

const rows = lines.map(line => {
  const cells = line.split(',');
  const value = name => cells[col[name]];
  return {
    sym: value('sym'),
    date: value('entrada_utc').slice(0, 10),
    btcRet30: +value('btc_ret30d'),
    mode: value('modo'),
    lev: +value('lev'),
    horizon: +value('horizonte'),
    grids: +value('grids'),
    stepPct: +value('paso_pct'),
    pnl: +value('pnl')
  };
});

function splitOf(date) {
  return Date.parse(`${date}T00:00:00Z`) < cutoff ? 'discovery' : 'validation';
}

function marginFor(row) {
  return Math.ceil(5 * 1.6 * (row.grids + 1) / row.lev * 1.02);
}

function weekStart(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function groupByDay(records, keyOf) {
  const groups = new Map();
  for (const row of records) {
    const key = `${keyOf(row)}|${row.date}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, date: row.date, split: splitOf(row.date), values: [] };
      groups.set(key, group);
    }
    group.values.push(row.roi);
  }
  return [...groups.values()].map(group => {
    const { values, ...daily } = group;
    return { ...daily, roi: values.reduce((sum, value) => sum + value, 0) / values.length };
  });
}

function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: values.length,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    median: sorted[Math.floor((sorted.length - 1) * 0.5)],
    p10: sorted[Math.floor((sorted.length - 1) * 0.1)],
    worst: sorted[0],
    winRate: values.filter(value => value > 0).length / values.length
  };
}

const conditionalRows = rows.filter(row =>
  row.btcRet30 > 10 &&
  row.mode === 'long' &&
  row.lev === 2 &&
  row.horizon === 10 &&
  row.stepPct < 1
).map(row => ({ ...row, roi: 100 * row.pnl / marginFor(row) }));

const conditionalDays = groupByDay(conditionalRows, row => row.sym);
const supportByCoin = new Map();
for (const day of conditionalDays) {
  if (day.split === 'validation') {
    const sym = day.key.split('|')[0];
    supportByCoin.set(sym, (supportByCoin.get(sym) || 0) + 1);
  }
}
const supportDistribution = {};
for (const n of supportByCoin.values()) {
  supportDistribution[n] = (supportDistribution[n] || 0) + 1;
}
const validationClusters = conditionalDays.filter(day => day.split === 'validation');
const validationDates = new Set(validationClusters.map(day => day.date)).size;
const validationWeeks = new Set(validationClusters.map(day => weekStart(day.date))).size;

const coinWeeks = new Map();
for (const day of conditionalDays) {
  const sym = day.key.split('|')[0];
  const key = `${sym}|${day.split}|${weekStart(day.date)}`;
  let cluster = coinWeeks.get(key);
  if (!cluster) {
    cluster = { sym, split: day.split, week: weekStart(day.date), values: [] };
    coinWeeks.set(key, cluster);
  }
  cluster.values.push(day.roi);
}
const marketWeeks = new Map();
for (const cluster of coinWeeks.values()) {
  const key = `${cluster.split}|${cluster.week}`;
  let week = marketWeeks.get(key);
  if (!week) { week = { split: cluster.split, week: cluster.week, values: [] }; marketWeeks.set(key, week); }
  week.values.push(cluster.values.reduce((sum, value) => sum + value, 0) / cluster.values.length);
}
const weeklyStats = {};
for (const split of ['discovery', 'validation']) {
  const values = [...marketWeeks.values()]
    .filter(week => week.split === split)
    .map(week => week.values.reduce((sum, value) => sum + value, 0) / week.values.length);
  weeklyStats[split] = stats(values);
}

const strategyRows = rows.map(row => {
  const stepBand = row.stepPct < 1 ? '<1' : row.stepPct < 2 ? '1-2' : row.stepPct < 4 ? '2-4' : '>=4';
  return {
    ...row,
    stepBand,
    roi: 100 * row.pnl / marginFor(row)
  };
});
const strategyWeeks = new Map();
for (const row of strategyRows) {
  const week = weekStart(row.date);
  const split = splitOf(row.date);
  const strategy = `${row.sym}|${row.mode}|${row.lev}|${row.horizon}|${row.stepBand}`;
  const key = `${strategy}|${split}|${week}`;
  let cluster = strategyWeeks.get(key);
  if (!cluster) { cluster = { strategy, split, week, values: [] }; strategyWeeks.set(key, cluster); }
  cluster.values.push(row.roi);
}
const strategyStats = new Map();
for (const week of strategyWeeks.values()) {
  const key = week.strategy;
  let pair = strategyStats.get(key);
  if (!pair) {
    pair = { discovery: [], validation: [] };
    strategyStats.set(key, pair);
  }
  pair[week.split].push(week.values.reduce((sum, value) => sum + value, 0) / week.values.length);
}
let supportedStrategies = 0;
let positiveBothSplits = 0;
const supportedCoins = new Set();
const positiveCoins = new Set();
for (const [key, pair] of strategyStats) {
  const discovery = stats(pair.discovery);
  const validation = stats(pair.validation);
  if (!discovery || !validation || discovery.n < 15 || validation.n < 8) continue;
  supportedStrategies++;
  const sym = key.split('|')[0];
  supportedCoins.add(sym);
  if (discovery.mean > 0 && validation.mean > 0) {
    positiveBothSplits++;
    positiveCoins.add(sym);
  }
}

console.log(`CSV: ${csvPath}`);
console.log('Perfil condicionado: BTC 30d > 10%, long, 10d, 2x, paso < 1%; retorno neto / margen estimado.');
console.log(`Validation: ${validationClusters.length} símbolo-días, ${supportByCoin.size} activos, ${validationDates} fechas, ${validationWeeks} semanas.`);
console.log(`Días de validación por activo: ${JSON.stringify(supportDistribution)}.`);
console.log(`Media de mercado por semana (igual ponderación de monedas): ${JSON.stringify(weeklyStats)}.`);
console.log(`Perfiles por activo con >=15 semanas discovery y >=8 validation: ${supportedStrategies} combinaciones en ${supportedCoins.size} monedas; ${positiveBothSplits} fueron positivos en ambos splits en ${positiveCoins.size} monedas (exploratorio, no elegible para recomendar).`);
