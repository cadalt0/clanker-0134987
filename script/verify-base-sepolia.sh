#!/usr/bin/env bash
# Source-verifies the Base Sepolia deployment on Blockscout (no API key needed). Set
# ETHERSCAN_API_KEY to additionally verify on Basescan (Etherscan v2 API).
#
# Not source-verifiable by design: the Keccak-f[1600] helper and the public-key blob are raw
# runtime bytecode. Check them by hash instead:
#   helper: keccak256(code) == 0x4afb4435...817b (pinned in MLDSA44Verifier and QuantumGuardHook)
#   blob:   keccak256(code) == keccak256(prepare.py(public key)); see README "Verify the key yourself".
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$PATH:$HOME/.foundry/bin"
D=deployments/base-sepolia.json
BS=(--verifier blockscout --verifier-url https://base-sepolia.blockscout.com/api/ --chain 84532)
RPC_URL="${RPC_URL:-https://sepolia.base.org}"

verify() { # args passed through to forge verify-contract
  forge verify-contract "$@" "${BS[@]}" --watch || echo "   (blockscout verification failed for $1)"
  if [[ -n "${ETHERSCAN_API_KEY:-}" ]]; then
    forge verify-contract "$@" --chain 84532 --etherscan-api-key "$ETHERSCAN_API_KEY" --watch || true
  fi
}

HOOK=$(jq -r .hook $D)
# Constructor args = CREATE2 call data minus the 32-byte salt and the creation code.
CREATION=$(jq -r '.bytecode.object' out/QuantumGuardHook.sol/QuantumGuardHook.json)
INPUT=$(jq -r --arg h "${HOOK,,}" '.transactions[] | select(.transaction.to != null and (.transaction.to|ascii_downcase) == "0x4e59b44847b379578588920ca78fbf26c0b4956c") | .transaction.input' \
  broadcast/DeployQuantumGuard.s.sol/84532/run-latest.json | head -1)
ARGS=0x${INPUT:$((2 + 64 + ${#CREATION} - 2))}

echo "== QuantumGuardHook $HOOK"
verify "$HOOK" src/QuantumGuardHook.sol:QuantumGuardHook --constructor-args "$ARGS" \
  --compiler-version 0.8.26 --num-of-optimizations 44444444 --via-ir --evm-version cancun

echo "== MLDSA44Verifier $(jq -r .mldsaVerifier $D) (upstream config: solc 0.8.30, via-IR, 10000 runs, osaka)"
verify "$(jq -r .mldsaVerifier $D)" src/MLDSA44Verifier.sol:MLDSA44Verifier --root lib/evm-ml-dsa-verifier \
  --constructor-args "$(cast abi-encode 'f(address)' "$(jq -r .keccakHelper $D)")" \
  --compiler-version 0.8.30 --num-of-optimizations 10000 --via-ir --evm-version osaka

for t in currency0 currency1; do
  A=$(jq -r .$t $D)
  NAME=$(cast call "$A" "name()(string)" --rpc-url "$RPC_URL"); SYM=$(cast call "$A" "symbol()(string)" --rpc-url "$RPC_URL")
  echo "== test token $A $NAME"
  verify "$A" lib/v4-core/lib/solmate/src/test/utils/mocks/MockERC20.sol:MockERC20 \
    --constructor-args "$(cast abi-encode 'f(string,string,uint8)' "${NAME//\"/}" "${SYM//\"/}" 18)" \
    --compiler-version 0.8.26 --num-of-optimizations 44444444 --via-ir --evm-version cancun
done

echo "== raw-bytecode contracts (hash-checked, not source-verifiable)"
for k in keccakHelper pkBlob; do
  A=$(jq -r .$k $D); echo "   $k $A codehash $(cast codehash "$A" --rpc-url "$RPC_URL")"
done

# forge verify-contract can exit 0 on explorer rate limits (Blockscout throttles bursts). Report the
# explorer's actual state per source-verifiable contract; rerun the script for any that say NOT verified.
echo "== Blockscout verification status"
sleep 20
for k in hook mldsaVerifier currency0 currency1; do
  A=$(jq -r .$k $D)
  S=$(curl -s "https://base-sepolia.blockscout.com/api/v2/smart-contracts/$A" | jq -r 'if .is_verified then (if .is_fully_verified then "verified (full match)" else "verified (partial match: metadata hash disabled)" end) else "NOT verified" end')
  printf "   %-14s %s  %s\n" "$k" "$A" "$S"
  sleep 4
done
