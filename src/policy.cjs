"use strict";
/**
 * GateKeeper Policy Engine.
 *
 * Every order the agent wants to place must pass ALL policy rules.
 * Rules are pure functions of (order, state) so they can be unit-tested
 * and replayed. A single failing rule blocks the order and is logged
 * with a human-readable verdict — the agent cannot argue with a gate.
 *
 * Order shape:
 *   { market: string (pda), side: "yes"|"no", usdcIn: number (human USDC),
 *     price: number (current YES price 0..1), modelProb: number (0..1, P(YES)),
 *     edge: number (modelProb - price for YES buys; price - modelProb for NO buys),
 *     endTs: number (unix secs), nowTs: number }
 *
 * State shape:
 *   { positions: { [market]: { usdcIn: number } }, totalExposureUsdc: number,
 *     dailyPnlUsdc: number, tradesToday: number, lastTradeTs: number|null }
 */

const DEFAULT_POLICY = Object.freeze({
  maxPositionUsdc: 25,        // per-market cap
  maxTotalExposureUsdc: 100,  // across all markets
  maxDailyLossUsdc: 20,       // kill switch: stop trading for the day
  minEdge: 0.08,              // model must disagree with market by >= 8 pts
  minPrice: 0.03,             // don't buy near-certain losers
  maxPrice: 0.97,             // don't buy near-certain winners (no upside)
  cooldownSecs: 300,          // min seconds between trades
  maxTradesPerDay: 20,
  minSecsToExpiry: 3600,      // don't trade markets expiring within the hour
  maxSecsToExpiry: 14 * 86400 // don't tie up capital > 14 days
});

function rule(name, pass, detail) {
  return { rule: name, pass: !!pass, detail };
}

function checkOrder(order, state, policy = DEFAULT_POLICY) {
  const verdicts = [];
  const pos = state.positions[order.market] || { usdcIn: 0 };

  verdicts.push(rule(
    "position-cap",
    pos.usdcIn + order.usdcIn <= policy.maxPositionUsdc,
    `position ${pos.usdcIn.toFixed(2)} + order ${order.usdcIn.toFixed(2)} <= cap ${policy.maxPositionUsdc} USDC`
  ));

  verdicts.push(rule(
    "total-exposure",
    state.totalExposureUsdc + order.usdcIn <= policy.maxTotalExposureUsdc,
    `exposure ${state.totalExposureUsdc.toFixed(2)} + ${order.usdcIn.toFixed(2)} <= ${policy.maxTotalExposureUsdc} USDC`
  ));

  verdicts.push(rule(
    "daily-loss-kill-switch",
    state.dailyPnlUsdc > -policy.maxDailyLossUsdc,
    `daily PnL ${state.dailyPnlUsdc.toFixed(2)} > -${policy.maxDailyLossUsdc} USDC`
  ));

  verdicts.push(rule(
    "min-edge",
    order.edge >= policy.minEdge,
    `edge ${(order.edge * 100).toFixed(1)}pts >= ${(policy.minEdge * 100).toFixed(0)}pts (model ${(order.modelProb * 100).toFixed(1)}% vs market ${(order.price * 100).toFixed(1)}%)`
  ));

  const buyPrice = order.side === "yes" ? order.price : 1 - order.price;
  verdicts.push(rule(
    "price-bounds",
    buyPrice >= policy.minPrice && buyPrice <= policy.maxPrice,
    `${order.side.toUpperCase()} price ${(buyPrice * 100).toFixed(1)}% within [${policy.minPrice * 100}%, ${policy.maxPrice * 100}%]`
  ));

  const sinceLast = state.lastTradeTs == null ? Infinity : order.nowTs - state.lastTradeTs;
  verdicts.push(rule(
    "cooldown",
    sinceLast >= policy.cooldownSecs,
    state.lastTradeTs == null ? "no previous trade" : `${sinceLast}s since last trade >= ${policy.cooldownSecs}s`
  ));

  verdicts.push(rule(
    "daily-trade-limit",
    state.tradesToday < policy.maxTradesPerDay,
    `${state.tradesToday} trades today < ${policy.maxTradesPerDay}`
  ));

  const secsToExpiry = order.endTs - order.nowTs;
  verdicts.push(rule(
    "expiry-window",
    secsToExpiry >= policy.minSecsToExpiry && secsToExpiry <= policy.maxSecsToExpiry,
    `${(secsToExpiry / 3600).toFixed(1)}h to expiry within [${policy.minSecsToExpiry / 3600}h, ${policy.maxSecsToExpiry / 86400}d]`
  ));

  verdicts.push(rule(
    "positive-size",
    order.usdcIn > 0,
    `order size ${order.usdcIn} USDC > 0`
  ));

  return { allow: verdicts.every((v) => v.pass), verdicts };
}

/** Fractional-Kelly position sizing, hard-capped by policy. */
function sizeOrder({ edge, price, side, bankrollUsdc }, policy = DEFAULT_POLICY, kellyFraction = 0.25) {
  // For a binary bought at price p with true prob q: full Kelly f = (q - p) / (1 - p)
  const p = side === "yes" ? price : 1 - price;
  const q = side === "yes" ? price + edge : 1 - price + edge;
  if (p <= 0 || p >= 1 || q <= p) return 0;
  const f = Math.min(1, (q - p) / (1 - p)) * kellyFraction;
  return Math.min(bankrollUsdc * f, policy.maxPositionUsdc);
}

module.exports = { DEFAULT_POLICY, checkOrder, sizeOrder };
