# Architecture

## Components

```
 signer/ (off-chain, local)                         on-chain
 ┌───────────────────────────┐   signature only   ┌───────────────────────────────────────────────┐
 │ ML-DSA-44 seed (permanent)│ ─────────────────▶ │ QuantumGuardHook (immutable, one pool)        │
 │ @noble/post-quantum 0.7.1 │   via any account  │  updateFee(fee, nonce, deadline, sig)         │
 │ builds the 288-byte msg   │   (pays gas only)  │   1 deadline / nonce / bounds / interval      │
 └───────────────────────────┘                    │   2 EXTCODEHASH(pkBlob) unchanged             │
                                                  │   3 MLDSA44Verifier.verify(pkBlob, msg, sig) ─┼─▶ Keccak-f1600 helper
                                                  │   4 PoolManager.updateDynamicLPFee(key, fee) ─┼─▶ official Uniswap v4
                                                  └───────────────────────────────────────────────┘    PoolManager
                                                         reads ▲ pkBlob (20,545-byte data contract)
```

| Contract | Origin | Size | Notes |
|---|---|---|---|
| `QuantumGuardHook` | this repo | 6,999 B | immutable; `BEFORE_INITIALIZE` flag only |
| `MLDSA44Verifier` | fireblocks-labs/evm-ml-dsa-verifier `cca262b`, unmodified | 24,032 B | built with upstream settings by `script/build-verifier.sh` |
| Keccak-f[1600] helper | same repo, `helpers/f1600_170.hex`, raw runtime | 21,622 B | pinned by code hash in the verifier and the hook |
| Public-key blob | `prepare.py(pk)`, raw runtime | 20,545 B | starts with `0x00` (STOP), never executable |
| PoolManager, PoolSwapTest, PoolModifyLiquidityTest | Uniswap v4-core | — | deployed from source on Anvil; Uniswap's instances on Base Sepolia |

## Lifecycle

1. **Key generation (off-chain, once).** `signer keygen` creates a random 32-byte seed. It derives the FIPS 204 key pair, checks the key against the degenerate-key floor, and re-derives the public key from the seed.
2. **Blob.** The upstream `prepare.py` expands the 1,312-byte public key into the 20,545-byte layout the verifier reads, which is deployed as a data contract.
3. **Hook deployment (CREATE2).** The constructor:
   - validates its address flags;
   - checks the public key: exact length, and at least 960 of 1,024 `t1` coefficients with a large centred lift;
   - pins the Keccak helper by code hash and checks the verifier has code;
   - checks the blob: size, `0x00` prefix, `tr == SHAKE256(pk, 64)` (computed by the helper), and every coefficient below q;
   - checks the fee bounds;
   - **creates the pool** through `PoolManager.initialize` and sets the first fee through `updateDynamicLPFee`.

   Both calls come from the hook itself, so v4 skips the hook callbacks. `beforeInitialize` reverts for everyone else, so no other pool can ever use this hook.
4. **Fee update.**
   - The key holder signs `feeUpdateMessage(newFee, nonce, deadline)` locally.
   - Anyone submits the signature.
   - The hook checks the deadline, the sequential nonce, the fee bounds, the maximum step and the minimum interval, and that the blob is unchanged.
   - It then calls the verifier, updates its state, and calls `PoolManager.updateDynamicLPFee`.
5. **Swaps and liquidity** work exactly as in any v4 pool. The hook is never called during them, since no swap or liquidity flags are set. Liquidity can always be removed.

## Signed message (288 bytes, fixed)

```solidity
abi.encode(
  keccak256("clanker-0134987/QuantumGuardHook/v1"), // domain tag
  block.chainid,
  address(hook),
  PoolId.unwrap(poolId),
  keccak256(publicKey),            // binds the exact key
  keccak256("SET_DYNAMIC_LP_FEE"), // operation
  uint256(newFee), nonce, deadline
)
```

The message is signed with **pure ML-DSA-44 and an empty context** (FIPS 204 external interface, `M' = 0x00‖0x00‖M`), which is exactly what the verifier implements. Signatures made with a context or with HashML-DSA are rejected; the tests prove this. The fixed 288-byte length also avoids the verifier's special 734-byte path, although that path is tested too.

## State

The hook has two storage slots, `nonce` and `lastFeeUpdate`. Everything else (key, blob, verifier, pool, bounds) is an `immutable`, part of the code. Nothing can change it.

## Why these choices

- **A hook is required.** In v4 only `key.hooks` can change a dynamic LP fee.
- **The verifier is a separate contract** because at 24,032 bytes it cannot be inlined (the EIP-170 limit is 24,576).
- **One hook per pool, with keys in the constructor.** There is no registry, so there is no "first registration" race and no admin able to register keys.
- **The pool is created in the constructor**, so there is no window at 0% fee and no public initializer to front-run.
- **No `beforeSwap`.** It removes the per-swap fee-override path and adds zero gas to swaps.
- **Immutable bounds.** With no recovery, these limits are the only thing restricting a compromised key.
