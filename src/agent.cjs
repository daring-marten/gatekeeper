"use strict";
/**
 * GateKeeper agent — risk-gated autonomous trader for pm-AMM prediction markets.
 *
 * Modes:
 *   node src/agent.cjs            dry-run: live devnet data, simulated fills (SDK math)
 *   node src/agent.cjs --live     signs real devnet swaps (needs devnet SOL + mUSDC)
 *   node src/agent.cjs --once     single cycle then exit
 *
 * Every cycle: fetch markets -> model probabilities -> policy check ->
 * execute (or simulate) -> settle resolved paper positions -> write state.json.
 */
const fs = require("fs");
const path = require("path");
const { Connection, PublicKey, Keypair } = require("@solana/web3.js");
const { PmAmmClient, decodeName } = require("@pm-amm/sdk");
const { priceFromReserves, estimateSwapOutput, i80f48ToNumber } = require("@pm-amm/sdk/math");
const { DEFAULT_POLICY, checkOrder, sizeOrder } = require("./policy.cjs");
const { parseMarket, marketModel } = require("./model.cjs");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const RPC = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
const STATE_PATH = path.join(__dirname, "..", "state.json");
const LIVE = process.argv.includes("--live");
const ONCE = process.argv.includes("--once");
const CYCLE_SECS = Number(process.env.CYCLE_SECS || 60);
const START_BANKROLL = Number(process.env.BANKROLL_USDC || 1000);
const SWAP_FEE = 0.02; // 2% on the USDC leg

const bn = (x) => Number(x.toString());

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    return {
      mode: LIVE ? "live" : "dry-run",
      bankrollUsdc: START_BANKROLL,
      cashUsdc: START_BANKROLL,
      positions: {}, // pda -> {name, side, tokens, costUsdc, entryPrice, endTs}
      trades: [],
      decisions: [],
      equityCurve: [],
      dailyPnlUsdc: 0,
      dayKey: new Date().toISOString().slice(0, 10),
      tradesToday: 0,
      lastTradeTs: null,
      startedAt: new Date().toISOString(),
    };
  }
}

function saveState(s) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(s, null, 2));
}

function marketPrice(a, nowTs) {
  const x = i80f48ToNumber(a.reserveYes);
  const y = i80f48ToNumber(a.reserveNo);
  const l0 = i80f48ToNumber(a.lZero);
  const rem = Math.max(1, bn(a.endTs) - nowTs);
  const lEff = l0 * Math.sqrt(rem);
  return { price: priceFromReserves(x, y, lEff), x, y, lEff };
}

function rollDay(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.dailyPnlUsdc = 0;
    state.tradesToday = 0;
  }
}

async function settleResolved(state, byPda) {
  for (const [pda, pos] of Object.entries(state.positions)) {
    const m = byPda.get(pda);
    if (!m) continue;
    const ws = Number(m.account.winningSide);
    if (ws === 0) continue;
    const won = (ws === 1 && pos.side === "yes") || (ws === 2 && pos.side === "no");
    const payout = won ? pos.tokens : 0; // 1 winning token = 1 USDC
    const pnl = payout - pos.costUsdc;
    state.cashUsdc += payout;
    state.dailyPnlUsdc += pnl;
    state.trades.push({
      ts: new Date().toISOString(), type: "settle", market: pda, name: pos.name,
      side: pos.side, tokens: pos.tokens, payoutUsdc: payout, pnlUsdc: pnl, won,
    });
    delete state.positions[pda];
  }
}

async function cycle(state, readClient, signerClient) {
  rollDay(state);
  const nowTs = Math.floor(Date.now() / 1000);
  const all = await readClient.fetchAllMarkets();
  const byPda = new Map(all.map((m) => [m.publicKey.toBase58(), m]));
  await settleResolved(state, byPda);

  const totalExposure = Object.values(state.positions).reduce((s, p) => s + p.costUsdc, 0);
  const opportunities = [];
  let executed = 0;

  const candidates = [];
  for (const m of all) {
    const a = m.account;
    const endTs = bn(a.endTs);
    if (endTs <= nowTs || Number(a.winningSide) !== 0 || a.resolved) continue;
    const name = decodeName ? decodeName(a.name) : Buffer.from(a.name).toString("utf8").replace(/\0/g, "");
    const parsed = parseMarket(name);
    if (!parsed) continue;
    candidates.push({ m, a, name, parsed, endTs });
  }
  candidates.sort((p, q) => p.endTs - q.endTs);

  for (const { m, a, name, parsed, endTs } of candidates.slice(0, 40)) {
    const pda = m.publicKey.toBase58();
    const { price, x, y, lEff } = marketPrice(a, nowTs);
    let model;
    try {
      model = await marketModel(parsed.asset, parsed.strike, endTs, nowTs);
    } catch (e) {
      continue; // no price feed for this asset
    }
    const edgeYes = model.prob - price;
    const side = edgeYes >= 0 ? "yes" : "no";
    const edge = Math.abs(edgeYes);
    const usdcIn = Math.min(
      sizeOrder({ edge, price, side, bankrollUsdc: state.cashUsdc }),
      state.cashUsdc
    );
    const order = { market: pda, side, usdcIn, price, modelProb: model.prob, edge, endTs, nowTs };
    const policyState = {
      positions: Object.fromEntries(Object.entries(state.positions).map(([k, v]) => [k, { usdcIn: v.costUsdc }])),
      totalExposureUsdc: totalExposure,
      dailyPnlUsdc: state.dailyPnlUsdc,
      tradesToday: state.tradesToday,
      lastTradeTs: state.lastTradeTs,
    };
    const { allow, verdicts } = checkOrder(order, policyState);
    const opp = {
      market: pda, name, asset: parsed.asset, strike: parsed.strike,
      spot: model.spot, vol: model.vol, price, modelProb: model.prob, edge, side,
      usdcIn, allow, verdicts, endTs,
    };
    opportunities.push(opp);
    state.decisions.unshift({ ts: new Date().toISOString(), ...opp });
    if (!allow || usdcIn <= 0) continue;

    // Execute
    const amountInMicro = Math.floor(usdcIn * 1e6);
    const est = estimateSwapOutput(x, y, lEff, amountInMicro, side);
    const tokensOut = (est.output / 1e6) * (1 - SWAP_FEE);
    let txSig = null;
    if (LIVE && signerClient) {
      const minOut = Math.floor(est.output * 0.99 * (1 - SWAP_FEE));
      txSig = await signerClient.send.swap(m.publicKey, side === "yes" ? "usdcToYes" : "usdcToNo", amountInMicro, minOut);
    }
    state.cashUsdc -= usdcIn;
    const prev = state.positions[pda];
    state.positions[pda] = {
      name, side,
      tokens: (prev?.tokens || 0) + tokensOut,
      costUsdc: (prev?.costUsdc || 0) + usdcIn,
      entryPrice: side === "yes" ? price : 1 - price,
      endTs,
    };
    state.tradesToday += 1;
    state.lastTradeTs = nowTs;
    state.trades.push({
      ts: new Date().toISOString(), type: LIVE ? "live-swap" : "sim-swap", market: pda, name,
      side, usdcIn, tokensOut, price, modelProb: model.prob, edge, txSig,
    });
    executed++;
    console.log(`[${LIVE ? "LIVE" : "SIM"}] ${side.toUpperCase()} ${usdcIn.toFixed(2)} USDC -> ${tokensOut.toFixed(2)} tokens | ${name} | edge ${(edge * 100).toFixed(1)}pts`);
  }

  const equity = state.cashUsdc + Object.values(state.positions).reduce((s, p) => s + p.costUsdc, 0);
  state.equityCurve.push({ ts: new Date().toISOString(), equityUsdc: equity });
  if (state.equityCurve.length > 500) state.equityCurve.shift();
  state.decisions = state.decisions.slice(0, 120);
  state.opportunities = opportunities.slice(0, 30);
  state.policy = DEFAULT_POLICY;
  state.updatedAt = new Date().toISOString();
  state.liveMarkets = candidates.length;
  saveState(state);
  console.log(`cycle done: ${candidates.length} parseable live markets, ${opportunities.length} evaluated, ${executed} executed, equity ${equity.toFixed(2)} USDC`);
}

(async () => {
  const conn = new Connection(RPC, { commitment: "confirmed", fetch: (...a) => fetch(...a) });
  const readClient = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
  let signerClient = null;
  if (LIVE) {
    const { AnchorProvider, Wallet } = require("@anchor-lang/core");
    const raw = JSON.parse(fs.readFileSync(process.env.KEYPAIR_PATH || "/home/hatch/workspace/makefun/makefun-keypair.json", "utf8"));
    const secret = Uint8Array.from(Array.isArray(raw) ? raw : raw.secretKey || raw.secret_key);
    const kp = Keypair.fromSecretKey(secret);
    const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
    signerClient = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
    console.log("LIVE mode, wallet:", kp.publicKey.toBase58());
  }
  const state = loadState();
  state.mode = LIVE ? "live" : "dry-run";
  do {
    try {
      await cycle(state, readClient, signerClient);
    } catch (e) {
      console.error("cycle error:", String(e).slice(0, 300));
    }
    if (!ONCE) await new Promise((r) => setTimeout(r, CYCLE_SECS * 1000));
  } while (!ONCE);
})().catch((e) => { console.error(e); process.exit(1); });
