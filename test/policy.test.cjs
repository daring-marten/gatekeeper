"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { DEFAULT_POLICY, checkOrder, sizeOrder } = require("../src/policy.cjs");
const { parseMarket, probAbove, normCdf, realizedVol } = require("../src/model.cjs");

const NOW = 1_800_000_000;
const baseOrder = {
  market: "M1", side: "yes", usdcIn: 10, price: 0.4, modelProb: 0.6,
  edge: 0.2, endTs: NOW + 3 * 86400, nowTs: NOW,
};
const baseState = {
  positions: {}, totalExposureUsdc: 0, dailyPnlUsdc: 0, tradesToday: 0, lastTradeTs: null,
};

test("clean order passes all rules", () => {
  const { allow, verdicts } = checkOrder(baseOrder, baseState);
  assert.equal(allow, true);
  assert.ok(verdicts.every((v) => v.pass));
});

test("position cap blocks oversize", () => {
  const { allow, verdicts } = checkOrder({ ...baseOrder, usdcIn: 30 }, baseState);
  assert.equal(allow, false);
  assert.equal(verdicts.find((v) => v.rule === "position-cap").pass, false);
});

test("position cap counts existing position", () => {
  const s = { ...baseState, positions: { M1: { usdcIn: 20 } }, totalExposureUsdc: 20 };
  const { allow } = checkOrder({ ...baseOrder, usdcIn: 10 }, s);
  assert.equal(allow, false);
});

test("daily loss kill switch halts trading", () => {
  const s = { ...baseState, dailyPnlUsdc: -25 };
  const { allow, verdicts } = checkOrder(baseOrder, s);
  assert.equal(allow, false);
  assert.equal(verdicts.find((v) => v.rule === "daily-loss-kill-switch").pass, false);
});

test("small edge is rejected", () => {
  const { allow } = checkOrder({ ...baseOrder, edge: 0.03 }, baseState);
  assert.equal(allow, false);
});

test("near-certain prices are rejected", () => {
  assert.equal(checkOrder({ ...baseOrder, price: 0.99, modelProb: 0.995, edge: 0.2 }, baseState).allow, false);
  assert.equal(checkOrder({ ...baseOrder, side: "no", price: 0.01, modelProb: 0.005, edge: 0.2 }, baseState).allow, false);
});

test("cooldown blocks rapid-fire trades", () => {
  const s = { ...baseState, lastTradeTs: NOW - 60 };
  assert.equal(checkOrder(baseOrder, s).allow, false);
});

test("expiry window blocks too-soon and too-far markets", () => {
  assert.equal(checkOrder({ ...baseOrder, endTs: NOW + 600 }, baseState).allow, false);
  assert.equal(checkOrder({ ...baseOrder, endTs: NOW + 30 * 86400 }, baseState).allow, false);
});

test("kelly sizing is capped by policy", () => {
  const s = sizeOrder({ edge: 0.4, price: 0.3, side: "yes", bankrollUsdc: 100000 });
  assert.ok(s <= DEFAULT_POLICY.maxPositionUsdc && s > 0);
  assert.equal(sizeOrder({ edge: 0, price: 0.5, side: "yes", bankrollUsdc: 1000 }), 0);
});

test("parseMarket extracts asset and strike", () => {
  assert.deepEqual(parseMarket("Will SOL close above $111 on Dec 2, 2026"), { asset: "SOL", strike: 111 });
  assert.deepEqual(parseMarket("SOL > $70 on Dec 4 20:00 UTC"), { asset: "SOL", strike: 70 });
  assert.deepEqual(parseMarket("Will SOL pass $300 in 7 days?"), { asset: "SOL", strike: 300 });
  assert.equal(parseMarket("Will it rain in Mumbai on Thu 3 Dec?"), null);
  assert.equal(parseMarket("Will SOL drop below $50?"), null);
});

test("probAbove behaves sanely", () => {
  // spot == strike, short horizon -> ~0.5 (slightly below due to -sigma^2/2 drift)
  const p = probAbove({ spot: 100, strike: 100, years: 7 / 365, vol: 0.6 });
  assert.ok(p > 0.4 && p < 0.55, `p=${p}`);
  // deep in the money -> near 1
  assert.ok(probAbove({ spot: 200, strike: 100, years: 7 / 365, vol: 0.6 }) > 0.99);
  // deep out of the money -> near 0
  assert.ok(probAbove({ spot: 50, strike: 100, years: 7 / 365, vol: 0.6 }) < 0.01);
  // expired -> deterministic
  assert.equal(probAbove({ spot: 101, strike: 100, years: 0, vol: 0.6 }), 1);
});

test("normCdf and realizedVol", () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 0.001);
  const flat = realizedVol(Array(50).fill(100));
  assert.equal(flat, 0);
});
