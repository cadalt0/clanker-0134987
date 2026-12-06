#!/usr/bin/env bash
# Local end-to-end demonstration on Anvil:
#   official Uniswap v4 PoolManager + routers (from pinned v4-core) -> ML-DSA verifier stack ->
#   QuantumGuard hook (pool created in its constructor) -> liquidity + swap -> ML-DSA-signed fee
#   update -> rejection demos -> swap at the new fee.
#
# FORK_URL=https://sepolia.base.org runs the same flow on an Anvil fork of Base Sepolia, against
# Uniswap's real deployed PoolManager and routers (no public transactions; artifacts kept separate).
#
# Everything here is DISPOSABLE: fresh EVM accounts (funded from Anvil's public dev account) and a
# fresh ML-DSA-44 key, written to $CLANKER_KEY_DIR/local (default ~/.clanker-0134987/keys/local; kept
# off the repository volume, which may not enforce file permissions). Never reuse them on any public network.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$PATH:$HOME/.foundry/bin"
RPC_URL=http://127.0.0.1:8545
ANVIL_DEV_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 # Anvil's well-known account #0

KEYS="${CLANKER_KEY_DIR:-$HOME/.clanker-0134987/keys}/local"
mkdir -p "$KEYS" deployments && chmod 700 "$KEYS"
[[ -f artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json ]] || script/build-verifier.sh >/dev/null

NET=local; ANVIL_ARGS=(--port 8545 --chain-id 31337 --silent)
if [[ -n "${FORK_URL:-}" ]]; then
  NET=local-fork-base-sepolia; ANVIL_ARGS=(--port 8545 --fork-url "$FORK_URL" --silent)
  export FOUNDRY_BROADCAST=broadcast-fork
fi
DEPLOYMENTS_OUT=deployments/$NET.json

echo "== starting anvil ($NET)"
anvil "${ANVIL_ARGS[@]}" &
ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null || true' EXIT
for _ in $(seq 50); do cast block-number --rpc-url $RPC_URL >/dev/null 2>&1 && break; sleep 0.2; done

echo "== disposable EVM accounts"
(umask 077; cast wallet new --number 2 --json > "$KEYS/evm.json")
DEPLOYER_KEY=$(jq -r '(.data // .)[0].private_key' $KEYS/evm.json)
SUBMITTER_KEY=$(jq -r '(.data // .)[1].private_key' $KEYS/evm.json)
for k in "$DEPLOYER_KEY" "$SUBMITTER_KEY"; do
  a=$(cast wallet address "$k")
  cast send "$a" --value 100ether --private-key $ANVIL_DEV_KEY --rpc-url $RPC_URL >/dev/null
  echo "   funded $a"
done

echo "== fresh ML-DSA-44 key (local, disposable)"
node signer/cli.mjs keygen --out $KEYS/mldsa.json --force | jq '{publicKeyHash, largeT1Coeffs, seedRederived, blobCodehash}'
node signer/cli.mjs info --key $KEYS/mldsa.json --write-pk deployments/local-mldsa-public-key.hex >/dev/null

echo "== deploying (official v4 core + verifier + hook + liquidity + swap)"
DEPLOYER_PRIVATE_KEY=$DEPLOYER_KEY MLDSA_PUBLIC_KEY_FILE=deployments/local-mldsa-public-key.hex MIN_UPDATE_INTERVAL=60 \
  DEPLOYMENTS_OUT=$DEPLOYMENTS_OUT \
  forge script script/DeployQuantumGuard.s.sol --rpc-url $RPC_URL --broadcast --slow -q

echo "== deployment gas (from broadcast receipts)"
CHAIN=$(cast chain-id --rpc-url $RPC_URL)
script/gas-report.sh "${FOUNDRY_BROADCAST:-broadcast}/DeployQuantumGuard.s.sol/$CHAIN/run-latest.json" "$DEPLOYMENTS_OUT"

echo "== ML-DSA-authorised fee update + rejection demos"
RPC_URL=$RPC_URL DEPLOYMENTS=$DEPLOYMENTS_OUT MLDSA_KEY_FILE=$KEYS/mldsa.json \
  SUBMITTER_PRIVATE_KEY=$SUBMITTER_KEY LOCAL_TIME_TRAVEL=1 RECORD_FAILED_TXS=1 script/demo-fee-update.sh

echo "== swap at the new fee"
DEPLOYMENTS_FILE=$DEPLOYMENTS_OUT SWAPPER_PRIVATE_KEY=$DEPLOYER_KEY \
  forge script script/Swap.s.sol --rpc-url $RPC_URL --broadcast 2>&1 | grep -E "LP fee in force|amount (in|out)"

echo "== local end-to-end demo complete"
