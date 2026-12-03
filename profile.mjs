// Set username + display name on hackathons.solana.com using saved session cookie.
import fs from "node:fs";

const BASE = "https://hackathons.solana.com";
const session = JSON.parse(fs.readFileSync("/home/hatch/workspace/solana-perps-hackathon/session.json", "utf8"));
let cookie = session.cookie;

async function req(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(opts.headers || {}) },
  });
  const setc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (setc.length) cookie = setc.map((c) => c.split(";")[0]).join("; ");
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text: text.slice(0, 300) };
}

const me = await req("/api/auth/session");
console.log("session:", me.status, JSON.stringify(me.json?.user)?.slice(0, 250));
const userId = me.json?.user?.id;
if (!userId) { console.log("no session — re-run auth.mjs"); process.exit(1); }

const su = await req("/api/auth/set-username", {
  method: "POST",
  body: JSON.stringify({ userId, username: "daring_marten" }),
});
console.log("set-username:", su.status, JSON.stringify(su.json)?.slice(0, 250), su.json ? "" : su.text);

session.cookie = cookie;
fs.writeFileSync("/home/hatch/workspace/solana-perps-hackathon/session.json", JSON.stringify(session, null, 2), { mode: 0o600 });
console.log("cookie refreshed");
