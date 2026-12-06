# Security model, assumptions and limitations

**Status: unaudited research demonstrator. Local networks and testnets only.**

## What is guaranteed (given the assumptions below)

- An attacker who can forge **ECDSA** signatures (key theft, or a future quantum computer) cannot change this pool's LP fee. No function accepts ECDSA authority. The deployer, the submitter and the PoolManager owner have no special power over the fee.
- Only a valid **ML-DSA-44** signature from the key fixed at deployment can change the fee. Each signature is bound to the chain ID, the hook address, the pool ID, the public key, the operation, the fee, the nonce and the deadline.
- Signatures cannot be replayed (sequential nonce), expire at their deadline, and cannot be reused with a modified fee, nonce, deadline, chain, hook or pool.
- The key **cannot be replaced** (it is an immutable), and the hook **cannot be upgraded** (no proxy, no `delegatecall`, no `selfdestruct`, no `CREATE`; checked by an opcode scan in the tests).
- Even the key holder, or a thief, can only move the fee within `[minFee, maxFee]`, by at most `maxFeeStep` per update and at most once per `minUpdateInterval`.
- No other pool can use the hook, and there is no per-swap fee override.
- Swaps and liquidity are unaffected, and **liquidity can always be withdrawn**.

## What is NOT guaranteed

- **The verifier is unaudited.** Fireblocks describes it as "research code", reports it was produced by an AI-agent research project, and says one generated artifact (the Keccak core) cannot be rebuilt from source. We validated it (see RESULTS.md):
  - its 320 upstream tests;
  - 136 NIST ACVP vectors on-chain;
  - signatures from an independent implementation at 15 message lengths;
  - mutation and malformed-input tests, and 256 fuzz runs.

  Passing tests is not proof of security. A verifier bug that accepts forgeries would be permanent and unfixable here.
- **The signer is unaudited too.** @noble/post-quantum is self-audited, not independently audited. It matches NIST ACVP vectors exactly (keyGen 25/25, all pure sigGen and sigVer cases).
- **The rest of the pool is not quantum-safe:** LP positions, swappers' wallets, the tokens, Uniswap governance (which controls the protocol fee, not the LP fee), and Ethereum/Base consensus.
- **No side-channel protection** in the JS signer. Use an isolated machine for any key that matters.
- **Deployment-time trust.** Whoever deploys chooses the key and the bounds. Verify a deployment yourself (README, "Verify the key yourself").

## Permanent key: consequences (by design, no recovery)

| Event | Result |
|---|---|
| Key lost | The fee is frozen forever at its last value. The pool keeps working as a static-fee pool; no funds are at risk. |
| Key stolen | The thief controls the fee within the immutable bounds, forever. |
| ML-DSA broken / verifier bug | Anyone can control the fee within the bounds, forever. |
| Backups | A backup raises compromise risk and no backup raises loss risk. This cannot be avoided without recovery, which is intentionally absent. |

## Degenerate keys and blob validation

The verifier trusts the prepared blob completely, and some "degenerate" public keys (`t1` concentrated near 0 or 1023) admit key-free forgeries. Proof-of-possession does **not** detect them (evm-ml-dsa-verifier `docs/SAFETY.md` §3.1). What we do:

| Check | Where | Completeness |
|---|---|---|
| Public key length exactly 1,312 | hook constructor | complete |
| ≥ 960 of 1,024 `t1` coefficients with large centred lift (honest keys average about 1,000; the upstream suggestion is 512) | hook constructor + signer | **floor only**, not a proof |
| Re-derive the public key from its seed | signer (`keygen`, `info`) | **complete**, but only the key holder can run it |
| Blob size 20,545 and `0x00` prefix | hook constructor | complete |
| `tr` in the blob equals `SHAKE256(pk, 64)` | hook constructor (via the pinned helper) | binds the blob to the key hash |
| Every blob coefficient below q | hook constructor | complete |
| Blob A-hat/t1-hat equal `prepare.py(pk)` | **off-chain only** (deterministic, anyone can recompute) | complete off-chain. On-chain would need ExpandA + NTT (several M gas plus new unaudited code) |
| `EXTCODEHASH(blob)` unchanged | every `updateFee` | defence in depth (the blob is a non-executable data contract) |

## Other assumptions

- `block.timestamp` is used for deadlines and the interval; validator influence is limited to seconds.
- The submitter can choose *when* to submit a signed update, up to its deadline. Use short deadlines.
- Front-running a signed update is harmless (same effect) but reveals the upcoming fee.
- The PoolSwapTest and PoolModifyLiquidityTest routers are Uniswap's official **test** routers. A production integration would use PositionManager and the Universal Router. The hook doesn't depend on which router is used.
- Keys are stored in `~/.clanker-0134987/keys` because this repository lives on an NTFS volume that does not enforce Unix file permissions. Testnet keys only. `QG_KEY_PASSPHRASE` enables encryption (scrypt + AES-256-GCM).

## Smart wallet and swap-guard extension (local Anvil and Base Sepolia testnet)

See [WALLET.md](WALLET.md) for the full model. In short:
- Every wallet action needs an ML-DSA-44 UserOperation signature verified on-chain. Direct calls to `execute` revert. There is no ECDSA fallback, owner, guardian or recovery, and the account's runtime has no `SSTORE`/`DELEGATECALL`/`SELFDESTRUCT`.
- **Key loss = permanent loss of the wallet and its assets.** **Key theft = full control**, including large trades (the trade signature uses the same key).
- The $10,000 rule is **per swap**: splitting a trade avoids the extra trade signature, though never the UserOperation signature.
- Oracle failures fail closed. Swaps through routers other than the trusted adapter are limited to ≤ $10,000.
- Not compatible with dApps that need EOAs, ECDSA signatures, cheap ERC-1271 checks, or NFT receiver hooks. No public bundler was tested.
- **Oracle mapping on the live tests:** the primary Base Sepolia pool uses worthless test tokens priced by the genuine Chainlink USDC/USD and ETH/USD feeds, because real balances cannot reach $10,001+. A second pool uses real USDC/WETH with the same feeds but cannot reach the threshold. Stale/invalid/unavailable-oracle handling was exercised only on a separate pool with deployer-controlled test feeds (labelled NOT_CHAINLINK_TEST_FIXTURE), never on live Chainlink feeds.
- Bundler compatibility is evidenced for one public bundler only (Pimlico public endpoint).
- The test fixtures (`FaultInjectableAggregator`, public-`mint` MockERC20 tokens) have operator/mint powers by design and must never be used outside testnets.
