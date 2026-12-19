'use strict';

const fs = require('fs');
const path = require('path');

const correctedPath = path.join(__dirname, 'mineria-filas-corregida.csv');
const input = process.argv[2] || (fs.existsSync(correctedPath) ? correctedPath : path.join(__dirname, 'mineria-filas.csv'));
const output = process.argv[3] || path.join(__dirname, 'perfiles-barrido.json');
const cutoff = Date.parse('2026-06-01T00:00:00Z');
const MIN_POOL_DISCOVERY_WEEKS = 20;
const MIN_POOL_VALIDATION_WEEKS = 8;
const MIN_COIN_DISCOVERY_WEEKS = 15;
const MIN_COIN_VALIDATION_WEEKS = 8;

const [headerLine, ...lines] = fs.readFileSync(input, 'utf8').trim().split(/\r?\n/);
const columns = Object.fromEntries(headerLine.split(',').map((name, i) => [name, i]));
const required = ['sym', 'entrada_utc', 'hora_utc', 'btc_ret7d', 'btc_ret30d', 'btc_sobre_sma50', 'rsi14', 'atr_ratio', 'staysp', 'modo', 'lev', 'horizonte', 'grids', 'paso_pct', 'pnl'];
for (const name of required) if (columns[name] === undefined) throw new Error(`columna requerida ausente: ${name}`);

function bin(value, cuts, labels) {
  if (!Number.isFinite(value)) return null;
  for (let i = 0; i < cuts.length; i++) if (value < cuts[i]) return labels[i];
  return labels[labels.length - 1];
}

const features = [
  { id: 'BTC7d', get: r => bin(r.btc7, [-10, -3, 3, 10], ['<=-10', '-10:-3', '-3:3', '3:10', '>10']) },
  { id: 'BTC30d', get: r => bin(r.btc30, [-20, -10, -3, 3, 10, 20], ['<=-20', '-20:-10', '-10:-3', '-3:3', '3:10', '10:20', '>20']) },
  { id: 'BTCvsSMA50', get: r => r.btcSma || null },
  { id: 'RSI14', get: r => bin(r.rsi, [30, 45, 55, 70], ['<=30', '30:45', '45:55', '55:70', '>70']) },
  { id: 'ATRratio', get: r => bin(r.atr, [0.75, 1, 1.5, 2], ['<0.75', '0.75:1', '1:1.5', '1.5:2', '>2']) },
  { id: 'staysP', get: r => bin(r.stays, [50, 55, 65, 80], ['<50', '50:55', '55:65', '65:80', '>=80']) },
  { id: 'horaUTC', get: r => String(r.hour) }
];

function getWeek(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function strategyOf(row) {
  const step = row.step < 1 ? '<1' : row.step < 2 ? '1:2' : row.step < 4 ? '2:4' : '>=4';
  return `${row.mode}|${row.lev}x|${row.horizon}d|paso${step}`;
}

function combinations(items, size, start = 0, prefix = [], out = []) {
  if (prefix.length === size) { out.push(prefix); return out; }
  for (let i = start; i < items.length; i++) combinations(items, size, i + 1, [...prefix, items[i]], out);
  return out;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * p)];
}

function summarize(values) {
  if (!values.length) return null;
  return {
    weeks: values.length,
    meanPctMargin: mean(values),
    medianPctMargin: percentile(values, 0.5),
    p10PctMargin: percentile(values, 0.1),
    worstWeekPctMargin: Math.min(...values),
    profitableWeeksPct: values.filter(value => value > 0).length / values.length * 100
  };
}

const rows = lines.filter(Boolean).map(line => {
  const cells = line.split(',');
  const value = name => cells[columns[name]];
  const date = value('entrada_utc').slice(0, 10);
  const row = {
    sym: value('sym'),
    date,
    week: getWeek(date),
    split: Date.parse(`${date}T00:00:00Z`) < cutoff ? 'discovery' : 'validation',
    hour: +value('hora_utc'),
    btc7: +value('btc_ret7d'),
    btc30: +value('btc_ret30d'),
    btcSma: value('btc_sobre_sma50'),
    rsi: +value('rsi14'),
    atr: +value('atr_ratio'),
    stays: +value('staysp'),
    mode: value('modo'),
    lev: +value('lev'),
    horizon: +value('horizonte'),
    grids: +value('grids'),
    step: +value('paso_pct'),
    pnl: +value('pnl')
  };
  row.roiPctMargin = 100 * row.pnl / Math.ceil(5 * 1.6 * (row.grids + 1) / row.lev * 1.02);
  row.strategy = strategyOf(row);
  return row;
});

const featureSets = [1, 2, 3].flatMap(size => combinations(features, size));
const results = [];
let supportedPerCoin = 0;
let positiveBothPerCoin = 0;
for (const selected of featureSets) {
  const clusters = new Map();
  for (const row of rows) {
    const bins = selected.map(feature => feature.get(row));
    if (bins.some(value => value === null)) continue;
    const profile = `${row.strategy}|${selected.map((feature, i) => `${feature.id}=${bins[i]}`).join('&')}`;
    const key = `${profile}|${row.sym}|${row.week}`;
    let cluster = clusters.get(key);
    if (!cluster) {
      cluster = { profile, sym: row.sym, week: row.week, split: row.split, sum: 0, count: 0 };
      clusters.set(key, cluster);
    }
    cluster.sum += row.roiPctMargin;
    cluster.count++;
  }

  const marketWeeks = new Map();
  const coinRules = new Map();
  for (const cluster of clusters.values()) {
    const roi = cluster.sum / cluster.count;
    const marketKey = `${cluster.profile}|${cluster.split}|${cluster.week}`;
    let market = marketWeeks.get(marketKey);
    if (!market) {
      market = { profile: cluster.profile, split: cluster.split, week: cluster.week, sum: 0, coins: new Set() };
      marketWeeks.set(marketKey, market);
    }
    market.sum += roi;
    market.coins.add(cluster.sym);

    const coinKey = `${cluster.profile}|${cluster.sym}`;
    let coin = coinRules.get(coinKey);
    if (!coin) {
      coin = { discovery: [], validation: [] };
      coinRules.set(coinKey, coin);
    }
    coin[cluster.split].push({ week: cluster.week, roi });
  }

  for (const pair of coinRules.values()) {
    const discovery = summarize(pair.discovery.map(item => item.roi));
    const validation = summarize(pair.validation.map(item => item.roi));
    if (!discovery || !validation || discovery.weeks < MIN_COIN_DISCOVERY_WEEKS || validation.weeks < MIN_COIN_VALIDATION_WEEKS) continue;
    supportedPerCoin++;
    if (discovery.meanPctMargin > 0 && validation.meanPctMargin > 0) positiveBothPerCoin++;
  }

  const byProfile = new Map();
  for (const market of marketWeeks.values()) {
    let profile = byProfile.get(market.profile);
    if (!profile) {
      profile = { discovery: [], validation: [], assets: { discovery: new Set(), validation: new Set() }, assetWeeks: { discovery: 0, validation: 0 } };
      byProfile.set(market.profile, profile);
    }
    profile[market.split].push({ week: market.week, roi: market.sum / market.coins.size });
    profile.assets[market.split] = new Set([...profile.assets[market.split], ...market.coins]);
    profile.assetWeeks[market.split] += market.coins.size;
  }

  for (const [profile, data] of byProfile) {
    const discovery = summarize(data.discovery.map(item => item.roi));
    const validation = summarize(data.validation.map(item => item.roi));
    if (!discovery || !validation) continue;
    results.push({
      profile,
      discovery,
      validation,
      discoveryAssets: data.assets.discovery.size,
      validationAssets: data.assets.validation.size,
      discoveryAssetWeeks: data.assetWeeks.discovery,
      validationAssetWeeks: data.assetWeeks.validation
    });
  }
}

const candidates = results.filter(result =>
  result.discovery.weeks >= MIN_POOL_DISCOVERY_WEEKS &&
  result.validation.weeks >= MIN_POOL_VALIDATION_WEEKS &&
  result.discoveryAssets >= 10 &&
  result.validationAssets >= 10
);
candidates.sort((a, b) => b.discovery.meanPctMargin - a.discovery.meanPctMargin);
const tailScreen = candidates.filter(result =>
  result.discovery.p10PctMargin > 0 &&
  result.validation.p10PctMargin > 0 &&
  result.discovery.worstWeekPctMargin > -20 &&
  result.validation.worstWeekPctMargin > -20
);
const report = {
  input,
  cutoff: new Date(cutoff).toISOString(),
  rowCount: rows.length,
  methodology: {
    contextFeatures: features.map(feature => feature.id),
    interactionOrders: [1, 2, 3],
    outcome: 'weekly equal-weighted mean of per-coin-week net PnL / estimated margin',
    costs: 'fees and funding from simulator; no slippage or order-book impact',
    status: 'exploratory only; validation has been inspected repeatedly and is not an untouched holdout'
  },
  pooled: {
    profilesWithMinimumSupport: candidates.length,
    profilesPositiveInBothSplits: candidates.filter(item => item.discovery.meanPctMargin > 0 && item.validation.meanPctMargin > 0).length,
    discoveryWeeksMin: MIN_POOL_DISCOVERY_WEEKS,
    validationWeeksMin: MIN_POOL_VALIDATION_WEEKS,
    exploratoryTailScreen: {
      requirements: 'p10 > 0% and worst week > -20% in both splits',
      passingProfiles: tailScreen.length,
      topPassingByDiscoveryMean: tailScreen.slice(0, 20)
    },
    topByDiscoveryMean: candidates.slice(0, 100)
  },
  perCoin: {
    profilesWithMinimumSupport: supportedPerCoin,
    profilesPositiveInBothSplits: positiveBothPerCoin,
    discoveryWeeksMin: MIN_COIN_DISCOVERY_WEEKS,
    validationWeeksMin: MIN_COIN_VALIDATION_WEEKS
  }
};
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(`Filas: ${rows.length}; reglas de contexto probadas: ${featureSets.length}× estrategia.`);
console.log(`Pool: ${candidates.length} perfiles con soporte; ${report.pooled.profilesPositiveInBothSplits} positivos en ambos splits.`);
console.log(`Filtro exploratorio de colas (p10 > 0% y peor semana > -20% en ambos): ${tailScreen.length} perfiles.`);
console.log(`Por moneda: ${supportedPerCoin} perfiles con soporte; ${positiveBothPerCoin} positivos en ambos.`);
console.log(`Top 10 por discovery (validation solo como diagnóstico; exploratorios):`);
for (const item of candidates.slice(0, 10)) {
  console.log(`${item.profile} | D ${item.discovery.weeks} sem ${item.discovery.meanPctMargin.toFixed(2)}% · V ${item.validation.weeks} sem ${item.validation.meanPctMargin.toFixed(2)}% · V p10 ${item.validation.p10PctMargin.toFixed(2)}% peor ${item.validation.worstWeekPctMargin.toFixed(2)}%`);
}
console.log(`Informe JSON local: ${output}`);
