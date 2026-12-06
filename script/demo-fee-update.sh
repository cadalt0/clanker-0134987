#!/usr/bin/env bash
# End-to-end ML-DSA-authorised fee update on a deployed QuantumGuard hook, followed by rejection demos.
#
#   RPC_URL=...  DEPLOYMENTS=deployments/<net>.json  MLDSA_KEY_FILE=keys/<key>.json \
#   SUBMITTER_PRIVATE_KEY=0x...  script/demo-fee-update.sh [newFee]
#
# Optional:
#   LOCAL_TIME_TRAVEL=1     (Anvil only) advance time instead of waiting for the min update interval
#   RECORD_FAILED_TXS=1     also broadcast the rejected attempts (gas limit forced) so the reverts are
#                           visible on-chain with transaction hashes; otherwise they are only simulated
#   QG_KEY_PASSPHRASE       if the ML-DSA key file is encrypted
#
# The ML-DSA key never leaves this machine: the signer runs locally and only the signature is sent.
# The submitter is an arbitrary funded EVM account: it has NO authority, it only pays gas.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

: "${RPC_URL:?}" "${DEPLOYMENTS:?}" "${MLDSA_KEY_FILE:?}" "${SUBMITTER_PRIVATE_KEY:?}"
HOOK=$(jq -r .hook "$DEPLOYMENTS")
POOL_ID=$(jq -r .poolId "$DEPLOYMENTS")
CHAIN_ID=$(cast chain-id --rpc-url "$RPC_URL")
OUT="${DEPLOYMENTS%.json}-demo.json"

c() { cast call "$HOOK" "$@" --rpc-url "$RPC_URL" | awk '{print $1}'; }
now() { cast block latest -f timestamp --rpc-url "$RPC_URL"; }
declare -A ERR
for e in InvalidSignature InvalidNonce SignatureExpired FeeOutOfBounds FeeStepTooLarge UpdateTooSoon PkBlobTampered; do
  ERR[$(cast sig "$e()")]=$e
done

wait_interval() {
  local last interval t target
  last=$(c "lastFeeUpdate()(uint256)"); interval=$(c "minUpdateInterval()(uint32)")
  target=$((last + interval)); t=$(now)
  if (( t < target )); then
    if [[ "${LOCAL_TIME_TRAVEL:-0}" == 1 ]]; then
      cast rpc evm_increaseTime $((target - t + 1)) --rpc-url "$RPC_URL" >/dev/null
      cast rpc evm_mine --rpc-url "$RPC_URL" >/dev/null
    else
      echo "   waiting $((target - t + 2))s for the hook's minimum update interval..."
      sleep $((target - t + 2))
    fi
  fi
}

sign() { # fee nonce deadline -> JSON {message, signature, publicKeyHash}
  node signer/cli.mjs sign-fee --key "$MLDSA_KEY_FILE" --chain-id "$CHAIN_ID" --hook "$HOOK" \
    --pool-id "$POOL_ID" --fee "$1" --nonce "$2" --deadline "$3"
}

simulate() { # fee nonce deadline sig -> prints the custom error name (or OK)
  local out sel
  if out=$(cast call "$HOOK" "updateFee(uint24,uint256,uint256,bytes)" "$1" "$2" "$3" "$4" \
      --from "$(cast wallet address "$SUBMITTER_PRIVATE_KEY")" --rpc-url "$RPC_URL" 2>&1); then
    echo OK; return
  fi
  sel=$(grep -oE '0x[0-9a-fA-F]{8}' <<<"$out" | head -1 | tr 'A-F' 'a-f')
  echo "${ERR[$sel]:-UNKNOWN($sel)}"
}

send_failing() { # label fee nonce deadline sig -> tx hash (status 0) if RECORD_FAILED_TXS=1
  [[ "${RECORD_FAILED_TXS:-0}" == 1 ]] || { echo "(simulated only)"; return; }
  local h
  h=$(cast send "$HOOK" "updateFee(uint24,uint256,uint256,bytes)" "$2" "$3" "$4" "$5" \
      --private-key "$SUBMITTER_PRIVATE_KEY" --rpc-url "$RPC_URL" --gas-limit 2000000 --async)
  cast receipt "$h" --rpc-url "$RPC_URL" --json >/dev/null 2>&1 || sleep 4
  echo "$h status=$(cast receipt "$h" status --rpc-url "$RPC_URL" 2>/dev/null || echo pending)"
}

echo "== QuantumGuard ML-DSA-44 fee update demo  (chain $CHAIN_ID, hook $HOOK)"
NONCE=$(c "nonce()(uint256)"); CUR=$(c "currentFee()(uint24)"); MAX=$(c "maxFee()(uint24)")
STEP=$(c "maxFeeStep()(uint24)")
NEW=${1:-$(( CUR + 500 <= MAX ? CUR + 500 : CUR - 500 ))}
echo "-- current LP fee $CUR, next nonce $NONCE, target fee $NEW"

wait_interval
DEADLINE=$(( $(now) + 600 ))
SIGNED=$(sign "$NEW" "$NONCE" "$DEADLINE")
MSG=$(jq -r .message <<<"$SIGNED"); SIG=$(jq -r .signature <<<"$SIGNED")
ONCHAIN_MSG=$(cast call "$HOOK" "feeUpdateMessage(uint24,uint256,uint256)(bytes)" "$NEW" "$NONCE" "$DEADLINE" --rpc-url "$RPC_URL")
[[ "${ONCHAIN_MSG,,}" == "${MSG,,}" ]] || { echo "message encoding mismatch between signer and contract" >&2; exit 1; }
echo "-- signed locally: message 288 bytes (matches contract encoding), signature $(( (${#SIG} - 2) / 2 )) bytes"

TX=$(cast send "$HOOK" "updateFee(uint24,uint256,uint256,bytes)" "$NEW" "$NONCE" "$DEADLINE" "$SIG" \
  --private-key "$SUBMITTER_PRIVATE_KEY" --rpc-url "$RPC_URL" --json)
TXH=$(jq -r .transactionHash <<<"$TX"); GAS=$(cast to-dec "$(jq -r .gasUsed <<<"$TX")"); STATUS=$(jq -r .status <<<"$TX")
AFTER=$(c "currentFee()(uint24)")
echo "-- updateFee tx $TXH status=$STATUS gasUsed=$GAS ; LP fee in official PoolManager: $CUR -> $AFTER"
[[ "$AFTER" == "$NEW" ]] || { echo "fee did not change" >&2; exit 1; }

echo "== rejection demos"
R1=$(simulate "$NEW" "$NONCE" "$DEADLINE" "$SIG");                      echo "-- replay of the same signed update        -> $R1"
F1=$(send_failing replay "$NEW" "$NONCE" "$DEADLINE" "$SIG");          echo "   $F1"
wait_interval
N2=$(c "nonce()(uint256)"); D2=$(( $(now) + 600 ))
NEXT=$(( NEW - 500 >= $(c "minFee()(uint24)") ? NEW - 500 : NEW + 500 ))
S2=$(jq -r .signature <<<"$(sign "$NEXT" "$N2" "$D2")")
BAD=$(python3 -I -c "import sys;s=bytearray.fromhex(sys.argv[1][2:]);s[1000]^=1;print('0x'+s.hex())" "$S2")
R2=$(simulate "$NEXT" "$N2" "$D2" "$BAD");                               echo "-- signature with one flipped bit           -> $R2"
F2=$(send_failing tampered "$NEXT" "$N2" "$D2" "$BAD");                 echo "   $F2"
R3=$(simulate "$((NEXT + 1))" "$N2" "$D2" "$S2");                        echo "-- valid signature, different fee submitted  -> $R3"
F3=$(send_failing wrongfee "$((NEXT + 1))" "$N2" "$D2" "$S2");          echo "   $F3"
R4=$(simulate "$NEXT" "$N2" "$D2" "0x");                                 echo "-- ECDSA sender only, no ML-DSA signature    -> $R4"
F4=$(send_failing ecdsaonly "$NEXT" "$N2" "$D2" "0x");                  echo "   $F4"
R5=$(simulate "$((NEW + STEP + 1))" "$N2" "$D2" "$S2");                  echo "-- step larger than maxFeeStep               -> $R5"
[[ "$R1" == InvalidNonce && "$R2" == InvalidSignature && "$R3" == InvalidSignature && "$R4" == InvalidSignature ]] \
  || { echo "unexpected rejection result" >&2; exit 1; }
echo "   fee still $(c "currentFee()(uint24)") (unchanged by every rejected attempt)"

jq -n --arg chain "$CHAIN_ID" --arg hook "$HOOK" --arg tx "$TXH" --arg gas "$GAS" --arg from "$CUR" --arg to "$AFTER" \
  --arg replay "$R1 $F1" --arg tampered "$R2 $F2" --arg wrongfee "$R3 $F3" --arg ecdsa "$R4 $F4" --arg step "$R5" \
  '{chainId:$chain, hook:$hook, feeUpdate:{tx:$tx, gasUsed:($gas|tonumber), fromFee:($from|tonumber), toFee:($to|tonumber)},
    rejected:{replay:$replay, tamperedSignature:$tampered, modifiedFee:$wrongfee, ecdsaOnly:$ecdsa, stepTooLarge:$step}}' > "$OUT"
echo "== summary written to $OUT"
