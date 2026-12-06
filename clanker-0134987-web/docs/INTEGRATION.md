# clanker-0134987-web: integration guide and test evidence

## Endpoints

| purpose | default | notes |
|---|---|---|
| reads, receipts | `https://sepolia.base.org` | returns HTTP 413 on filtered `eth_getLogs`, so it is not used for logs |
| logs | `https://base-sepolia-rpc.publicnode.com` | needs an address filter and ≤ 50,000 blocks per request; the app uses 45,000 |
| bundler | `https://public.pimlico.io/v2/84532/rpc` | EntryPoint v0.7; no key; **rate-limited**, so 429/5xx are retried with backoff |

Override them with the `NEXT_PUBLIC_*` variables in `.env.example`. A private RPC or bundler URL with an API key
ends up in the browser bundle, so use only keys meant to be public.

## Contracts used (from the registries)

| role | address |
|---|---|
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |
| MLDSAAccountFactory | `0xABE6e690c015392cda65c229667441aBA0b95849` |
| QuantumSwapRouter (trusted router) | `0x8f7e32c504Ad37C5cE177de67AaF609FCaB26626` |
| MLDSA44Verifier | `0x764AF6ca85AC3A5e9E1e0C07FA1236c0f2D7aeb1` |
| Keccak helper | `0x6425644F57a329655565E9075A08D5a01f4e3aF6` |
| Uniswap v4 PoolManager | `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408` |
| StateView | `0x571291b572ed32ce6751a2cb2486ebee8defb9b4` |
| PositionManager (official) | `0x4b2c77d209d3405f41a037ec6c77f7f5b8e2ca80` |
| V4Quoter (official) | `0x4a6513c898fe1b2d0e78d3b0e0a4a151589b1cba` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| CREATE2 deployer (key blobs) | `0x4e59b44847b379578588920cA78FbF26c0B4956C` |

## Exact message formats (unchanged from the contracts and CLI signer)

| message | bytes | encoding |
|---|---|---|
| UserOperation | 128 | `abi.encode(keccak256("clanker-0134987/MLDSAAccount/v1/UserOperation"), userOpHash, uint256 validUntil, uint256 validAfter)`; signature field = `validUntil(6) ‖ validAfter(6) ‖ sig(2420)` |
| ERC-1271 | 128 | `abi.encode(keccak256(".../ERC1271"), chainid, account, hash)` |
| trade authorization | 480 | `abi.encode(TRADE_TAG, chainid, hook, router, account, poolId, currencyIn, currencyOut, zeroForOne, exactInput, amountIn, limit, recipient, nonce, deadline)`; passed as flat `abi.encode(uint256 nonce, uint256 deadline, bytes sig)` |
| fee update | 288 | `abi.encode(keccak256("clanker-0134987/QuantumGuardHook/v1"), chainid, hook, poolId, publicKeyHash, keccak256("SET_DYNAMIC_LP_FEE"), uint256 fee, nonce, deadline)` |

## Running the tests

```bash
npm run test               # unit + crypto (offline, except prepare.py via python3)
npm run test:integration   # REAL Base Sepolia: deploys a fresh wallet, sends UserOperations, swaps, liquidity, fee update
npm run build && npm run test:e2e   # REAL Base Sepolia through the UI (Playwright, injected test EOA)
```

The integration and E2E tests read the paying EOA key and the pool-operator ML-DSA key from
`~/.clanker-0134987/keys` (outside the repository; never printed). They need a few thousandths of Base Sepolia
ETH. Transactions are recorded in `test/results/integration-transactions.json` and
`test/results/e2e-transactions.json`.

## Recorded results (final clean run, 2026-12-06, Base Sepolia)

| suite | command | result |
|---|---|---|
| unit / crypto | `npm run test` | **19 / 19 passed** (signer interop, blob vs `prepare.py` and deployed code hashes, keystore interop both directions, revert decoding) |
| integration (real chain) | `npm run test:integration` | **25 / 25 passed** (`test/results/integration-results.json`) |
| E2E through the UI (real chain) | `npm run test:e2e` | **6 / 6 passed** (`test/results/e2e-results.json`) |

Transactions from the final integration run (all on BaseScan):

| step | tx | gas |
|---|---|---|
| deploy key blob (CREATE2) — EOA pays gas | `0xed00c1fe35ea051229b80bb3ee756c1190d960dee663fab98de5cef3a374c7db` | 4,443,489 |
| `factory.createAccount` — EOA pays gas | `0xad717b02de295e8c5c8e1a86c3b695e8c7532c796be667be2a4eb31d3e573677` | 2,144,549 |
| fund wallet 0.004 ETH (EOA transfer) | `0xdda3ff6f22958b6f479d6c52542e253130a0c0b67191b9814389e2449596330a` | 21,067 |
| UserOp: mint mock tokens (executeBatch, contract interaction) | `0xfe3b404f78c0ae82f631564b40435ab9591d4e15785fce9ba52c5858e284e8c8` | 1,510,117 |
| UserOp: send ETH | `0x07912d4d40290a896ffc3de99d8342b04be54d17a4058e6ebee207d43b25465c` | 1,415,689 |
| UserOp: ERC-20 transfer + approve | `0x6f8f5cf05b8efcbffdae037835173c33ad8bc5d8145ae97da14de9a47cf2dd14` | 1,454,269 |
| UserOp: small swap $100 | `0x55bb6ba24a047ded5f6a86bd4c51e52548467b136e4a35ea6b06d0777765769f` | 1,559,648 |
| UserOp: **large swap $15,000 with ML-DSA trade authorization** | `0x38c996358d3a19ba78acfc513f78fd101d565f3fdb17c5d3ebb882f2b2ffb68f` | 3,107,362 |
| UserOp: PositionManager mint (Permit2 + MINT_POSITION + SETTLE_PAIR) | `0xaae643287472f6d0c8fda2e199d16e7cc89616175814e99b7890b6c3c8acb78e` | 1,776,269 |
| UserOp: PositionManager decrease + burn | `0xa604ae6a92a3b8786a38c9a8b012c8a70db2fa06e259acb9cb511f1d98d1fe2e` | 1,556,115 |
| ML-DSA-signed `updateFee` 3500 → 4000, relayed by EOA | `0x45f9fabf3f0ce9c9ef656394c23115f02dd07e90e96741069b55e23afaf132cf` | 1,394,815 |

Gas column: `actualGasUsed` for UserOperations, receipt `gasUsed` for EOA transactions. Rejections
(tampered signature, expired window, large swap without authorization) were refused by the bundler during
simulation and left no on-chain trace, as expected.

E2E EOA transactions (blob deployment, account creation, funding, operator fee relay 4000 → 3500) are in
`test/results/e2e-transactions.json`. The E2E smart-wallet UserOperations (mint, $100 swap, $12,000 swap with
trade authorization, liquidity mint) were submitted by the UI through the bundler and are visible on the
Transactions page and in the screenshots.

### Coverage of the requested flows

| # | flow | where verified |
|---|---|---|
| 1 | wallet connection | E2E 01 (injected EIP-1193 wallet, RainbowKit modal, account menu, disconnect) |
| 2 | network switching | E2E 01 (wallet moved to chain 11155111 → banner → switch to 84532) |
| 3 | key generation | integration 03, E2E 02 (in-browser CSPRNG keygen, degenerate-key check) |
| 4 | export | E2E 02 (downloaded backup), wallet/security export buttons |
| 5 | encrypted backup / import | unit keystore (both directions with CLI), E2E 02 (download opens with CLI `loadKey`), E2E 03 (import, wrong password rejected) |
| 6 | address derivation | integration 04, E2E 02 |
| 7 | existing-wallet detection | integration 04 (reference wallet found from key alone), E2E 03 |
| 8 | deployment | integration 05, E2E 02 (via UI and injected EOA); no duplicate deployment |
| 9 | local signing | integration 06 (`userOpMessage` = account view, signature self-verified), every UserOp |
| 10 | UserOperation construction | integration 06 (local hash = `EntryPoint.getUserOpHash`) |
| 11 | bundler submission | integration 07–10, E2E 02 |
| 12 | balances | integration 07, wallet dashboard (E2E 02 screenshot) |
| 13 | approvals | integration 07 |
| 14 | transfers | integration 07 (ETH + ERC-20) |
| 15 | small swap | integration 09, E2E 02 |
| 16 | large swap (trade authorization) | integration 09 ($15,000), E2E 02 ($12,000) |
| 17 | tampered-signature rejection | integration 08 (UserOp), integration 11 (fee update, `InvalidSignature`) |
| 18 | fee-update signing | integration 11, E2E 03 (operator UI, plaintext CLI key re-encrypted) |
| 19 | pool data | integration 02, E2E 01 |
| 20 | liquidity | integration 10, E2E 02 (official PositionManager) |
| 21 | history | integration 12 (classification), E2E 02 (trade-authorization filter) |
| 22 | lock / no plaintext storage | integration 12, E2E 02 (storage scan, lock) |
