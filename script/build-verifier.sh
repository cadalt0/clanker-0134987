#!/usr/bin/env bash
# Builds the Fireblocks MLDSA44Verifier with its OWN upstream compiler configuration
# (lib/evm-ml-dsa-verifier/foundry.toml: solc 0.8.30, via-IR, optimizer_runs 10000) so the bytecode
# we deploy is exactly the artifact upstream tested. Only src/ is compiled (the upstream test tree
# contains intentionally oversized contracts and ffi fixtures that we do not need here).
#
# Output: artifacts/verifier/MLDSA44Verifier.sol/MLDSA44Verifier.json
#
# EVM_VERSION defaults to the upstream value (osaka). Override with EVM_VERSION=prague if a target
# chain does not support Osaka; script/check-verifier-evm.sh shows whether the bytecode differs.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERIFIER="$ROOT/lib/evm-ml-dsa-verifier"
EVM_VERSION="${EVM_VERSION:-osaka}"
OUT="${OUT:-$ROOT/artifacts/verifier}"

EXPECTED_COMMIT="cca262b537a5ac2ee55efb427e5c61de0308e566"
ACTUAL_COMMIT="$(git -C "$VERIFIER" rev-parse HEAD)"
if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
  echo "verifier submodule is at $ACTUAL_COMMIT, expected pinned $EXPECTED_COMMIT" >&2
  exit 1
fi

# Compile only the verifier entry point (and what it imports). Verified during M1: the executable
# code is byte-identical for evm_version osaka and prague (only the CBOR metadata differs), so the
# artifact contains no Osaka-only opcodes.
forge build \
  --root "$VERIFIER" \
  --evm-version "$EVM_VERSION" \
  --out "$OUT" \
  --cache-path "$ROOT/artifacts/cache/verifier-$EVM_VERSION" --force \
  "$VERIFIER/src/MLDSA44Verifier.sol" 1>&2

ART="$OUT/MLDSA44Verifier.sol/MLDSA44Verifier.json"
test -f "$ART"
echo "$ART"
