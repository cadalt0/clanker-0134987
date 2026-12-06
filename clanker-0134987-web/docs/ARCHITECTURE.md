# clanker-0134987-web: architecture

A static Next.js (App Router) client. There is **no backend**: every page reads Base Sepolia directly through
public RPC endpoints, and the only other network peer is the ERC-4337 bundler. Keys are generated, encrypted,
decrypted and used for signing only inside the browser tab.

```
browser tab
├── UI (React 19, Tailwind 4, Radix/shadcn-style components, Framer Motion, Recharts)
├── wagmi + RainbowKit ── connected EOA (ECDSA): pays gas / relays only
├── src/lib/crypto  ── ML-DSA-44 keygen/sign/verify, message encoders, key-blob builder, encrypted keystore,
│                      in-memory key session (the only place a secret exists)
└── src/lib/chain   ── viem reads, chunked eth_getLogs, UserOperation builder + bundler client,
                       swaps, trade authorizations, fee updates, PositionManager liquidity, history
        │                      │                         │
   NEXT_PUBLIC_RPC_URL   NEXT_PUBLIC_LOGS_RPC_URL   NEXT_PUBLIC_BUNDLER_URL (Pimlico public, EntryPoint v0.7)
```

## Configuration

`scripts/gen-config.mjs` reads `../deployments/base-sepolia-wallet.json` and `../deployments/base-sepolia.json`.
It only reads them; it never writes there. From them it writes `src/config/deployments.generated.ts`, a typed
`as const` object. No contract address is typed by hand anywhere in the app.

The only addresses outside the registries are the official Uniswap periphery (PositionManager, V4Quoter,
Permit2) in `src/config/index.ts`. The Security Center checks those on-chain: `poolManager()` and `permit2()`.

`src/config/networks.ts` is a network registry keyed by chain id: chain, RPC URLs, log-range limit, bundler and
deployments. Only Base Sepolia (84532) is present. wagmi's chains, the network menu and every lib function take
the chain id from this registry.

Pools offered in the UI:

| id | hook | assets | guard |
|---|---|---|---|
| `chainlink` | QuantumSwapGuardHook `0xd9DF…a040` | qUSD / qETH (**mock**) | ML-DSA fees + >$10k swap authorization (genuine Chainlink feeds) |
| `real` | QuantumSwapGuardHook `0xa97b…A040` | Circle USDC / WETH9 | same; only a few dollars of liquidity |
| `original` | QuantumGuardHook `0xEd6b…e000` | QGTB / QGTA (**mock**) | ML-DSA fees only |

The oracle-fault pool (`0xeb7c…a040`) is in `testOnlyPools` and is never offered.

## Cryptography (`src/lib/crypto`)

| module | origin | verified by |
|---|---|---|
| `mldsa.ts` | port of `signer/src/mldsa.mjs`; same pinned `@noble/post-quantum@0.7.1` | `test/unit/signer-interop.test.ts`: identical keys and deterministic signatures, cross-verification both ways, same degenerate-key rule |
| `messages.ts` | port of `signer/src/message.mjs` | byte equality with the CLI encoders (unit) and with the deployed contracts' views `feeUpdateMessage`, `tradeAuthorizationMessage`, `userOpMessage`, `erc1271Message` (integration) |
| `blob.ts` | TypeScript port of `lib/evm-ml-dsa-verifier/prepare/prepare.py` | byte equality with `prepare.py` on random keys; reproduces the code hashes of both blobs already deployed on Base Sepolia (`test/unit/blob.test.ts`) |
| `keystore.ts` | browser implementation of `signer/src/keystore.mjs` (scrypt N=2^17, r=8, p=1 + AES-256-GCM via WebCrypto) | browser backups open with the CLI `loadKey`, and CLI backups open in the browser (`test/unit/keystore.test.ts`, E2E download test) |
| `session.ts` | new | integration and E2E (lock wipes and refuses to sign) |

Every UserOperation hash, trade message and fee message is compared byte for byte with the contract's own
view or the EntryPoint's `getUserOpHash` **before** signing. On a mismatch the app refuses to sign.

## Smart-wallet creation

1. Key generation: `crypto.getRandomValues(32)` → FIPS 204 KeyGen. The public key is validated with the
   degenerate-key floor (≥ 960 large t1 coefficients, the same rule as `MLDSAKeyLib`) and by re-deriving it from
   the seed.
2. Blob: `buildPkBlob(pk)` produces 20,545 bytes. It is deployed through the canonical CREATE2 deployer
   `0x4e59…956C` with the fixed salt `keccak256("clanker-0134987/pk-blob/v1")` and the scripts' wrapper
   `0x61 LLLL 80600c6000396000f3 ‖ blob`, so the blob address is a pure function of the key.
3. Account: `MLDSAAccountFactory.getAddress(pk, blob)` gives the address. `createAccount` deploys it, and the
   factory validates the key and blob on-chain. If the account already exists, `createAccount` returns it and
   nothing is deployed twice.
4. Existing-wallet detection: `AccountCreated(account, publicKeyHash indexed, pkBlob)` logs are filtered by key
   hash. This finds accounts created with any blob, for example the reference wallet, whose blob was deployed
   with CREATE.

Steps 2 and 3 are plain transactions from the connected EOA, which pays gas and gets no authority. The
account's only signer is the ML-DSA key.

## UserOperations (`src/lib/chain/userop.ts`)

`prepareUserOp`:
- reads the nonce (`EntryPoint.getNonce(sender, 0)`) and the gas price (`pimlico_getUserOperationGasPrice`).
- runs `eth_estimateUserOperationGas` with a real ML-DSA signature over a *different* message, so the verifier
  runs to completion and the bundler measures real verification cost (~1.4M gas).
- adds a margin (vgl ×1.2, cgl ×1.3, pvg ×1.2) and checks that balance + deposit covers the prefund.
- computes the userOpHash locally and checks it against the EntryPoint view.
- signs `userOpMessage(hash, validUntil = now + 15 min, validAfter = 0)` and self-verifies the signature.

`submitUserOp` then calls `eth_sendUserOperation` (the returned hash must equal the local one) and polls
`eth_getUserOperationReceipt`. It decodes `UserOperationRevertReason` when execution reverted. Bundler calls
retry HTTP 429 and 5xx responses with exponential backoff.

Errors are classified (`UserOpError.kind`):
- `invalid-signature` (AA24 / signature)
- `nonce` (AA25)
- `expired` (AA22)
- `insufficient-funds` (AA21 / prefund)
- `gas` (AA26 / AA40 / AA41 / AA51 / AA95)
- `execution` (simulation revert, with the hook/router error decoded)
- `bundler`
- `network`
- `not-deployed`

## Swaps and trade authorizations

All swaps call `QuantumSwapRouter.swap(SwapRequest)`, exact input with a signed minimum output.

**Smart-wallet swaps** are one atomic batch: `approve(router, amountIn)` followed by `swap`.

**Authorization:** the app calls the same `valuer.usdValue(currencyIn, amountIn)` the hook evaluates.
- It re-reads the value immediately before building the operation.
- If it is above $10,000 or the oracle status is not OK, the app reads `tradeNonce(account)`.
- It builds the 480-byte trade message, compares it with `hook.tradeAuthorizationMessage`, signs it, and passes
  `abi.encode(nonce, deadline, signature)` (flat) as `tradeAuthorization`.

**Quotes:**
- Small swaps use the official V4Quoter.
- Above $10,000 the hook refuses the quoter (`LargeSwapRequiresTrustedRouter`), so a constant-liquidity
  estimate is shown and labeled as such. The signed minimum output is enforced on-chain.

**EOA swaps** are approve + swap from the connected EOA. They are allowed only below the threshold and are
labeled "ECDSA (EOA transaction)" everywhere.

## Liquidity

The official v4 PositionManager `0x4b2c…ca80` is used. Its `poolManager()` and `permit2()` were checked
on-chain, and it had 34,710 minted positions when this was built.
- Encoding uses `@uniswap/v4-sdk` `V4PositionPlanner` (MINT_POSITION + SETTLE_PAIR, DECREASE_LIQUIDITY +
  BURN_POSITION + TAKE_PAIR).
- Amounts come from the SDK's `Position.fromAmounts`.
- Approvals: ERC-20 → Permit2, then Permit2 → PositionManager.
- Positions are discovered from PositionManager `Transfer` logs, checked with `ownerOf`, and decoded via
  `getPoolAndPositionInfo`.

PoolSwapTest and PoolModifyLiquidityTest are never called.

## Fee management

The operator panel renders only if the unlocked key's `keccak256(publicKey)` equals the hook's immutable
`publicKeyHash`, read on-chain. The flow:
1. The app checks the new fee against the hook's rules (bounds, step, interval).
2. It builds the 288-byte message and compares it with `hook.feeUpdateMessage`.
3. It signs locally and self-verifies.
4. The connected EOA relays `updateFee(fee, nonce, deadline, signature)` after an `eth_call` simulation.

## History

History comes from logs on the logs RPC, in chunks of 45,000 blocks:
- PoolManager `Swap` (by pool id)
- router `Swapped`
- hook `TradeAuthorized` and `DynamicFeeUpdated`
- EntryPoint `UserOperationEvent` and `UserOperationRevertReason` (by sender)
- factory `AccountCreated`

Classification rules are in `src/lib/chain/history.ts`. A swap is labeled ML-DSA only if its router `Swapped`
account is `factory.isAccount` **and** the transaction was sent to the EntryPoint. Swaps through PoolSwapTest are
labeled "EOA via PoolSwapTest (test router)".

## Caching and refresh

TanStack Query refresh intervals:
- pool state: 15–20 s
- wallet state: 12 s
- activity: 30 s
- fee history: 60 s

Log queries are memoised for 15 s. Viem batches JSON-RPC and multicall.
