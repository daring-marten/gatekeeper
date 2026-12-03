"use strict";
/**
 * Probability model for crypto-price prediction markets.
 *
 * Parses market names like:
 *   "Will SOL close above $111 on Dec 2, 2026"
 *   "SOL > $70 on Dec 4 20:00 UTC"
 *   "Will SOL pass $300 in 7 days?"
 *   "MSFTx above $500 at Dec 4 21:00 UTC?"
 * and estimates P(price > strike at expiry) with a lognormal model fed by
 * live spot + realized volatility from Binance public klines (no API key).
 */

const ASSETS = {
  SOL: "SOLUSD", BTC: "XBTUSD", ETH: "ETHUSD", XRP: "XRPUSD",
  DOGE: "DOGEUSD", ADA: "ADAUSD", AVAX: "AVAXUSD", LINK: "LINKUSD",
};

const CG_IDS = {
  SOL: "solana", BTC: "bitcoin", ETH: "ethereum", XRP: "ripple",
  DOGE: "dogecoin", ADA: "cardano", AVAX: "avalanche-2", LINK: "chainlink",
};

function parseMarket(name) {
  if (!name) return null;
  const n = name.replace(/\s+/g, " ").trim();
  const assetMatch = n.match(/\b(SOL|BTC|ETH|XRP|DOGE|ADA|AVAX|LINK|MSFTx|MSFT|AAPLx|AAPL|TSLAx|TSLA|NVDAx|NVDA)\b/i);
  if (!assetMatch) return null;
  const asset = assetMatch[1].toUpperCase();
  const priceMatch = n.match(/\$\s?([0-9][0-9,]*(?:\.[0-9]+)?)/);
  if (!priceMatch) return null;
  const strike = parseFloat(priceMatch[1].replace(/,/g, ""));
  if (!isFinite(strike) || strike <= 0) return null;
  // Direction: markets here are overwhelmingly "above/pass/close above X" = YES means price > strike.
  // Reject explicit "below/under" phrasing to avoid sign errors.
  if (/\b(below|under|drop to|fall to|crash)\b/i.test(n)) return null;
  if (!/(above|pass|close|over|>|top|reach|hit)/i.test(n)) return null;
  return { asset, strike };
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 via erf approx). */
function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  let p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

/**
 * P(S_T > K) under lognormal dynamics with drift mu (annualized), vol sigma (annualized).
 * T in years.
 */
function probAbove({ spot, strike, years, vol, drift = 0 }) {
  if (years <= 0) return spot > strike ? 1 : 0;
  const d = (Math.log(spot / strike) + (drift - 0.5 * vol * vol) * years) / (vol * Math.sqrt(years));
  return normCdf(d);
}

async function fetchKlines(symbol, interval = "1h", limit = 168) {
  // Kraken public OHLC (no key). interval=60 minutes.
  const url = `https://api.kraken.com/0/public/OHLC?pair=${symbol}&interval=60`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`kraken ohlc ${r.status}`);
  const j = await r.json();
  if (j.error && j.error.length) throw new Error(`kraken: ${j.error[0]}`);
  const key = Object.keys(j.result).find((k) => k !== "last");
  const rows = j.result[key].slice(-limit);
  return rows.map((k) => ({ ts: k[0] * 1000, close: parseFloat(k[4]) }));
}

async function fetchCoinGecko(asset) {
  const id = CG_IDS[asset];
  if (!id) throw new Error(`no coingecko id for ${asset}`);
  const r = await fetch(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=7`);
  if (!r.ok) throw new Error(`coingecko ${r.status}`);
  const j = await r.json();
  return j.prices.map(([ts, close]) => ({ ts, close }));
}

/** Annualized realized vol from hourly log returns. */
function realizedVol(closes, hoursPerYear = 24 * 365) {
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1);
  return Math.sqrt(varr * hoursPerYear);
}

const cache = new Map(); // symbol -> {spot, vol, at}
async function marketModel(asset, strike, endTs, nowTs) {
  const symbol = ASSETS[asset];
  if (!symbol) throw new Error(`unsupported asset ${asset}`);
  let c = cache.get(symbol);
  if (!c || nowTs - c.at > 300) {
    let klines;
    try {
      klines = await fetchKlines(symbol);
    } catch {
      klines = await fetchCoinGecko(asset);
    }
    const closes = klines.map((k) => k.close);
    // realizedVol assumes hourly bars; CoinGecko 7d data is ~hourly too.
    c = { spot: closes[closes.length - 1], vol: realizedVol(closes), at: nowTs };
    cache.set(symbol, c);
  }
  const years = Math.max(0, (endTs - nowTs) / (365.25 * 86400));
  const prob = probAbove({ spot: c.spot, strike, years, vol: Math.max(0.05, c.vol) });
  return { prob, spot: c.spot, vol: c.vol, symbol };
}

module.exports = { parseMarket, probAbove, normCdf, realizedVol, marketModel, ASSETS };
