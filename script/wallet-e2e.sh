#!/usr/bin/env bash
# LOCAL ANVIL ONLY: end-to-end demo of the ERC-4337 ML-DSA-44 smart wallet on a genuine Uniswap v4 pool
# guarded by the $10,000 trade-authorisation hook.
#
#   1. new ML-DSA-44 wallet key (local)        2. wallet deployed, public key registered permanently
#   3. native transfer via ML-DSA UserOp        4. $100 swap (no trade signature needed)
#   5. $15,000 swap without trade signature -> rejected atomically
#   6. trade signed with ML-DSA-44 -> executed
#   7. replay / modified-signature attacks -> rejected (two of them also sent as real failing txs)
#   +  fee update on the new hook with the existing ML-DSA fee mechanism
#
# All accounts and keys are DISPOSABLE and written to $CLANKER_KEY_DIR/local (default
# ~/.clanker-0134987/keys/local), outside the repository.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$PATH:$HOME/.foundry/bin"
RPC_URL=http://127.0.0.1:8545
ANVIL_DEV_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 # Anvil's public account #0
KEYS="${CLANKER_KEY_DIR:-$HOME/.clanker-0134987/keys}/local"
mkdir -p "$KEYS" deployments && chmod 700 "$KEYS"
[[ -f artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json ]] || script/build-verifier.sh >/dev/null
[[ -f artifacts/entrypoint/EntryPoint.sol/EntryPoint.json ]] || script/build-entrypoint.sh >/dev/null

# Fresh chain every run: drop stale local broadcast records of these two scripts.
rm -rf broadcast/DeployQuantumWallet.s.sol/31337 broadcast/WalletDemo.s.sol/31337 cache/DeployQuantumWallet.s.sol cache/WalletDemo.s.sol

echo "== starting anvil"
anvil --port 8545 --chain-id 31337 --silent &
ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null || true' EXIT
for _ in $(seq 50); do cast block-number --rpc-url $RPC_URL >/dev/null 2>&1 && break; sleep 0.2; done

echo "== disposable EVM accounts (deployer/funder, bundler, transfer recipient)"
(umask 077; cast wallet new --number 3 --json > "$KEYS/wallet-evm.json")
k() { jq -r "(.data // .)[$1].private_key" "$KEYS/wallet-evm.json"; }
DEPLOYER_KEY=$(k 0); BUNDLER_KEY=$(k 1); RECIPIENT=$(cast wallet address "$(k 2)")
for key in "$DEPLOYER_KEY" "$BUNDLER_KEY"; do
  cast send "$(cast wallet address "$key")" --value 100ether --private-key $ANVIL_DEV_KEY --rpc-url $RPC_URL >/dev/null
done
echo "   bundler $(cast wallet address "$BUNDLER_KEY") (any EOA can submit handleOps; it has no authority over wallets)"

echo "== ML-DSA-44 keys: hook fee-admin key and the new wallet's key"
node signer/cli.mjs keygen --out "$KEYS/wallet-admin-mldsa.json" --force >/dev/null
node signer/cli.mjs info --key "$KEYS/wallet-admin-mldsa.json" --write-pk deployments/local-wallet-admin-public-key.hex >/dev/null
node signer/cli.mjs wallet-new --out "$KEYS/wallet-mldsa.json" --pk-out deployments/local-wallet-public-key.hex --force \
  | jq '{publicKeyHash, largeT1Coeffs, seedRederived, warning}'

echo "== deploying EntryPoint v0.7, official v4 PoolManager + routers, verifier, factory, router, oracle, hook"
DEPLOYER_PRIVATE_KEY=$DEPLOYER_KEY ADMIN_MLDSA_PUBLIC_KEY_FILE=deployments/local-wallet-admin-public-key.hex \
  forge script script/DeployQuantumWallet.s.sol --rpc-url $RPC_URL --broadcast --slow -q
jq '{entryPoint, poolManager, hook, accountFactory, quantumSwapRouter, valuer, qUSD, qETH, poolId}' deployments/local-wallet.json

echo "== wallet demo"
WALLET_MLDSA_KEY_FILE="$KEYS/wallet-mldsa.json" WALLET_MLDSA_PUBLIC_KEY_FILE=deployments/local-wallet-public-key.hex \
  FUNDER_PRIVATE_KEY=$DEPLOYER_KEY BUNDLER_PRIVATE_KEY=$BUNDLER_KEY RECIPIENT=$RECIPIENT \
  forge script script/WalletDemo.s.sol --rpc-url $RPC_URL --broadcast --slow --gas-estimate-multiplier 300 > deployments/local-wallet-demo.log 2>&1 \
  || { echo "wallet demo failed; last lines of deployments/local-wallet-demo.log:" >&2; grep -v "^warning\|^note\|│\|━" deployments/local-wallet-demo.log | tail -25 >&2; exit 1; }
grep -E "^ +[0-9]\.|^ +   |^ +7[a-d]\." deployments/local-wallet-demo.log
D=deployments/local-wallet-demo.json
echo "   recipient balance: $(cast balance "$RECIPIENT" --ether --rpc-url $RPC_URL) ETH"

echo "== sending the two EntryPoint-level attacks as real transactions (gas limit forced; expected to fail)"
EP=$(jq -r .entryPoint deployments/local-wallet.json)
for a in attackReplayCalldata attackTamperedCalldata; do
  CD=$(jq -r .$a $D)
  SIM=$(cast call "$EP" "$CD" --from "$(cast wallet address "$BUNDLER_KEY")" --rpc-url $RPC_URL 2>&1 || true)
  REASON=$( { grep -oE 'AA[0-9]{2}[^"\\)]*' <<<"$SIM" || true; } | head -1)
  H=$(cast send "$EP" "$CD" --private-key "$BUNDLER_KEY" --rpc-url $RPC_URL --gas-limit 4000000 --async 2>&1 || true)
  if [[ "$H" =~ ^0x[0-9a-fA-F]{64}$ ]]; then
    for _ in $(seq 20); do ST=$(cast receipt "$H" status --rpc-url $RPC_URL 2>/dev/null || true); [[ -n "$ST" ]] && break; sleep 0.5; done
    printf "   %-24s tx %s status %s (%s)\n" "$a" "$H" "$ST" "${REASON:-see simulation: $SIM}"
  else
    printf "   %-24s not broadcast (%s); simulation: %s\n" "$a" "$H" "${REASON:-$SIM}"
  fi
done

echo "== handleOps gas (from broadcast receipts)"
jq -r '.receipts[] as $r | .transactions[] | select(.hash == $r.transactionHash and .function != null and (.function|startswith("handleOps"))) | "   handleOps tx \($r.transactionHash)  gasUsed \($r.gasUsed)"' \
  broadcast/WalletDemo.s.sol/31337/run-latest.json | while read -r a b c d e; do printf "%s %s %s %s %'d\n" "$a" "$b" "$c" "$d" "$((e))"; done

echo "== fee update on the new hook with the existing ML-DSA-44 fee mechanism"
RPC_URL=$RPC_URL DEPLOYMENTS=deployments/local-wallet.json MLDSA_KEY_FILE="$KEYS/wallet-admin-mldsa.json" \
  SUBMITTER_PRIVATE_KEY=$BUNDLER_KEY LOCAL_TIME_TRAVEL=1 script/demo-fee-update.sh | grep -E "^-- (current|updateFee|replay)"

echo "== local wallet demo complete"
