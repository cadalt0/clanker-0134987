#!/usr/bin/env bash
# Builds the official ERC-4337 EntryPoint v0.7.0 (eth-infinitism/account-abstraction, pinned submodule)
# with its upstream compiler settings (hardhat.config.ts: solc 0.8.23, optimizer 1,000,000 runs, via-IR,
# evm_version paris — verified: with these settings the executable bytecode equals the canonical EntryPoint
# (0x0000000071727De22E5E9d8BAf0edAc6f37da032) apart from its immutable SenderCreator address.
# byte-for-byte outside the CBOR metadata hash; see docs/RESULTS.md.
#
# Output: artifacts/entrypoint/EntryPoint.sol/EntryPoint.json
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AA="$ROOT/lib/account-abstraction"
EXPECTED="7af70c8993a6f42973f520ae0752386a5032abe7" # tag v0.7.0
[[ "$(git -C "$AA" rev-parse HEAD)" == "$EXPECTED" ]] || { echo "account-abstraction is not at v0.7.0" >&2; exit 1; }
EVM="${EVM_VERSION:-paris}"
forge build \
  --root "$AA" \
  --force --use 0.8.23 --optimize --optimizer-runs 1000000 --via-ir --evm-version "$EVM" \
  --remappings "@openzeppelin/contracts/=$ROOT/lib/openzeppelin-contracts/contracts/" \
  --out "$ROOT/artifacts/entrypoint" --cache-path "$ROOT/artifacts/cache/entrypoint-$EVM" \
  "$AA/contracts/core/EntryPoint.sol" 1>&2
echo "$ROOT/artifacts/entrypoint/EntryPoint.sol/EntryPoint.json"
