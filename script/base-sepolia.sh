#!/usr/bin/env bash
# Base Sepolia (chain 84532) deployment + demonstration, against Uniswap's official v4 deployment.
#
#   script/base-sepolia.sh            deploy (if not yet deployed), then run the fee-update demo + swap
#   REDEPLOY=1 script/base-sepolia.sh  force a fresh deployment (new tokens, new pool, new hook)
#
# Keys (generated once, never committed; kept off the repository volume):
#   $CLANKER_KEY_DIR/base-sepolia-evm.json    deployer [0] and submitter [1] EVM accounts (cast wallet new)
#   $CLANKER_KEY_DIR/base-sepolia-mldsa.json  the PERMANENT ML-DSA-44 key for the Base Sepolia hook
# CLANKER_KEY_DIR defaults to ~/.clanker-0134987/keys.
#
# TESTNET ONLY. The script refuses to run against any chain other than 84532.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$PATH:$HOME/.foundry/bin"
RPC_URL="${RPC_URL:-https://sepolia.base.org}"
KEYS="${CLANKER_KEY_DIR:-$HOME/.clanker-0134987/keys}"
DEPLOYMENTS=deployments/base-sepolia.json
PUBKEY=deployments/base-sepolia-mldsa-public-key.hex
MIN_BALANCE_WEI=2000000000000000 # 0.002 ETH

[[ "$(cast chain-id --rpc-url "$RPC_URL")" == 84532 ]] || { echo "refusing: RPC is not Base Sepolia (84532)" >&2; exit 1; }
[[ -f "$KEYS/base-sepolia-evm.json" && -f "$KEYS/base-sepolia-mldsa.json" ]] || { echo "missing keys in $KEYS" >&2; exit 1; }
[[ -f artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json ]] || script/build-verifier.sh >/dev/null

DEPLOYER_KEY=$(jq -r '(.data // .)[0].private_key' "$KEYS/base-sepolia-evm.json")
SUBMITTER_KEY=$(jq -r '(.data // .)[1].private_key' "$KEYS/base-sepolia-evm.json")
DEPLOYER=$(cast wallet address "$DEPLOYER_KEY"); SUBMITTER=$(cast wallet address "$SUBMITTER_KEY")

# The public key file must belong to the key file we will sign with.
[[ "$(node signer/cli.mjs info --key "$KEYS/base-sepolia-mldsa.json" | jq -r .publicKeyHash)" == \
   "$(node -e "import('./signer/src/message.mjs').then(m=>{const fs=require('fs');console.log(m.toHex(m.keccak256(m.fromHex(fs.readFileSync('$PUBKEY','utf8').trim()))))})")" ]] \
  || { echo "public key file does not match the ML-DSA key file" >&2; exit 1; }

BAL=$(cast balance "$DEPLOYER" --rpc-url "$RPC_URL")
echo "== deployer $DEPLOYER balance $(cast from-wei "$BAL") ETH"
if (( $(python3 -I -c "print(int($BAL < $MIN_BALANCE_WEI))") )); then
  echo "Fund the deployer with at least 0.002 Base Sepolia ETH (testnet faucet), then rerun." >&2
  exit 2
fi

HOOK=$(jq -r '.hook // empty' "$DEPLOYMENTS" 2>/dev/null || true)
if [[ -z "$HOOK" || "${REDEPLOY:-0}" == 1 || "$(cast code "$HOOK" --rpc-url "$RPC_URL")" == 0x ]]; then
  echo "== deploying to Base Sepolia (official Uniswap v4 PoolManager 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408)"
  DEPLOYER_PRIVATE_KEY=$DEPLOYER_KEY MLDSA_PUBLIC_KEY_FILE=$PUBKEY MIN_UPDATE_INTERVAL=60 \
    forge script script/DeployQuantumGuard.s.sol --rpc-url "$RPC_URL" --broadcast --slow -q
  echo "== deployment transactions"
  script/gas-report.sh broadcast/DeployQuantumGuard.s.sol/84532/run-latest.json "$DEPLOYMENTS"
else
  echo "== existing deployment: hook $HOOK"
fi

if (( $(python3 -I -c "print(int($(cast balance "$SUBMITTER" --rpc-url "$RPC_URL") < 500000000000000))") )); then
  echo "== funding submitter $SUBMITTER (an ordinary account with no authority; it only pays gas)"
  cast send "$SUBMITTER" --value 0.001ether --private-key "$DEPLOYER_KEY" --rpc-url "$RPC_URL" >/dev/null
fi

echo "== ML-DSA-authorised fee update + rejection demos (rejections recorded on-chain)"
RPC_URL=$RPC_URL DEPLOYMENTS=$DEPLOYMENTS MLDSA_KEY_FILE="$KEYS/base-sepolia-mldsa.json" \
  SUBMITTER_PRIVATE_KEY=$SUBMITTER_KEY RECORD_FAILED_TXS=1 script/demo-fee-update.sh

echo "== swap at the new fee (official PoolSwapTest)"
DEPLOYMENTS_FILE=$DEPLOYMENTS SWAPPER_PRIVATE_KEY=$DEPLOYER_KEY \
  forge script script/Swap.s.sol --rpc-url "$RPC_URL" --broadcast 2>&1 | grep -E "LP fee in force|amount (in|out)"
echo "   swap tx: $(jq -r '.receipts[-1].transactionHash' broadcast/Swap.s.sol/84532/run-latest.json)"
echo "== done. Explorer: https://sepolia.basescan.org/address/$(jq -r .hook $DEPLOYMENTS)"
