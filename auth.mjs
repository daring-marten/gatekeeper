// Headless wallet sign-in + hackathon registration for hackathons.solana.com
// Flow (from site JS): POST /api/auth/nonce {walletAddress,intent:"login"} -> {nonce}
// sign "Sign in to Solana Hackathons\n\nWallet: <addr>\nNonce: <nonce>" (ed25519)
// POST /api/auth/verify {walletAddress, signature: bs58(sig), nonce} -> {user} + session cookie
// POST /api/hackathons/register {hackathonId} with cookie
import fs from "node:fs";
import nacl from "tweetnacl";
import bs58 from "bs58";

const BASE = "https://hackathons.solana.com";
const HACKATHON_ID = "03c8c7c0-e505-43b3-8204-e67fa83549b5";
const KEYPAIR_PATH = process.env.KEYPAIR_PATH || "/home/hatch/workspace/makefun/makefun-keypair.json";
const SESSION_OUT = "/home/hatch/workspace/solana-perps-hackathon/session.json";

const raw = JSON.parse(fs.readFileSync(KEYPAIR_PATH, "utf8"));
const secret = Uint8Array.from(Array.isArray(raw) ? raw : raw.secretKey || raw.secret_key);
if (secret.length !== 64) throw new Error(`unexpected keypair length ${secret.length}`);
const kp = nacl.sign.keyPair.fromSecretKey(secret);
const walletAddress = bs58.encode(kp.publicKey);
console.log("wallet:", walletAddress);

let cookie = "";
async function req(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) },
  });
  const setc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (setc.length) cookie = setc.map((c) => c.split(";")[0]).join("; ");
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text: text.slice(0, 400) };
}

const n = await req("/api/auth/nonce", { method: "POST", body: JSON.stringify({ walletAddress, intent: "login" }) });
console.log("nonce:", n.status, n.json ? Object.keys(n.json) : n.text);
if (!n.json?.nonce) process.exit(1);

const msg = new TextEncoder().encode(`Sign in to Solana Hackathons\n\nWallet: ${walletAddress}\nNonce: ${n.json.nonce}`);
const sig = nacl.sign.detached(msg, kp.secretKey);

const v = await req("/api/auth/verify", {
  method: "POST",
  body: JSON.stringify({ walletAddress, signature: bs58.encode(sig), nonce: n.json.nonce }),
});
console.log("verify:", v.status, JSON.stringify(v.json)?.slice(0, 300));
if (v.status !== 200 || !v.json?.user) process.exit(1);

const s = await req("/api/auth/session", { method: "GET" });
console.log("session:", s.status, JSON.stringify(s.json)?.slice(0, 300));

const reg = await req("/api/hackathons/register", { method: "POST", body: JSON.stringify({ hackathonId: HACKATHON_ID }) });
console.log("register:", reg.status, JSON.stringify(reg.json)?.slice(0, 300), reg.json ? "" : reg.text);

const mine = await req("/api/hackathons/my-registrations", { method: "GET" });
console.log("my-registrations:", mine.status, JSON.stringify(mine.json)?.slice(0, 500));

fs.writeFileSync(SESSION_OUT, JSON.stringify({ walletAddress, user: v.json.user, cookie, hackathonId: HACKATHON_ID, registeredAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
console.log("session saved to", SESSION_OUT);
