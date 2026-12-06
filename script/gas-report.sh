#!/usr/bin/env bash
# Prints gasUsed per deployment transaction from a forge broadcast file, naming the raw-CREATE
# contracts (helper, verifier, key blob) and the CREATE2-proxied hook from the deployments JSON.
#   script/gas-report.sh broadcast/DeployQuantumGuard.s.sol/<chainid>/run-latest.json deployments/<net>.json
set -euo pipefail
BROADCAST=$1; DEPLOYMENTS=$2
jq -r --slurpfile d "$DEPLOYMENTS" '
  ($d[0] | {(.keccakHelper|ascii_downcase): "Keccak-f1600 helper (raw runtime, 21,622 B)",
            (.mldsaVerifier|ascii_downcase): "MLDSA44Verifier (24,032 B)",
            (.pkBlob|ascii_downcase): "ML-DSA-44 public-key blob (20,545 B)",
            (.hook|ascii_downcase): "QuantumGuardHook (CREATE2; inits pool)"}) as $names
  | .receipts[] as $r
  | .transactions[] | select(.hash == $r.transactionHash)
  | (if $r.contractAddress then $names[$r.contractAddress|ascii_downcase] else null end) as $n
  | (if (.transaction.to // "" | ascii_downcase) == "0x4e59b44847b379578588920ca78fbf26c0b4956c" then $names[$d[0].hook|ascii_downcase] else null end) as $h
  | "\($n // $h // ((.contractName // "") + (if .function then " " + .function else "" end)))\t\($r.gasUsed)\t\($r.transactionHash)"' "$BROADCAST" |
while IFS=$'\t' read -r n g h; do printf "   %-46s %12s  %s\n" "$n" "$(printf "%'d" "$((g))")" "$h"; done
