// Probe 2: airdrop + Drift devnet client init (web3.js v3 compat check)
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { initialize, DriftClient, Wallet } from "@drift-labs/sdk";

const raw = JSON.parse(fs.readFileSync("/home/hatch/workspace/makefun/makefun-keypair.json", "utf8"));
const secret = Uint8Array.from(Array.isArray(raw) ? raw : raw.secretKey || raw.secret_key);
const kp = Keypair.fromSecretKey(secret);
const conn = new Connection("https://api.devnet.solana.com", { commitment: "confirmed", fetch: (...a) => fetch(...a) });

let bal = Number(await conn.getBalance(kp.publicKey));
console.log("SOL:", bal / LAMPORTS_PER_SOL);
if (bal < 0.5 * LAMPORTS_PER_SOL) {
  for (const amt of [2, 1, 0.5]) {
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, amt * LAMPORTS_PER_SOL);
      const bh = await conn.getLatestBlockhash();
      await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
      console.log(`airdrop ${amt} ok`);
      break;
    } catch (e) {
      console.log(`airdrop ${amt} failed:`, String(e).slice(0, 140));
    }
  }
  bal = Number(await conn.getBalance(kp.publicKey));
  console.log("SOL now:", bal / LAMPORTS_PER_SOL);
}

const cfg = initialize({ env: "devnet" });
console.log("DRIFT_PROGRAM_ID:", String(cfg.DRIFT_PROGRAM_ID));
console.log("USDC_MINT:", String(cfg.USDC_MINT_ADDRESS));
console.log("faucet keys:", Object.keys(cfg).filter((k) => /faucet/i.test(k)));

try {
  const wallet = new Wallet(kp);
  const dc = new DriftClient({ connection: conn, wallet, env: "devnet" });
  await dc.subscribe();
  console.log("DriftClient subscribed. Markets:", dc.getPerpMarketAccounts().length, "perp,", dc.getSpotMarketAccounts().length, "spot");
  const sol = dc.getPerpMarketAccount(0);
  console.log("market0:", sol ? Buffer.from(sol.name).toString().replace(/\0/g, "") : "none");
  await dc.unsubscribe();
} catch (e) {
  console.log("DriftClient failed:", String(e).slice(0, 400));
}
