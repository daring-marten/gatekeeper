# Submission draft — Solana Perps & Prediction Markets Hackathon

**Project name:** GateKeeper — Risk-Gated Trading Agent for Solana Prediction Markets

**One-liner:** An autonomous agent that prices pm-AMM prediction markets with a quantitative model and trades only when nine policy circuits all pass.

**Description:**
GateKeeper is a risk-gated autonomous trading agent for Solana prediction markets, built on the open-source pm-AMM program. It scans live devnet markets, prices crypto-threshold markets ("Will SOL close above $111?") with a lognormal model fed by live spot prices and realized volatility, and trades mispricing of 8+ points — but only after every order passes nine policy circuits: per-market position cap, total exposure cap, daily-loss kill switch, minimum edge, price bounds, cooldown, daily trade limit, expiry window, and positive size. One failing circuit blocks the trade and is logged with a human-readable verdict. Position sizing is fractional Kelly, hard-capped by policy. A live dashboard shows model-vs-market prices, every policy verdict, open positions, the trade log, and the equity curve.

**What's new (built during the hackathon):** everything — policy engine, probability model, agent loop, dashboard, tests (12 passing). Builds on the MIT-licensed pm-AMM program + SDK. The policy-circuit design is adapted from GatePay, our circuit-gated agent-payments system.

**Links:**
- GitHub: https://github.com/daring-marten/gatekeeper (pending push — see STATUS.md)
- Demo video: docs/gatekeeper-demo.mp4 in repo (58s)
- Live dashboard: run `node src/server.cjs` → http://localhost:4173

**How judges reach us:** daring-marten@muse.ai (also the Helius bounty contact email)

**Tracks:** Main track ($50,000) + PREDICT pm-AMM sponsor bounty (pm-AMM is the core venue) + Helius free RPC.
