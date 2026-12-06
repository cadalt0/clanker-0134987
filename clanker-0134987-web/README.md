<p align="center"><img src="../assets/icon.svg" width="72" height="72" alt="clanker-0134987 logo"></p>

# clanker-0134987-web

Web app for **clanker-0134987**: Uniswap v4 pools and ERC-4337 smart wallets authorized by **ML-DSA-44**
(NIST FIPS 204) signatures that are verified on-chain. It runs on **Base Sepolia (84532) only**.

- No backend. Keys are generated, encrypted and used only in the browser tab.
- The connected EOA (MetaMask, Rabby, …) is **not** converted into anything. It only pays gas for public
  deployments, funds the smart wallet, relays already-signed fee updates and makes its own clearly labeled ECDSA
  swaps.
- Every address comes from the repository's deployment registries through a generated, typed config.
- Nothing in the existing repository (contracts, deployments, scripts, signer) is modified.

## Run

```bash
cd clanker-0134987-web
npm install
cp .env.example .env.local      # optional; every value has a public default
npm run gen:config              # optional: regenerate src/config/deployments.generated.ts from ../deployments/*.json
npm run dev                     # http://localhost:3000
# production
npm run build && npm start
```

Requirements: Node ≥ 22. `python3` is needed only by the unit test that compares the blob builder with
`prepare.py`.

## Pages

| route | what it does |
|---|---|
| `/` Overview | live pool table (price, dynamic fee, liquidity, protection), Chainlink ETH/USD, recent activity classified by authorization type |
| `/pools`, `/pools/[id]` | per-pool dashboard: price, fee, liquidity, **fee-history chart** (from `DynamicFeeUpdated`), swaps, swap-authorization config and feed health, contracts; **operator-only fee management** |
| `/swap` | protected swaps through the QuantumSwapRouter from the ML-DSA wallet (UserOperation, plus trade authorization above $10k) or from the EOA (below the threshold only) |
| `/liquidity` | add/remove positions through the **official v4 PositionManager** (Permit2), from the smart wallet (atomic batch) or the EOA |
| `/wallet` | create (in-browser keygen, encrypted backup), import (validated against the chain), deploy (CREATE2 blob + factory), fund, dashboard (balances, nonce, deposit, UserOperations), send / receive / approve / arbitrary contract call / mint mock tokens, export, lock |
| `/transactions` | all activity from logs, with filters: ML-DSA wallet ops, ML-DSA trade authorizations, ML-DSA fee updates, EOA transactions; plus transactions submitted from this browser |
| `/security` | algorithm and FIPS 204 reference, on-chain integrity checks, contract verification status, your wallet's on-chain key match, trade authorizations, failed attempts (on-chain vs frontend-only), key controls |

## Stack

- Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4.
- shadcn/ui-style components on Radix primitives (`src/components/ui`), Framer Motion, Recharts.
- viem 2.58 (the same pin as `../testnet`), wagmi 2, RainbowKit 2, TanStack Query.
- `@uniswap/v4-sdk` (`V4PositionPlanner`, `Position`) for liquidity.
- `@noble/post-quantum@0.7.1` and `@noble/hashes@2.4.0`, the same pins as the tested CLI signer in `../signer`.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): modules, flows, configuration.
- [docs/SECURITY.md](docs/SECURITY.md): authorization boundaries, key handling, what the UI does and does not claim.
- [docs/INTEGRATION.md](docs/INTEGRATION.md): endpoints, contracts, message formats, tests and recorded results.
- `docs/screenshots/`: screenshots from the E2E run against Base Sepolia.

## Known limitations

- **Base Sepolia only.** Mainnet is deliberately absent from the network registry.
- The Pimlico **public** bundler is rate-limited. The app retries with backoff, but bursts can still fail with
  "rate limit". Set `NEXT_PUBLIC_BUNDLER_URL` to your own endpoint for heavy use.
- Swaps are **exact-input only**.
- Above $10,000 the hook refuses the V4Quoter, so large-swap output is a constant-liquidity **estimate** (labeled).
  The signed minimum output protects the trade.
- The $10,000 threshold is per swap. Splitting a trade into smaller swaps is not prevented.
- The USDC/WETH pool holds only a few dollars of real liquidity, so large swaps there are impractical. The
  threshold is demonstrated with the qUSD/qETH **mock-token** pool, which is valued by genuine Chainlink feeds.
- Liquidity UI: full-range positions only.
- The EOA fee-relay and liquidity paths send several transactions in sequence (no atomic batching for EOAs).
- Smart-wallet creation needs an EOA to pay for the 20,545-byte key-blob deployment and the factory call. The
  `initCode` path (account created inside the first UserOperation) is not used.
- Rejected signatures never reach the chain, so the "failed attempts" list for them is this browser's local record.
- WalletConnect is offered only if `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` is set. Otherwise browser-extension
  wallets and Coinbase Wallet are available.

## Verifying the integration

Every claim above can be checked against a specific line. Paths are relative to this folder unless marked
`../`, which is the contracts repository. Line numbers are as of this commit; re-check with `grep -n` if the files change.

### Uniswap v4 (official deployments, used as-is)

| What | Address (Base Sepolia) | Where it's used in the app | Check |
|---|---|---|---|
| PoolManager | `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408` | hook constructor (`../src/QuantumSwapGuardHook.sol:54`, `../src/QuantumGuardHook.sol:58`); registry `official.uniswapV4PoolManager` | `Security Center → PositionManager → PoolManager` and `Hook … PoolManager` checks |
| StateView | `0x571291b572ed32ce6751a2cb2486ebee8defb9b4` | `src/lib/chain/pools.ts` (`readPoolState`, `getSlot0`/`getLiquidity`) | `test/integration/flows.test.ts` → "02 pool data" |
| PositionManager | `0x4b2c77d209d3405f41a037ec6c77f7f5b8e2ca80` | `src/config/index.ts:10`; `src/lib/chain/liquidity.ts:27` (`planMint`), `:38` (`mintUnlockData`), `:46` (`decreaseUnlockData`), `:82` (`positionsOf`) | `test/integration/flows.test.ts` → "10 liquidity" |
| V4Quoter | `0x4a6513c898fe1b2d0e78d3b0e0a4a151589b1cba` | `src/config/index.ts:11`; `src/lib/chain/swap.ts:29` (`quoteExactIn`) | `test/e2e/02-wallet-lifecycle.spec.ts` (quote shows "V4Quoter") |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | `src/config/index.ts:12`; `src/lib/chain/liquidity.ts:56` (`approvalCalls`) | liquidity integration test |
| v4 SDK | `@uniswap/v4-sdk@2.4.7` | `src/lib/chain/liquidity.ts` (`V4PositionPlanner`, `Position.fromAmounts`) | liquidity integration test |

Hooks wired to the PoolManager: `QuantumSwapGuardHook` `0xd9DF…a040` (chainlink), `0xa97b…A040` (real),
`QuantumGuardHook` `0xEd6b…e000` (original). Their `beforeInitialize` reverts (`../src/QuantumSwapGuardHook.sol:343-345`),
so a pool exists only from the hook's constructor.

### Project contracts (not Uniswap code)

| Behaviour the UI relies on | Contract line | Client line | Test |
|---|---|---|---|
| Large-swap check: value > $10,000 or oracle not OK ⇒ authorization | `../src/QuantumSwapGuardHook.sol:225` (`afterSwap`), `:240` (threshold), `:50` (`TRADE_AUTH_THRESHOLD_USD`) | `src/lib/chain/pools.ts` (`valuation`), `src/lib/chain/swap.ts:60` (`swapCalls`) | integration "09" (small and $15k swaps), E2E 02 |
| Trade authorization nonce | `../src/QuantumSwapGuardHook.sol:275` (`tradeNonce[h.account] = expected + 1`) | `src/lib/chain/swap.ts:88` (`onchainTradeMessage` compares bytes) | integration "09" |
| Trade message (480 B) | `../src/QuantumSwapGuardHook.sol:281` (`tradeAuthorizationMessage`) | `src/lib/crypto/messages.ts:79` (`tradeMessage`), `src/lib/chain/swap.ts:81` (`buildTradeAuthorization`) | `test/unit/signer-interop.test.ts` (trade message), integration "09" |
| Trade authorization decode (flat `nonce, deadline, sig`) | `../src/QuantumSwapGuardHook.sol:251` | `src/lib/chain/swap.ts:81` | integration "09" |
| Protected swap entry point | `../src/swap/QuantumSwapRouter.sol:66` (`swap`) | `src/lib/chain/swap.ts:60` (`swapCalls`) | integration "09" |
| Fee update (ML-DSA signed, operator-only) | `../src/QuantumSwapGuardHook.sol:192` (`updateFee`), `:209` (`feeUpdateMessage`); original hook `../src/QuantumGuardHook.sol:200`, `:228` | `src/lib/chain/fee.ts:14` (`checkFeeUpdate`), `:33` (`updateFeeTx`); `src/lib/crypto/messages.ts:45` (`feeUpdateMessage`) | integration "11", E2E 03 |
| Oracle valuation (fail-closed) | `../src/oracle/ChainlinkUsdValuer.sol:75` (`usdValue`) | `src/lib/chain/pools.ts` (`valuation`) | integration "09" |
| Account validates ML-DSA UserOperations only | `../src/wallet/MLDSAAccount.sol:94` (`_validateSignature`), `:113` (`userOpMessage`), `:131` (`erc1271Message`) | `src/lib/crypto/messages.ts:54` (`userOpMessage`), `:70` (`erc1271Message`) | integration "06" (userOpHash, ERC-1271) |
| Factory creates or returns the account (no duplicates) | `../src/wallet/MLDSAAccountFactory.sol:28` (`createAccount`), `:36` (`getAddress`) | `src/lib/chain/smart-account.ts:16` (`BLOB_SALT`), `:72` (`blobDeployTx`), `:35` (`findAccountsByKey`) | integration "04", "05" |
| Key blob (20,545 B, `prepare.py` layout) | `../lib/evm-ml-dsa-verifier/prepare/prepare.py` | `src/lib/crypto/blob.ts:72` (`buildPkBlob`), `:108` (`blobInitCode`) | `test/unit/blob.test.ts` (byte equality + deployed codehashes) |
| Encrypted backup format (scrypt + AES-GCM) | `../signer/src/keystore.mjs` | `src/lib/crypto/keystore.ts` (`encryptSeed`, `decryptSeed`, `parseRecord`) | `test/unit/keystore.test.ts` (both directions) |
| ML-DSA sign / keygen (noble 0.7.1) | `../signer/src/mldsa.mjs` | `src/lib/crypto/mldsa.ts:16` (`keygenFromSeed`), `:32` (`signPure`) | `test/unit/signer-interop.test.ts` |
| UserOperation hash equals EntryPoint's | EntryPoint v0.7 `getUserOpHash` | `src/lib/chain/userop.ts:57` (`localUserOpHash`), `:181` (on-chain comparison) | integration "06" |
| Bundler submit / receipt (Pimlico) | ERC-4337 JSON-RPC | `src/lib/chain/userop.ts:83` (`bundlerRpc`), `:161` (estimate), `:194` (send) | integration "07–08" |
| Activity labels (ML-DSA vs EOA) | router `Swapped`, EntryPoint `UserOperationEvent`, `TradeAuthorized` | `src/lib/chain/history.ts:48-50` (account routing), `:15` (kind labels) | integration "12" |

### Running the checks

```bash
npm run test                  # crypto and decoding, offline
npm run test:integration      # every "Chain" row above, against Base Sepolia
npm run test:e2e              # the same flows through the UI
```
Recorded results are in `docs/INTEGRATION.md`.
