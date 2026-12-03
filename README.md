# GateKeeper ⛨

**A risk-gated autonomous trading agent for Solana prediction markets.**

GateKeeper scans live [pm-AMM](https://predict-pm-amm.dev) prediction markets, prices crypto-threshold markets with a quantitative model, and trades only when the model finds real mispricing — and only when **nine policy circuits** all pass. The agent cannot argue with a gate.

Built for the **Solana Perps & Prediction Markets Hackathon** (Dec 2026). Runs on Solana devnet against the real pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, mock USDC). The same program runs on mainnet with real USDC.

![dashboard](docs/dashboard.png)

## Why

Prediction markets are mispriced constantly — especially threshold markets ("Will SOL close above $111?") seeded by humans at round numbers. A bot can price those objectively. But an unconstrained bot is a liability: one bad streak, one fat-fingered size, one illiquid market, and the bankroll is gone.

GateKeeper's answer is **policy as circuits**: every order is evaluated by nine independent rules. A single failure blocks the trade and is logged with a human-readable verdict. Risk limits aren't settings the agent can talk its way around — they're gates.

## How it works

```
devnet markets ──► parse ──► model ──► policy ──► execute ──► settle
 (pm-AMM SDK)    threshold   lognormal   9 circuits   swap /      claim at
                 markets     P(S>K)      must pass    simulate    resolution
```

1. **Scan** — fetch all live pm-AMM markets via `@pm-amm/sdk` (read-only client). Parse crypto-threshold markets from their names (`SOL > $70`, `Will BTC close above $61k…`).
2. **Model** — for each, estimate the true probability with a lognormal model: live spot + 7-day realized volatility from Kraken public OHLC (CoinGecko fallback). Market price comes from the pm-AMM invariant: `P = Φ((y−x)/L_eff)`, `L_eff = L₀·√(T−t)`.
3. **Gate** — if |model − market| ≥ 8 points, size the trade with fractional Kelly, then run the policy engine:

   | Circuit | Rule |
   |---|---|
   | position-cap | ≤ 25 USDC per market |
   | total-exposure | ≤ 100 USDC across all markets |
   | daily-loss-kill-switch | stop for the day at −20 USDC |
   | min-edge | model must disagree by ≥ 8 points |
   | price-bounds | only buy between 3% and 97% |
   | cooldown | ≥ 300 s between trades |
   | daily-trade-limit | ≤ 20 trades/day |
   | expiry-window | 1 h – 14 d to expiry |
   | positive-size | size > 0 |

4. **Execute** — dry-run mode simulates fills with the SDK's own swap math (2% fee applied); `--live` signs real devnet swaps with slippage-protected `minOutput`.
5. **Settle** — resolved markets pay 1 USDC per winning token; PnL feeds the kill switch.

## Run it

```bash
npm install
npm test                  # 12 unit tests: policy engine + model
node src/agent.cjs        # dry-run agent (live data, simulated fills)
node src/server.cjs       # dashboard on http://localhost:4173

# live devnet trading (needs devnet SOL + mock USDC in the wallet):
KEYPAIR_PATH=/path/to/keypair.json node src/agent.cjs --live
```

Environment: `SOLANA_RPC`, `CYCLE_SECS` (default 60), `BANKROLL_USDC` (default 1000).

## What's new (hackathon build)

Everything in this repo was built during the hackathon: the policy engine, the probability model, the agent loop, the dashboard, and the tests. It builds on the open-source pm-AMM program + SDK (MIT) — no Rust required. The policy-circuit design is adapted from GatePay, our circuit-gated agent-payments system for EVM chains.

## Layout

```
src/policy.cjs   policy engine (pure, unit-tested)
src/model.cjs    market parser + lognormal probability model + price feeds
src/agent.cjs    main loop: scan → model → gate → execute → settle
src/server.cjs   dashboard server (state.json → /api/state)
public/          dashboard UI
test/            node:test suites
```

## License

MIT
