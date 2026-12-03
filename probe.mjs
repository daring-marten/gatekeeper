// Probe: devnet SOL balance/airdrop + Drift devnet config + faucet discovery
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { initialize } from "@drift-labs/sdk";

const raw = JSON.parse(fs.readFileSync("/home/hatch/workspace/makefun/makefun-keypair.json", "utf8"));
const secret = Uint8Array.from(Array.isArray(raw) ? raw : raw.secretKey || raw.secret_key);
const kp = Keypair.fromSecretKey(secret);
const conn = new Connection("https://api.devnet.solana.com", "confirmed");

let bal = await conn.getBalance(kp.publicKey);
console.log("devnet SOL balance:", bal / LAMPORTS_PER_SOL);
if (bal < 0.5 * LAMPORTS_PER_SOL) {
  for (const amt of [2, 1, 0.5]) {
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, amt * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
      console.log(`airdrop ${amt} SOL ok:`, sig);
      break;
    } catch (e) {
      console.log(`airdrop ${amt} failed:`, String(e).slice(0, 160));
    }
  }
  bal = await conn.getBalance(kp.publicKey);
  console.log("devnet SOL balance now:", bal / LAMPORTS_PER_SOL);
}

const cfg = initialize({ env: "devnet" });
console.log("DRIFT_PROGRAM_ID:", cfg.DRIFT_PROGRAM_ID);
console.log("USDC_MINT_ADDRESS:", cfg.USDC_MINT_ADDRESS);
console.log("config keys with faucet:", Object.keys(cfg).filter((k) => /faucet/i.test(k)));
