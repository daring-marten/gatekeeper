#!/bin/bash
# Retry pm-AMM devnet faucet hourly until SOL arrives, then start GateKeeper in live mode.
W=Gq7VayurrFriPdLdUTuWfFDprKNoeuTBTpoqPPS1V2oX
cd ~/workspace/solana-perps-hackathon/app
for i in $(seq 1 12); do
  SOL=$(curl -sk https://api.devnet.solana.com -H 'Content-Type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getBalance\",\"params\":[\"$W\"]}" | python3 -c "import sys,json;print(json.load(sys.stdin)['result']['value'])" 2>/dev/null)
  echo "$(date -Is) attempt $i SOL lamports=$SOL" >> faucet-retry.log
  if [ -n "$SOL" ] && [ "$SOL" -gt 0 ] 2>/dev/null; then
    echo "$(date -Is) SOL received, starting live agent" >> faucet-retry.log
    pkill -f 'node src/agent.cjs' || true
    sleep 2
    KEYPAIR_PATH=~/workspace/makefun/makefun-keypair.json CYCLE_SECS=45 nohup node src/agent.cjs --live >> agent-live.log 2>&1 &
    echo "live agent pid $!" >> faucet-retry.log
    exit 0
  fi
  curl -sk -X POST https://pm-amm-devnet.vercel.app/api/faucet -H 'content-type: application/json' -d "{\"wallet\":\"$W\"}" >> faucet-retry.log 2>&1
  echo "" >> faucet-retry.log
  sleep 3900
done
echo "$(date -Is) gave up after 12 attempts" >> faucet-retry.log
