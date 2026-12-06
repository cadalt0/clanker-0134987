#!/usr/bin/env bash
# BASE SEPOLIA ONLY (chain 84532). Deploys the ERC-4337 wallet + QuantumSwapGuard stack.
#
#   DRY_RUN=1 script/deploy-base-sepolia-wallet.sh <stage>   simulate against live state, print gas/ETH estimate
#             script/deploy-base-sepolia-wallet.sh <stage>   broadcast
#
#   stage:  preflight | infra | chainlink | fault | real
#     infra      factory + trusted router + qUSD/qETH test tokens (reuses EntryPoint, verifier, helper, PoolManager)
#     chainlink  QuantumSwapGuardHook + NEW pool, valued by the genuine Chainlink USDC/USD and ETH/USD feeds
#     fault      QuantumSwapGuardHook + NEW pool valued by FaultInjectableAggregator test feeds (NOT Chainlink)
#     real       QuantumSwapGuardHook + NEW pool of REAL Circle USDC / WETH9, valued by the genuine Chainlink feeds
#
# The deployer key is read from $CLANKER_KEY_DIR/base-sepolia-evm.json (default ~/.clanker-0134987/keys) and is
# never printed. Refuses any chain other than 84532. Never run against mainnet.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$PATH:$HOME/.foundry/bin"
RPC_URL="${RPC_URL:-https://sepolia.base.org}"
KEYS="${CLANKER_KEY_DIR:-$HOME/.clanker-0134987/keys}"
STAGE="${1:?stage: preflight|infra|chainlink|fault|real}"

[[ "$(cast chain-id --rpc-url "$RPC_URL")" == 84532 ]] || { echo "refusing: RPC is not Base Sepolia (84532)" >&2; exit 1; }
[[ -f artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json ]] || script/build-verifier.sh >/dev/null
[[ -f artifacts/entrypoint/EntryPoint.sol/EntryPoint.json ]] || script/build-entrypoint.sh >/dev/null
forge build >/dev/null 2>&1

if [[ "$STAGE" == preflight ]]; then exec python3 -I script/preflight-base-sepolia.py; fi
python3 -I script/preflight-base-sepolia.py >/dev/null || { echo "preflight failed: run '$0 preflight'" >&2; exit 1; }

DEPLOYER_PRIVATE_KEY=$(jq -r '(.data // .)[0].private_key' "$KEYS/base-sepolia-evm.json")
export DEPLOYER_PRIVATE_KEY
DEPLOYER=$(cast wallet address "$DEPLOYER_PRIVATE_KEY")
BAL=$(cast balance "$DEPLOYER" --rpc-url "$RPC_URL")
echo "== deployer $DEPLOYER balance $(cast from-wei "$BAL") ETH"
(( $(python3 -I -c "print(int($BAL < 5*10**15))") )) && { echo "need >= 0.005 Base Sepolia ETH" >&2; exit 2; }

FLAGS=(--rpc-url "$RPC_URL" --slow)
if [[ "${DRY_RUN:-0}" != 1 ]]; then FLAGS+=(--broadcast); else echo "== DRY RUN (simulation only, nothing is sent)"; fi

run() { # script contract
  local out
  out=$(forge script "$1" "${FLAGS[@]}" 2>&1) || { echo "$out" | grep -v "^warning\|│\|━" | tail -25 >&2; exit 1; }
  echo "$out" | grep -E "Estimated total gas used|Estimated amount required|hook:|factory:|router :|pool id|0x[0-9a-f]{64}$" || true
}

initial_tick() { # args: usdToken ethToken ; prints the pool tick (sorted currency order) matching the live Chainlink ETH/USD answer
  python3 -I - "$1" "$2" "$RPC_URL" <<'EOF'
import json, math, subprocess, sys, os
qusd, qeth, rpc = sys.argv[1:4]
cast = os.path.expanduser("~/.foundry/bin/cast")
out = subprocess.run([cast, "call", "0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1", "latestRoundData()(uint80,int256,uint256,uint256,uint80)", "--rpc-url", rpc], capture_output=True, text=True, check=True).stdout.split("\n")
eth_usd = int(out[1].split(" ")[0]) / 1e8
usd_is_c0 = int(qusd, 16) < int(qeth, 16)
price = 1e12 / eth_usd if usd_is_c0 else eth_usd / 1e12   # raw token1 per raw token0 (qUSD 6 dec, qETH 18 dec)
print(round(math.log(price) / math.log(1.0001)))
EOF
}

case "$STAGE" in
  infra)
    run script/DeployWalletInfraBaseSepolia.s.sol:DeployWalletInfraBaseSepolia ;;
  chainlink|fault|real)
    S1=deployments/base-sepolia-wallet-stage1.json
    [[ -f $S1 ]] || { echo "run stage 'infra' first" >&2; exit 1; }
    [[ "$(cast code "$(jq -r .accountFactory $S1)" --rpc-url "$RPC_URL")" != 0x ]] || { echo "stage 1 contracts not on chain yet (deploy 'infra' for real first)" >&2; exit 1; }
    if [[ "$STAGE" == real ]]; then
      TICK=$(initial_tick 0x036CbD53842c5426634e7929541eC2318f3dCF7e 0x4200000000000000000000000000000000000006)
    else
      TICK=$(initial_tick "$(jq -r .qUSD $S1)" "$(jq -r .qETH $S1)")
    fi
    echo "== initial pool tick $TICK (from live Chainlink ETH/USD)"
    POOL_KIND=$STAGE INITIAL_TICK=$TICK OUT=deployments/base-sepolia-wallet-pool-$STAGE.json \
      run script/DeployGuardPoolBaseSepolia.s.sol:DeployGuardPoolBaseSepolia ;;
  *) echo "unknown stage $STAGE" >&2; exit 1 ;;
esac
