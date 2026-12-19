'use strict';

function lowerBound(rows, timestamp) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (rows[mid].t < timestamp) low = mid + 1;
    else high = mid;
  }
  return low;
}

function miningContextAt({ H, btc, atrValues, atrMeans, i0 }) {
  const previous = i0 - 1;
  const atrMean = previous >= 0 ? atrMeans[previous] : 0;
  const atrRatio = previous >= 0 && atrMean > 0 ? atrValues[previous] / atrMean : null;
  const currentBtcIndex = lowerBound(btc || [], H[i0].t);
  const lastClosedBtcIndex = currentBtcIndex - 1;
  let btcRet7d = null, btcRet30d = null, btcSma50 = null;

  if (btc && lastClosedBtcIndex >= 7 * 24) {
    btcRet7d = (btc[lastClosedBtcIndex].c / btc[lastClosedBtcIndex - 7 * 24].c - 1) * 100;
  }
  if (btc && lastClosedBtcIndex >= 30 * 24) {
    btcRet30d = (btc[lastClosedBtcIndex].c / btc[lastClosedBtcIndex - 30 * 24].c - 1) * 100;
  }
  if (btc && lastClosedBtcIndex >= 50 * 24 - 1) {
    const start = lastClosedBtcIndex - 50 * 24 + 1;
    const closes = btc.slice(start, lastClosedBtcIndex + 1);
    const sma = closes.reduce((sum, candle) => sum + candle.c, 0) / closes.length;
    btcSma50 = btc[lastClosedBtcIndex].c > sma ? 'sobre' : 'bajo';
  }

  return { atrRatio, btcRet7d, btcRet30d, btcSma50 };
}

module.exports = { lowerBound, miningContextAt };
