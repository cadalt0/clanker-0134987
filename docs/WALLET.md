# ML-DSA-44 smart wallets + $10,000 quantum-protected swaps (local Anvil)

**Status: research demonstrator. Not audited. Deployed to Base Sepolia (testnet only; never mainnet).** Addresses, transaction hashes and verification status are in the registry [`deployments/base-sepolia-wallet.json`](../deployments/base-sepolia-wallet.json) (source of truth; reuse it, do not redeploy) and in docs/RESULTS.md. The original QuantumGuard deployment (`deployments/base-sepolia.json`) is unchanged and is reused read-only.

## Components

| Contract | File | Role |
|---|---|---|
| `MLDSAAccount` | `src/wallet/MLDSAAccount.sol` | ERC-4337 v0.7 smart account. Its only authority is one permanent ML-DSA-44 key. |
| `MLDSAAccountFactory` | `src/wallet/MLDSAAccountFactory.sol` | CREATE2 factory (direct, or as the UserOperation `factory`). `isAccount` registry. No owner. |
| `QuantumSwapGuardHook` | `src/QuantumSwapGuardHook.sol` | New Uniswap v4 hook (new pool). QuantumGuard fee administration plus the `afterSwap` $10,000 check. |
| `QuantumSwapRouter` | `src/swap/QuantumSwapRouter.sol` | Trusted adapter: `unlock → swap → sync/transferFrom/settle → take` on the official PoolManager. Attests `msg.sender` as the account. |
| `ChainlinkUsdValuer` | `src/oracle/ChainlinkUsdValuer.sol` | Immutable USD valuation from Chainlink `AggregatorV3Interface` feeds, failing closed. |
| `MLDSAKeyLib` | `src/libraries/MLDSAKeyLib.sol` | Shared key-registration checks and verification. Same logic as the deployed QuantumGuardHook, which is left untouched. |
| EntryPoint v0.7.0 | `lib/account-abstraction` (pinned), built by `script/build-entrypoint.sh` | Official. Our build's executable bytecode equals the canonical `0x0000000071727De22E5E9d8BAf0edAc6f37da032` (verified byte-for-byte outside metadata). |

**Why v0.7 and not v0.8:** EntryPoint v0.8 requires solc ≥ 0.8.28, while the official Uniswap v4 PoolManager is pinned to exactly 0.8.26. v0.7 compiles alongside it and is the most widely deployed EntryPoint.

## Authorisation flow

```
 wallet key (local file, 0600, outside repo)
        │ signs userOpMessage(userOpHash, validUntil, validAfter)           ┌─ EntryPoint v0.7 ─────────────────┐
        ▼                                                                    │ validateUserOp → MLDSAAccount     │
 UserOperation.signature = validUntil‖validAfter‖ML-DSA sig (2,432 B) ─────▶ │   ML-DSA-44 verify (on-chain)     │
                                                                             │ execute / executeBatch (EP only)  │
                                                                             └────────────┬──────────────────────┘
                                                                                          ▼
 trade key = same wallet key, separate message                     QuantumSwapRouter.swap   (msg.sender = account)
 signs tradeAuthorizationMessage(...) only if a swap is > $10,000          │ unlock → PoolManager.swap(hookData = {account: msg.sender, …})
                                                                           ▼
                                               QuantumSwapGuardHook.afterSwap(sender, key, params, ACTUAL delta, hookData)
                                                 value = Chainlink USD value of actual input (rounded up)
                                                 ≤ $10,000 and oracle OK  → pass
                                                 otherwise: sender must be the trusted router, account must be a factory
                                                 MLDSAAccount, trade signature verified against the account's key, nonce++
                                                 any failure → revert → the whole swap (and the UserOp's execution) rolls back
```

### Smart account (`MLDSAAccount`)

- **Validation:** `_validateSignature` verifies an ML-DSA-44 signature (pure, empty context) over `abi.encode(USEROP_TAG, userOpHash, validUntil, validAfter)`. `userOpHash` already commits to the EntryPoint and the chain ID. An invalid signature returns `SIG_VALIDATION_FAILED`, and the EntryPoint reverts the bundle (`AA24`). Validity windows are enforced by the EntryPoint (`AA22`). Replay is prevented by the EntryPoint nonce (`AA25`).
- **Execution:** `execute(target, value, data)` and `executeBatch(Call[])`, callable only by the EntryPoint. Batches are all-or-nothing.
- **Supported:** native transfers, ERC-20 transfers and approvals, arbitrary contract calls, Uniswap swaps through the trusted router, and batches. ERC-1271 signatures are ML-DSA over `abi.encode(ERC1271_TAG, chainid, account, hash)`.
- **No owner, guardian, recovery, rotation, proxy, ECDSA path or storage.** The deployed runtime contains no `SSTORE`, `DELEGATECALL`, `CALLCODE`, `CREATE`/`CREATE2` or `SELFDESTRUCT`; the test suite checks this by opcode scan. So no code path can ever change the key or add an authority.

### Large-swap authorisation (`QuantumSwapGuardHook`)

- **Actual input from the swap delta**, in `afterSwap`, for both exact-input and exact-output swaps. Neither `amountSpecified` nor the maximum input is trusted.
- **Valuation** comes from Chainlink feeds, never the pool price. It handles token and feed decimals, uses 18-decimal USD, and **rounds up**. "Required" means value **strictly greater than** $10,000.
- **Oracle failure** (call reverts, price ≤ 0, too large, incomplete round, stale, future timestamp, unsupported currency) is **fail-closed**: the swap is treated as needing authorisation. Through the trusted router a valid trade signature still works; through any other router the swap is rejected.
- **Identity:** the hook trusts hookData only when the PoolManager reports the swap `sender` is the immutable trusted router. That router always writes `msg.sender` as the account and only pulls tokens from `msg.sender`. The account must be registered by the immutable factory, so its key fields are genuine.
- **Signed fields** (480-byte message): domain tag, chain ID, hook, router, account, pool ID, input and output currencies, direction, exact-input flag, **actual input amount**, minimum output or maximum input, recipient, nonce, deadline.
- **Replay** is prevented by a per-account sequential `tradeNonce`. It increments only on success, inside the same atomic swap.
- **Exact-output flow:** the client simulates the swap. The hook's `TradeAuthorizationRequired(account, amountIn, usd, oracleStatus)` revert reports the actual input, which the account then signs. If the price moves before execution the actual input differs, the signature no longer matches, and the swap reverts (a safe failure).

## Key loss and compromise (by design)

| Event | Consequence |
|---|---|
| Wallet key lost | **The wallet and every asset in it are permanently inaccessible.** There is no seed-phrase recovery, guardian, social recovery or admin. This is exactly like losing an EOA private key. |
| Wallet key stolen | The thief controls the wallet completely, including signing large trades: the trade signature uses the same key. |
| Hook fee-admin key lost | The pool fee is frozen forever. Swaps keep working. |

The key file holds the FIPS 204 seed. It is stored with 0600 permissions in `~/.clanker-0134987/keys`, outside the repository, because the repository volume (NTFS/FUSE) ignores Unix permissions. Set `QG_KEY_PASSPHRASE` to encrypt it (scrypt + AES-256-GCM).

## Limitations (read before relying on anything here)

- **The threshold is per swap, not cumulative.** A $50,000 trade split into six swaps of ≤ $10,000 needs no trade signature. Each swap still needs a normal ML-DSA UserOperation signature. A cumulative limit would need per-account rate accounting, which isn't implemented.
- **The trade signature uses the same key as the UserOperation.** It is an explicit, independently verified confirmation bound to the exact trade, **not a second factor**. A separate trade key was not part of the specification and is not implemented.
- **Bundler compatibility is evidenced for ONE public bundler only.** Locally, `handleOps` was called directly. On Base Sepolia, Pimlico's public endpoint accepted, simulated and included ML-DSA UserOperations (see below). Validation costs about 1.4M gas and signatures are 2.4 KB, so other bundlers, stricter ERC-7562 enforcement, or future gas caps may reject these operations; that is untested.
- **ERC-1271 costs about 1.28M gas.** dApps that cap the gas of `isValidSignature`, expect ECDSA (`ecrecover`) signatures, or require EOAs (`tx.origin == msg.sender`, EOA-only flows) will not work with this wallet. **This is not a drop-in EOA replacement.**
- **No ERC-721/ERC-1155 receiver hooks**, so `safeTransferFrom` to the wallet fails. **No paymaster support.** **The router rejects native-ETH pools** (ERC-20 only).
- **The oracle is a test feed locally.** Anvil has no Chainlink network, so the feeds are Chainlink's own `MockV3Aggregator`, set by the deploy script. Production would need real feeds, heartbeat-appropriate staleness limits and, on L2s, a sequencer-uptime check.
- **Failed execution still costs gas.** If a swap is rejected inside a UserOperation, its effects (including any approval in the same batch) roll back. The account still pays gas, and the UserOperation nonce is consumed (standard ERC-4337 behaviour).
- **Every swap in this pool pays for two Chainlink reads in `afterSwap`.** A trade-signed swap pays about 1.4M gas more for the extra ML-DSA verification.
- **Nothing is audited:** the ML-DSA verifier (Fireblocks, research code), the noble signer (self-audited), and all contracts here.

## Base Sepolia deployment

What exists on-chain (details, links and per-contract bytecode/source status: the registry and docs/RESULTS.md):

| Component | Address |
|---|---|
| EntryPoint v0.7.0 (canonical, **reused**, equals the official source) | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |
| Official Uniswap v4 PoolManager (**reused**) | `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408` |
| MLDSA44Verifier, Keccak helper, fee-admin key blob (**reused** from the original deployment) | `0x764AF6ca…aeb1`, `0x6425644F…3aF6`, `0x6f2A7709…C48c` |
| MLDSAAccountFactory | `0xABE6e690c015392cda65c229667441aBA0b95849` |
| QuantumSwapRouter (trusted adapter) | `0x8f7e32c504Ad37C5cE177de67AaF609FCaB26626` |
| QuantumSwapGuardHook, Chainlink-priced pool (qUSD/qETH) | `0xd9DF5A70A9de1CB3d60d5c8c8cBcF00D5c4fa040` |
| QuantumSwapGuardHook, real-token pool (Circle USDC / WETH9) | `0xa97b5E87fD8674FFBC36b69A8a8652A505a9A040` |
| QuantumSwapGuardHook, oracle-fault test pool (**test feeds, not Chainlink**) | `0xeb7cc683C9fBcc543d2B42Adcf021a7B4Ce3a040` |
| Smart wallet created for the live tests | `0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe` |

**There is no "MLDSAAccount implementation" contract.** By design accounts are standalone immutable contracts that the factory CREATE2-deploys per key. There are no proxies and no upgrade path, so there is nothing to deploy as an implementation.

**Why three pools, and what each one proves about the oracle:**

1. **Chainlink-priced pool (qUSD/qETH).** The qUSD and qETH tokens are *worthless test tokens*. They are priced by configuration with the **genuine** Chainlink Base Sepolia feeds USDC/USD (`0xd30e…5165`) and ETH/USD (`0x4aDC…7cb1`). A feed for these exact tokens cannot exist, and real balances (about 16 USDC, 0.3 ETH) cannot reach the $10,001–$50,000 test sizes, so this mapping is deliberate and declared. It tests the threshold logic against genuine oracle data; it does **not** claim that qUSD is USDC.
2. **Real-token pool (Circle USDC / WETH9).** Real tokens paired with the feeds of the same asset (verified on-chain: token symbol ↔ feed description, decimals). Swaps in both directions work. The threshold cannot be reached with real balances, and that is recorded as **untested**.
3. **Oracle-fault pool.** The same hook and valuer code with `FaultInjectableAggregator` test feeds, so stale, zero, negative and reverting feeds could be produced on-chain. A genuine Chainlink feed cannot be forced into those states, so those behaviours are **untested on live Chainlink feeds**; they are exercised only on this fixture.

**Public bundler:** UserOperations were accepted, simulated, and included by Pimlico's public bundler endpoint (EntryPoint v0.7, Base Sepolia, no API key), including a Uniswap swap, and a tampered signature was rejected in the bundler's own simulation. This is **one** bundler on **one** day; other bundlers, or stricter ERC-7562 enforcement later, may behave differently. Bundler gas estimation reported a verification gas limit of about 1.39–1.41M for these accounts.

**Base Sepolia limitations:** the Chainlink feeds there are testnet feeds with testnet guarantees; ERC-1271 validation was tested via `eth_call` (about 1.34M gas), not inside a transaction; the official `PoolSwapTest` and `PoolModifyLiquidityTest` routers are Uniswap's test routers, not the production ones.

## Running it

```bash
script/build-verifier.sh && script/build-entrypoint.sh
forge test --match-contract 'MLDSAAccountTest|QuantumSwapGuardTest'
(cd signer && npm test)
script/wallet-e2e.sh      # full local demonstration on a fresh Anvil chain
```
