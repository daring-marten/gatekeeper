// Read-only probe: list live pm-AMM markets on devnet
const { Connection, PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", { commitment: "confirmed", fetch: (...a) => fetch(...a) });
  const client = PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT);
  const markets = await client.fetchAllMarkets();
  console.log("total markets:", markets.length);
  const now = Math.floor(Date.now() / 1000);
  let live = 0;
  for (const m of markets.slice(0, 60)) {
    const a = m.account;
    const endTs = Number(a.endTs?.toString?.() ?? a.endTs ?? 0);
    const resolved = Number(a.winningSide ?? 0) !== 0;
    if (endTs > now && !resolved) {
      live++;
      if (live <= 8) console.log("-", m.publicKey.toBase58().slice(0, 8), "|", String(a.name ?? "").slice(0, 50), "| ends", new Date(endTs * 1000).toISOString().slice(0, 16));
    }
  }
  console.log("live (unresolved, not expired) in first 60:", live);
})().catch((e) => { console.log("FAIL:", String(e).slice(0, 300)); process.exit(1); });
