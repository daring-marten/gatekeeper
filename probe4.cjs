// Calibrate L_eff: try hypotheses against live market accounts
const { Connection, PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");
const { priceFromReserves, i80f48ToNumber } = require("@pm-amm/sdk/math");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const bn = (x) => Number(x.toString());

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", { commitment: "confirmed", fetch: (...a) => fetch(...a) });
  const client = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
  const markets = await client.fetchAllMarkets();
  const now = Math.floor(Date.now() / 1000);
  let shown = 0;
  for (const m of markets) {
    const a = m.account;
    const endTs = bn(a.endTs), startTs = bn(a.startTs);
    if (endTs <= now || Number(a.winningSide) !== 0) continue;
    const x = i80f48ToNumber(a.reserveYes), y = i80f48ToNumber(a.reserveNo);
    const l0 = i80f48ToNumber(a.lZero);
    const rem = endTs - now, dur = Math.max(1, endTs - startTs);
    const name = Buffer.from(a.name).toString("utf8").replace(/\0/g, "").slice(0, 40);
    const pA = priceFromReserves(x, y, l0 * Math.sqrt(rem));
    const pB = priceFromReserves(x, y, l0 * Math.sqrt(rem / dur));
    const pC = priceFromReserves(x, y, l0);
    console.log(`${name} | seed=${a.initialPriceBps} x=${x.toFixed(1)} y=${y.toFixed(1)} L0=${l0.toFixed(3)} rem=${rem}s | A=${pA.toFixed(3)} B=${pB.toFixed(3)} C=${pC.toFixed(3)}`);
    if (++shown >= 10) break;
  }
})().catch((e) => { console.log("FAIL:", String(e).slice(0, 300)); process.exit(1); });
