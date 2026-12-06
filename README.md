> [!IMPORTANT]
> **🧪 Test details, with a BaseScan link for every on-chain step: [TESTDETAILS.md](TESTDETAILS.md)**

<p align="center"><img src="assets/icon.svg" width="72" height="72" alt="clanker-0134987 logo"></p>

# clanker-0134987 — QuantumGuard

**A Uniswap v4 hook whose dynamic LP fee can only be changed with a post-quantum (ML-DSA-44, NIST FIPS 204) signature, verified entirely on-chain.**

One immutable hook serves one pool. The hook has no owner, no ECDSA admin, no proxy and no setters. The only way to change the pool's fee is `updateFee(newFee, nonce, deadline, signature)`, which checks an ML-DSA-44 signature on-chain and then calls the official `PoolManager.updateDynamicLPFee`. A stolen or quantum-broken ECDSA key gives an attacker nothing here.

> Research demonstrator for local networks and testnets. **Not audited.** The ML-DSA verifier it uses ([fireblocks-labs/evm-ml-dsa-verifier](https://github.com/fireblocks-labs/evm-ml-dsa-verifier)) is unaudited research code. Read [docs/SECURITY.md](docs/SECURITY.md) before reusing anything.

## How it extends the official Uniswap v4 protocol (Uniswap track)

This is a new **Uniswap v4 hook** built on the unmodified official protocol:

| Uniswap component | How it is used |
|---|---|
| `v4-core` `IHooks`, `Hooks` permissions, `PoolKey`, `LPFeeLibrary.DYNAMIC_FEE_FLAG`, `StateLibrary` | The hook implements `IHooks`, validates its address flags with `Hooks.validateHookPermissions`, reads the live fee from PoolManager storage |
| `PoolManager.initialize` | Called by the hook in its constructor; v4 skips hook callbacks on self-calls, so this pool can only be created this way |
| `PoolManager.updateDynamicLPFee` | The only fee path; v4 only lets `key.hooks` call it, and the hook only calls it after ML-DSA verification |
| `PoolModifyLiquidityTest`, `PoolSwapTest` (v4-core) | Real liquidity and real swaps in tests, on Anvil and on Base Sepolia (Uniswap's deployed instances) |
| `HookMiner` (v4-hooks-public) + CREATE2 proxy | Mines a hook address that encodes exactly `BEFORE_INITIALIZE` |
| Official Base Sepolia deployment | PoolManager `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`, PoolSwapTest `0x8B5bcC36…D3B9`, PoolModifyLiquidityTest `0x37429cD1…3039` |

The locally compiled PoolManager and test routers (v4-core `bea7f6d`, Uniswap's own compiler settings) are **byte-identical to Uniswap's Base Sepolia deployments** apart from immutable slots. Local tests therefore run the exact official code (see [docs/RESULTS.md](docs/RESULTS.md)).

## Repository layout

```
src/QuantumGuardHook.sol        the hook (single contract, immutable) — deployed on Base Sepolia
src/QuantumSwapGuardHook.sol    fee administration + $10,000 afterSwap trade authorisation (local)
src/wallet/                     MLDSAAccount (ERC-4337 v0.7) + MLDSAAccountFactory
src/swap/QuantumSwapRouter.sol  trusted v4 swap adapter (attests the account identity)
src/oracle/ChainlinkUsdValuer.sol  Chainlink USD valuation, fail-closed
src/libraries/MLDSAKeyLib.sol   shared ML-DSA key checks + verification
script/base/QuantumGuardDeploy.sol  shared deploy helpers (raw helper, verifier artifact, key blob, CREATE2 hook)
script/DeployQuantumGuard.s.sol Anvil + Base Sepolia deployment (tokens, verifier stack, hook, liquidity, swap)
script/Swap.s.sol               one real swap through PoolSwapTest
script/demo-fee-update.sh       sign locally -> submit -> verify fee changed -> rejection demos
script/local-e2e.sh             full local demo on Anvil (or on a Base Sepolia fork with FORK_URL=...)
script/base-sepolia.sh          public testnet deployment + demo
script/verify-base-sepolia.sh   Blockscout source verification
script/build-verifier.sh        builds the pinned verifier with its upstream compiler settings
script/build-entrypoint.sh      builds EntryPoint v0.7.0 with upstream settings (= canonical bytecode)
script/DeployQuantumWallet.s.sol, script/WalletDemo.s.sol, script/wallet-e2e.sh   local wallet stack + demo
signer/                         independent ML-DSA-44 signer (Node, @noble/post-quantum 0.7.1)
test/                           Foundry tests (hook security suite, verifier validation incl. NIST ACVP)
lib/                            pinned submodules: v4-core, v4-hooks-public, evm-ml-dsa-verifier, forge-std,
                                account-abstraction v0.7.0, openzeppelin-contracts v5.0.2, chainlink-brownie-contracts 1.3.0
testnet/                        live Base Sepolia test driver (viem, pinned) for the wallet, pools, oracle faults, bundler
docs/                           ARCHITECTURE, SECURITY, RESULTS, WALLET
clanker.md                      original project brief
```

## Quickstart

Requirements: Foundry (tested with 1.10.1 stable), Node ≥ 22, Python 3 (standard library only), `jq`, git.

```bash
git submodule update --init --recursive
(cd signer && npm ci --ignore-scripts)
script/build-verifier.sh            # Fireblocks verifier, upstream config (solc 0.8.30, via-IR, 10000 runs)

script/build-entrypoint.sh          # ERC-4337 EntryPoint v0.7.0, upstream settings (canonical bytecode)

forge test                          # 72 tests: hook suite, verifier (NIST ACVP), smart account, swap guard
(cd signer && npm test)             # 16 tests: signer vs NIST ACVP keyGen/sigGen/sigVer + message encoders
script/local-e2e.sh                 # full demo on a fresh Anvil chain
FORK_URL=https://sepolia.base.org script/local-e2e.sh   # same demo against Uniswap's real Base Sepolia contracts
```

`script/local-e2e.sh` starts Anvil and then runs the full flow:

1. Creates two **disposable** EVM accounts and funds them from Anvil's dev account.
2. Generates a fresh ML-DSA-44 key.
3. Deploys the official PoolManager and routers, the verifier stack and the hook.
4. Adds liquidity and swaps.
5. Signs a fee update locally, submits it and checks that the LP fee changed in the PoolManager.
6. Records four rejected attempts on-chain: replay, tampered signature, modified fee, and ECDSA-only.
7. Swaps again at the new fee.

Keys go to `~/.clanker-0134987/keys/` (outside the repository).

### Base Sepolia

```bash
script/base-sepolia.sh              # prints the deployer address and stops until it holds >= 0.002 Base Sepolia ETH
script/base-sepolia.sh              # deploys, runs the fee-update demo (rejections recorded on-chain), swaps
script/verify-base-sepolia.sh       # source verification on Blockscout
```

Addresses and transaction hashes are written to `deployments/base-sepolia*.json` and summarised in [docs/RESULTS.md](docs/RESULTS.md).

## Extension: ML-DSA-44 smart wallets + $10,000 quantum-protected swaps (local Anvil and Base Sepolia)

- **`MLDSAAccount`**: an ERC-4337 account (official EntryPoint v0.7, canonical bytecode) whose **only** authority is one permanent ML-DSA-44 key. There is no ECDSA, owner, guardian, recovery or rotation. Lose the key and the wallet is gone, exactly like an EOA.
- **`QuantumSwapGuardHook`**: a new v4 hook and pool (flags `BEFORE_INITIALIZE | AFTER_SWAP`). It keeps the QuantumGuard ML-DSA fee administration. In `afterSwap` it values the **actual** input (from the swap's `BalanceDelta`) with Chainlink feeds. Above **$10,000**, or when the oracle fails, the swap needs a separate ML-DSA-44 trade signature from the account, or it reverts atomically.
- **`QuantumSwapRouter`**: the trusted adapter on the official PoolManager. It attests `msg.sender` as the account, so identity never comes from user-supplied hookData.

```bash
script/build-entrypoint.sh && script/wallet-e2e.sh     # local demo on Anvil
```

**Base Sepolia (live):** the permanent address registry is [`deployments/base-sepolia-wallet.json`](deployments/base-sepolia-wallet.json). It is the source of truth: future scripts must reuse those addresses and must not redeploy. The deployment, live tests, bundler test and source verification are reproducible:

```bash
script/deploy-base-sepolia-wallet.sh preflight          # read-only checks of every reused contract, the canonical EntryPoint and the Chainlink feeds
DRY_RUN=1 script/deploy-base-sepolia-wallet.sh infra    # cost estimate; then without DRY_RUN to broadcast (stages: infra, chainlink, fault, real)
(cd testnet && npm ci --ignore-scripts && node 01-wallet.mjs && node 02-uniswap-threshold.mjs && node 03-oracle-faults.mjs && node 04-bundler.mjs && node 05-real-assets.mjs)
python3 -I script/verify-base-sepolia-wallet.py         # Blockscout source verification
python3 -I script/gen-wallet-registry.py                # regenerate the registry from broadcast records and the live chain
```

All Base Sepolia scripts refuse any other chain.

Design, security model, key-loss consequences and limitations are in [docs/WALLET.md](docs/WALLET.md); measured results are in [docs/RESULTS.md](docs/RESULTS.md#ml-dsa-44-smart-wallets--10000-swap-authorisation-local-anvil).

## Signer

```bash
node signer/cli.mjs keygen   --out ~/.clanker-0134987/keys/my-key.json     # QG_KEY_PASSPHRASE=... to encrypt
node signer/cli.mjs info     --key <file> --write-pk pubkey.hex
node signer/cli.mjs sign-fee --key <file> --chain-id 84532 --hook 0x… --pool-id 0x… --fee 3500 --nonce 0 --deadline <unix>
```

The signer never contacts a network and never prints secret material. It stores only the 32-byte FIPS 204 seed. The seed is needed to run the complete degenerate-key check: re-deriving the public key from it. **There is no recovery.** If you lose the key file, you lose fee control forever. If it leaks, the attacker can move the fee, but only within the hook's limits.

## Verify the key yourself

Anyone can check that the deployed blob is the public key bound into the hook:

```bash
python3 lib/evm-ml-dsa-verifier/prepare/prepare.py "$(cat deployments/base-sepolia-mldsa-public-key.hex)" > /tmp/blob.hex
cast keccak "$(cat /tmp/blob.hex)"                                   # must equal pkBlobCodehash
cast keccak "$(cat deployments/base-sepolia-mldsa-public-key.hex)"   # must equal publicKeyHash()
```
