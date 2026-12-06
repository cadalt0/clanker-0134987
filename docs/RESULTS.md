# Test results and measurements

All numbers below were produced on this machine with Foundry 1.10.1 (stable), Node 26, Python 3.14. Rerun with the commands in the README. Nothing here is copied from external claims unless marked *reported*.

## Verifier validation (M1)

| Check | Result |
|---|---|
| Upstream suite, evm-ml-dsa-verifier `cca262b` (`forge test`, 39 suites) | **320 / 320 passed** |
| `verify()` gas, upstream harness (`test_e2e_10`) | **1,228,811** (*reported* upstream on a nightly build: 1,226,311) |
| `verify()` gas, our test, 288-byte message, cold accounts, incl. external call | **1,314,402** |
| NIST ACVP ML-DSA-44 on-chain: 136 cases (`test_nistAcvpVectors`) | **136 / 136 correct**: 8 accepted (pure, empty context), 128 rejected (context-bound, HashML-DSA, NIST-invalid) |
| Independent signer (noble), 15 message lengths incl. 0, 733, 734, 735, 4096, hedged + deterministic | all accepted |
| Bit flips in c̃, z and h; modified/extended message; wrong key; truncated, extended or empty signature | all rejected |
| Non-empty context; HashML-DSA (SHA-256, SHA-512) | all rejected |
| Truncated, oversized, corrupted or missing blob | all rejected |
| Fuzz: random 2,420-byte signatures (256 runs) | all rejected |
| Executable code, evm osaka vs prague builds | identical (only CBOR metadata differs), so no Osaka-only opcodes |

## Signer validation (`signer/`, `npm test`)

| Check | Result |
|---|---|
| ACVP keyGen ML-DSA-44: seed → (pk, sk) | **25 / 25 byte-exact** |
| ACVP sigGen pure (30) + sigGen-tr1 pure (60) | all verify |
| ACVP sigVer pure (15) | verdict = NIST `testPassed` for all |
| ACVP HashML-DSA sigGen/sigVer | all match, except **26 skipped**: noble refuses pre-hashes below 128-bit strength (SHA2-224, SHA2-512/224, SHA3-224) by policy. Not used by the hook. |
| Degenerate-key floor, seed re-derivation, message encoding, blob determinism | pass |

## Hook security suite (M3, `test/QuantumGuardHook.t.sol`, 24 tests, all pass)

These run on the official PoolManager with the official test routers.

| # | Scenario | Result |
|---|---|---|
| 1 | Valid signature updates the fee | fee changes in PoolManager; nonce increments |
| 2 | Invalid signature (bit flip, zeros) | `InvalidSignature` |
| 3 | Modified fee | `InvalidSignature` |
| 4 | Modified nonce | `InvalidSignature` / `InvalidNonce` |
| 5 | Expired signature; extending the deadline | `SignatureExpired` / `InvalidSignature` |
| 6 | Replay | `InvalidNonce` |
| 7 | Wrong chain ID (signed for 84532; replayed after `vm.chainId`) | `InvalidSignature` |
| 8 | Wrong hook address | `InvalidSignature` |
| 9 | Wrong pool ID; another ML-DSA key | `InvalidSignature` |
| 10 | ECDSA-only (deployer, any EOA); direct `PoolManager.updateDynamicLPFee` | `InvalidSignature` / `UnauthorizedDynamicLPFeeUpdate` |
| 11 | Key replacement | no DELEGATECALL, SELFDESTRUCT, CALLCODE or CREATE in the runtime; storage holds only nonce and lastFeeUpdate; unknown selectors and plain ETH sends revert; a simulated blob swap gives `PkBlobTampered` |
| 12 | Malformed keys/blobs: wrong pk length, degenerate pk (t1 = 0, with a correct blob), truncated blob, bad prefix, blob of another key, non-canonical coefficient, wrong helper, missing verifier, bad fee config | each reverts with its specific error |
| 12b | Another pool using this hook (dynamic or static fee) | `initialize` reverts |
| 13 | Fee outside [min, max] | `FeeOutOfBounds` |
| 14 | Step above `maxFeeStep`; step exactly at the limit | `FeeStepTooLarge` / accepted |
| 15 | Update before `minUpdateInterval` | `UpdateTooSoon` |
| 16 | Key loss: no signature, wrong key, guessed admin selectors, direct PoolManager call | all fail; the pool keeps swapping |
| 17 | Compromised key | 3000 → 10000 takes 4 updates over ≥ 4 intervals; greedy jumps and double updates rejected; > max rejected |
| 18 | Real swaps | fee 0.30%: 1e14 in → 99,690,060,900,928 out; 0.50%: 99,490,100,734,976 out; liquidity removable |
| — | Signer and contract encode identical 288-byte messages; hook address flags = BEFORE_INITIALIZE exactly; initial fee set at creation | pass |

## Gas

| Operation | Gas | Where measured |
|---|---|---|
| `updateFee` (incl. ML-DSA-44 verify) | 1,416,351 | forge test |
| `updateFee` transaction | 1,411,597 – 1,412,547 | Anvil (varies slightly with each hedged signature) |
| `updateFee` transaction | 1,411,905 | Anvil fork of Base Sepolia (official PoolManager) |
| Deploy Keccak helper (21,622 B) | 4,716,328 | Anvil |
| Deploy MLDSA44Verifier (24,032 B) | 5,175,028 | Anvil |
| Deploy public-key blob (20,545 B) | 4,434,361 – 4,434,649 | Anvil (varies with zero bytes in the blob) |
| Deploy QuantumGuardHook via CREATE2, incl. pool init, first fee and on-chain key checks | 2,985,235 – 2,985,767 | Anvil |
| Add full-range liquidity (PoolModifyLiquidityTest) | 293,472 | Anvil |
| Swap (PoolSwapTest) | 139,340 | Anvil |

The hook adds **zero gas to swaps**: no swap flags are set, so the PoolManager never calls it.

## Official-code equivalence

The locally compiled v4-core contracts were compared byte-for-byte with Uniswap's Base Sepolia deployments, masking only immutable slots:

| Contract | Local | On-chain | Differing non-immutable bytes |
|---|---|---|---|
| PoolManager | 24,009 B | 24,009 B | **0** |
| PoolSwapTest | 6,950 B | 6,950 B | **0** |
| PoolModifyLiquidityTest | 6,050 B | 6,050 B | **0** |

## Base Sepolia facts (read-only probes)

- Chain 84532. The official v4 contracts and the CREATE2 proxy `0x4e59…956C` are deployed.
- The EIP-170 limit of 24,576 B is enforced (24,577 B fails), so the verifier fits with 544 B to spare.
- The 2^24 per-transaction execution cap is enforced. Transient storage works.
- Deployment costs about 200 gas/byte. Base fee about 0.005 gwei; L1 data fee about 1.4e-9 ETH for a 24 KB transaction.

## Base Sepolia deployment (M4) — live, chain 84532

Executed by `script/base-sepolia.sh` against Uniswap's official v4 deployment. Every value below was re-read from the chain afterwards (RPC `eth_getCode`, `eth_getTransactionReceipt`, Uniswap's `StateView`), not taken from script output. Raw data: `deployments/base-sepolia.json`, `deployments/base-sepolia-demo.json`.

### Contracts

BaseScan links are `https://sepolia.basescan.org/address/<address>`.

| Contract | Address | Notes |
|---|---|---|
| **QuantumGuardHook** | [`0xEd6bD3AafBB85aa90DEa350d1fc85fAc9A56e000`](https://sepolia.basescan.org/address/0xEd6bD3AafBB85aa90DEa350d1fc85fAc9A56e000) | CREATE2 salt `0x1b59`; address low 14 bits = `0x2000` = exactly `BEFORE_INITIALIZE`; 6,990 B |
| MLDSA44Verifier | [`0x764AF6ca85AC3A5e9E1e0C07FA1236c0f2D7aeb1`](https://sepolia.basescan.org/address/0x764AF6ca85AC3A5e9E1e0C07FA1236c0f2D7aeb1) | 24,032 B, unmodified upstream `cca262b` |
| Keccak-f[1600] helper | [`0x6425644F57a329655565E9075A08D5a01f4e3aF6`](https://sepolia.basescan.org/address/0x6425644F57a329655565E9075A08D5a01f4e3aF6) | 21,622 B; codehash `0x4afb4435…817b` equals the pin in the verifier and hook |
| ML-DSA-44 public-key blob | [`0x6f2A77092647a7430D044c64aAe51BFD8648C48c`](https://sepolia.basescan.org/address/0x6f2A77092647a7430D044c64aAe51BFD8648C48c) | 20,545 B; codehash `0xc93e1306…d2c4` equals `hook.pkBlobCodehash()` |
| Test token (QGTA) | [`0xEb3888eFa2FA05e59D28cBf083f283e7998ecef9`](https://sepolia.basescan.org/address/0xEb3888eFa2FA05e59D28cBf083f283e7998ecef9) | worthless MockERC20 |
| Test token (QGTB) | [`0x20A4Fe60D021107A665a642a206A0be49DBF1Bc9`](https://sepolia.basescan.org/address/0x20A4Fe60D021107A665a642a206A0be49DBF1Bc9) | worthless MockERC20 |
| Uniswap v4 PoolManager (official) | [`0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`](https://sepolia.basescan.org/address/0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408) | Uniswap's deployment, not ours |
| PoolSwapTest / PoolModifyLiquidityTest (official) | [`0x8B5bcC36…D3B9`](https://sepolia.basescan.org/address/0x8B5bcC363ddE2614281aD875bad385E0A785D3B9) / [`0x37429cD1…3039`](https://sepolia.basescan.org/address/0x37429cD17Cb1454C34E7F50b09725202Fd533039) | Uniswap's deployments |
| Deployer / fee-update submitter | [`0xb585f8e0…46A3`](https://sepolia.basescan.org/address/0xb585f8e096e17dFB1f0B20FA0F9eC9Da4b2646A3) / [`0x56070538…9e02`](https://sepolia.basescan.org/address/0x560705380a176509DD5B10C355e52F6Cc6Be9e02) | ordinary EOAs. The submitter has no authority; it only pays gas. |

**Pool ID:** `0x007c432283b8798296b77d5a1c16ed2ac9e7403640a18ca7c463abc51df6b416` (dynamic fee, tick spacing 60, hook = QuantumGuardHook).
**ML-DSA-44 public key hash (permanent, immutable in the hook):** `0xac9bd3166b0e99180e705c20b1f33e4fdd354d060e8fcf103f7a381aee734948`.

### Transactions

| Step | Gas used | Transaction |
|---|---|---|
| Deploy QGTA / QGTB | 908,452 each | [`0x4ad6361f…ed8a`](https://sepolia.basescan.org/tx/0x4ad6361fda9dcbaf3d23737a968b09b044ea308891d88d5bfe8c2b8c5a22ed8a), [`0x422e7e9e…dc3a`](https://sepolia.basescan.org/tx/0x422e7e9e09e07f3fc83d30f15f24e584749fe29302a8640e38b0f6aae7e2dc3a) |
| Deploy Keccak helper | 4,716,328 | [`0xac26b375…f106`](https://sepolia.basescan.org/tx/0xac26b375760ce470b95e62124a824ceaee63380b9c44fddf58b00e78d3d0f106) |
| Deploy MLDSA44Verifier | 5,175,028 | [`0x3b321847…2f51`](https://sepolia.basescan.org/tx/0x3b3218472ace8de8912d8cbff2772c3f4dc05c0a862832aa1086f6a14fe02f51) |
| Deploy public-key blob | 4,434,469 | [`0x45458a89…81f2`](https://sepolia.basescan.org/tx/0x45458a8911c3e0ac9e3f1b90eb85a19bede03262bc153e0454191d64c21a81f2) |
| **Deploy QuantumGuardHook, create the pool, set the first fee (3000)** | 2,983,279 | [`0x7f407b00…c508`](https://sepolia.basescan.org/tx/0x7f407b00a14ba1a5c9752ee4564e95dfd80e8ba4d53f77d64bead8b72430c508) |
| Add full-range liquidity (100,000 units) | 293,472 | [`0xd77a0c16…0312`](https://sepolia.basescan.org/tx/0xd77a0c16bf05c6a325c9f8ab5608ff7a5c6a645030fc6b694f56a7ce344d0312) |
| Swap 1 (0.1 QGTA → QGTB at 0.30%) | 139,340 | [`0x8f2079c1…1353`](https://sepolia.basescan.org/tx/0x8f2079c10d3ea7bc3d8cb1b7269a359bbdef057ee65b60e04392c1ca87181353) |
| Fund the submitter (0.001 ETH) | 21,000 | [`0xc000f25e…0d4d`](https://sepolia.basescan.org/tx/0xc000f25ea37d8ece9936bac6877a992e910d414613551d86b99b74592adc0d4d) |
| **✅ ML-DSA-44-signed fee update 3000 → 3500** | **1,411,338** | [`0x219ac8bd…3277`](https://sepolia.basescan.org/tx/0x219ac8bd1e97e8306393ad383e403de7ce100b72ba086e7b31f4962207103277) (block 68,118,764, status 1) |
| Swap 2 (0.1 QGTA → QGTB at 0.35%) | 117,050 | [`0x0be58a8b…27cc`](https://sepolia.basescan.org/tx/0x0be58a8bc9101b1bab61f6a738aa23a2e4f65946fddb15391c6abc6e195427cc) |
| **✅ Withdraw half the liquidity** (100,000 → 50,000 units) | 153,356 | [`0x03a356af…9c04`](https://sepolia.basescan.org/tx/0x03a356af702a8311bc80331ead410d529bcf62e14a177d95fdfdb611d3629c04) |

The remaining six setup transactions (token `mint` and `approve` calls, 46,203–68,080 gas each) are: mint [`0x62ef21d4…5b5d`](https://sepolia.basescan.org/tx/0x62ef21d400e155b7718e014f3be41664f7bca32f3b26401346aedc5baaff5b5d), [`0xdceaf4ce…3723e`](https://sepolia.basescan.org/tx/0xdceaf4cecdc635d42f4037c19557e3fbcebbea1a22bc4e8ea38ac9e707c3723e); approve [`0x3aa2ffbf…76e9`](https://sepolia.basescan.org/tx/0x3aa2ffbfa9bdf22f7ba9b5f4f85cad32654e26a9905d2e672802217d3b3276e9), [`0xe54266aa…3ac2`](https://sepolia.basescan.org/tx/0xe54266aa04e7c680d28663563a50732490aacd1e8c40fda6532dbeb4a8ae3ac2), [`0x086713d6…4071`](https://sepolia.basescan.org/tx/0x086713d631a29d9b85d70a267887801170a62fffbef1ca4d44b21ad1488b4071), [`0xecbc8677…cf4e`](https://sepolia.basescan.org/tx/0xecbc8677d50239944e363fa38b57bbe0eb55040ee4ec0dced8f42e127332cf4e). These 6, the 12 transactions in the table above and the 4 rejected transactions below make up the 22 counted in the cost section.

### Fee change confirmed independently

Uniswap's own `StateView.getSlot0(poolId)` (not our hook) reports **LP fee = 3500** after the update (it was 3000). The hook's `currentFee()` agrees, and the hook's `nonce()` is 1. Swap 1 (0.30%) and swap 2 (0.35%) each swap 0.1 QGTA through the official router. The second swap goes through the updated fee (`LP fee in force: 3500`).

### Rejected authorisations (mined as failed transactions; revert reason re-derived from chain state)

| Attack | Result | Gas | Transaction |
|---|---|---|---|
| Replay of the accepted signature | `InvalidNonce` | 119,050 | [`0xd1482831…3bf7`](https://sepolia.basescan.org/tx/0xd1482831e0b38920076bcaf784b6bb7565ccc9b8a956789cf1cda3a022203bf7) |
| Valid signature with one bit flipped | `InvalidSignature` | 1,383,184 | [`0x08845246…0b63`](https://sepolia.basescan.org/tx/0x0884524672980cc0cf075903c114d0a8ad2df37538331ddba22521a227920b63) |
| Valid signature submitted with a different fee | `InvalidSignature` | 1,383,184 | [`0x47d1aeaa…2fbc`](https://sepolia.basescan.org/tx/0x47d1aeaa5adf5760944207a384802320768903298fd02242693c7c5239b62fbc) |
| ECDSA-only: ordinary account, no ML-DSA signature | `InvalidSignature` | 42,108 | [`0xc4e692c8…5d96`](https://sepolia.basescan.org/tx/0xc4e692c853e8e8c9db7a75b4b5c8186ccf75ab263b8ea2fa67319262606b5d96) |

The two signature rejections cost about as much as a success (1,383,184 gas), showing the on-chain verifier really ran the full ML-DSA-44 check before rejecting. The ECDSA-only transaction is rejected cheaply because an empty signature fails the verifier's length check at once. A step larger than `maxFeeStep` was also tested as a simulation (`FeeStepTooLarge`), not as a mined transaction. The deployer, an ECDSA account that owns all the funds, has no extra power either, as shown by the local tests (`test_10`).

### Cost of this deployment

22 transactions in total, **24,510,062 gas**, **0.000147063 ETH** on Base Sepolia (L2 execution fee plus the L1 data fee). That figure is the sum of the 22 receipts (`gasUsed × effectiveGasPrice + l1Fee`) and equals the balance change of the two accounts to the wei. The deployer started with 0.347495 testnet ETH. Base's L2 gas price was 0.006 gwei during this run.

### Source verification (Blockscout, https://base-sepolia.blockscout.com)

| Contract | Status |
|---|---|
| MLDSA44Verifier | verified, **full match** (solc 0.8.30, upstream settings) |
| QuantumGuardHook | verified, **partial match** (we build with `bytecode_hash = "none"`, so the metadata hash can't match; the executable bytecode does) |
| QGTA, QGTB | verified |
| Keccak helper, public-key blob | raw bytecode, **not source-verifiable by nature**; verified by code hash instead (see above and README "Verify the key yourself") |

**BaseScan source verification was not done**: it needs an Etherscan API key, which wasn't available. The BaseScan links above show the contracts, code and transactions, but not verified source. Run `ETHERSCAN_API_KEY=… script/verify-base-sepolia.sh` to add it.

### Pre-existing note about the deployer account

The deployer address already had unrelated transaction history from earlier testnet use, so BaseScan will show more than these 22 transactions. Only the ones listed above belong to this deployment.

## ML-DSA-44 smart wallets + $10,000 swap authorisation (local Anvil)

Local only; nothing here is deployed to a public network. Measured with Foundry 1.10.1, Node 26.

### Official components

| Component | Check | Result |
|---|---|---|
| ERC-4337 EntryPoint v0.7.0 (eth-infinitism, tag `v0.7.0`) built by `script/build-entrypoint.sh` (solc 0.8.23, 1,000,000 runs, via-IR, paris) | compared with the canonical `0x0000000071727De22E5E9d8BAf0edAc6f37da032` on Base Sepolia, immutable SenderCreator slot masked | **0 differing bytes** outside the CBOR metadata hash |
| Uniswap v4 PoolManager and routers | same pinned v4-core as before | byte-identical to Uniswap's deployments (see above) |
| Chainlink | `AggregatorV3Interface` and `MockV3Aggregator` from `smartcontractkit/chainlink-brownie-contracts` 1.3.0 | the official interface; the local feed is Chainlink's test aggregator, because Anvil has no Chainlink network |

### Automated tests (all pass)

| Suite | Tests | Covers |
|---|---|---|
| `test/MLDSAAccount.t.sol` | 15 | key generation and permanent registration; degenerate or mismatched keys rejected; valid UserOp (native transfer); ERC-20 transfer, approve and contract call in one batch; batch atomicity; deployment through `initCode`; invalid signature (`AA24`); wrong public key (`AA24`); modified callData, gas fees or validity window (`AA24`); replay (`AA25`); expired and not-yet-valid (`AA22`); direct `execute`, `executeBatch`, `validateUserOp` rejected; lost key (opcode scan shows no SSTORE/DELEGATECALL/CREATE/SELFDESTRUCT, no recovery selectors, funds locked forever); ERC-1271 valid/invalid/other key/other chain |
| `test/QuantumSwapGuard.t.sol` | 25 | threshold table; $10,000.000001 boundary; 18-decimal input; exact-output valued by actual input; invalid signature; replay; expired; wrong account; wrong pool, recipient, router or chain; untrusted router (PoolSwapTest) and unknown (non-factory) account; oracle stale, zero, negative, reverting, incomplete-round and future-timestamp (all fail closed); valuer decimals and round-up; rejected swap is atomic (balances, pool price, nonce unchanged); settlement equals deltas, slippage enforced; liquidity add and remove; fee update with the existing ML-DSA mechanism; full EntryPoint flow (small swap, rejected large swap with the batch approval rolled back, signed large swap, trade-signature replay) |
| `signer` (`npm test`) | 16 | NIST ACVP (as before) plus the UserOp, ERC-1271 and trade message encoders bind every field |

Threshold table (`test_threshold_*`, exact-input swaps through the trusted router by a smart account):

| Actual input value | Without trade signature | With trade signature |
|---|---|---|
| $100 | executes | — |
| $9,999 | executes | — |
| $10,000 | executes | — |
| $10,000.000001 | `TradeAuthorizationRequired` | — |
| $10,001 | `TradeAuthorizationRequired` | executes |
| $15,000 | `TradeAuthorizationRequired` | executes |
| $50,000 | `TradeAuthorizationRequired` | executes |

**Bug found and fixed during testing.** The hook first decoded the flat `abi.encode(nonce, deadline, sig)` authorisation as a struct tuple. That decodes correctly only when the nonce is 0, so every account's second large trade failed. The threshold test now runs trade nonces 0, 1 and 2 in sequence.

### End-to-end demo (`script/wallet-e2e.sh`, fresh Anvil chain)

| Step | Outcome | `handleOps` gas |
|---|---|---|
| Wallet created, public key registered (factory) | account deployed | — |
| Native transfer 0.1 ETH (ML-DSA UserOp) | success | 1,448,790 |
| $100 swap (approve + swap batch) | success, no trade signature | 1,516,085 |
| $15,000 swap without trade signature | UserOp executed, swap **rejected atomically**: `TradeAuthorizationRequired` (actual input 15,000,000,000 = $15,000) | 1,484,290 |
| $15,000 swap with ML-DSA trade signature | success | 2,964,507 |
| Trade-signature replay (new valid UserOp) | rejected: `InvalidTradeNonce` | 1,537,145 |
| Signature for $15,000 used for $15,001 | rejected: `InvalidTradeSignature` | 2,924,711 |
| Replay of the executed UserOp | **mined failing tx** (status 0): `AA25 invalid account nonce` | — |
| UserOp with a tampered ML-DSA signature | **mined failing tx** (status 0): `AA24 signature error` | — |
| Fee update on the new hook (existing ML-DSA fee mechanism) | 3000 → 3500 | 1,411,415 (`updateFee`) |

Other measurements (forge tests):
- `handleOps` for one ML-DSA UserOp: **1,500,450 gas**.
- `isValidSignature`: **1,275,617 gas**.
- `handleOps` for a $15,000 swap with both ML-DSA verifications: **3,084,714 gas**.

Transaction hashes from a local chain are not meaningful outside that chain. Rerunning the script reproduces the table.

## Base Sepolia deployment of the ML-DSA-44 smart wallet and QuantumSwapGuard (live, chain 84532)

Generated from `deployments/base-sepolia-wallet.json` and `deployments/base-sepolia-wallet-test-results.json` (registry generated 2026-12-06T11:05:00Z). Every row below was produced by transactions on the real Base Sepolia network; the transaction links open on BaseScan.

### Deployed contracts

| Contract | Address | Deployment tx | Block | Deployed (UTC) | Runtime bytecode | Source verification (Blockscout) |
|---|---|---|---|---|---|---|
| EntryPoint | [`0x00000000…7da032`](https://sepolia.basescan.org/address/0x0000000071727De22E5E9d8BAf0edAc6f37da032) | reused | — | — | MATCHES_LOCAL_BUILD | VERIFIED_FULL_MATCH |
| MLDSAAccountFactory | [`0xABE6e690…b95849`](https://sepolia.basescan.org/address/0xABE6e690c015392cda65c229667441aBA0b95849) | [`0x284d6c1c…2eaaa2`](https://sepolia.basescan.org/tx/0x284d6c1cf8fb2255983d1be1656fc581217dd165ba3429c726d144ddbc2eaaa2) | 68150595 | 2026-12-06T10:13:07Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| QuantumSwapRouter | [`0x8f7e32c5…B26626`](https://sepolia.basescan.org/address/0x8f7e32c504Ad37C5cE177de67AaF609FCaB26626) | [`0xa749e5af…4f76db`](https://sepolia.basescan.org/tx/0xa749e5afd3cdfab5661e31a7b4da2c29bdc26b8d29f93c6345c557cd824f76db) | 68150602 | 2026-12-06T10:13:09Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| TestToken_qUSD | [`0x6d3956F3…1A0f30`](https://sepolia.basescan.org/address/0x6d3956F387320856b2652433CeA18f14F71A0f30) | [`0x9db9425d…87975f`](https://sepolia.basescan.org/tx/0x9db9425d835c012534f5843e48a6c5c614bc95ba8d2df8a3ad900fb6bc87975f) | 68150608 | 2026-12-06T10:13:10Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| TestToken_qETH | [`0x793dB3A2…1668B5`](https://sepolia.basescan.org/address/0x793dB3A2903763E2067f0B5DcE3B0948A41668B5) | [`0x556d5d39…23726a`](https://sepolia.basescan.org/tx/0x556d5d397b5117d1b28bc4d03c26e422fc61fc6326fddd931afa5a3f9d23726a) | 68150613 | 2026-12-06T10:13:11Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| QuantumSwapGuardHook_chainlink | [`0xd9DF5A70…4fa040`](https://sepolia.basescan.org/address/0xd9DF5A70A9de1CB3d60d5c8c8cBcF00D5c4fa040) | [`0x944ed59c…6e552b`](https://sepolia.basescan.org/tx/0x944ed59c776db402171d89942079204b2e48ff0a0cca8c0d16fafeea8e6e552b) | 68151431 | 2026-12-06T10:15:55Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| ChainlinkUsdValuer_chainlink | [`0x0911e6BE…68FC9B`](https://sepolia.basescan.org/address/0x0911e6BE93276524D5E98480311622775568FC9B) | [`0x3cb1b1e0…ef9db2`](https://sepolia.basescan.org/tx/0x3cb1b1e061c7052b3d655b0887d5a201a024ebf887eda34338ca889872ef9db2) | 68151424 | 2026-12-06T10:15:53Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| QuantumSwapGuardHook_fault | [`0xeb7cc683…e3a040`](https://sepolia.basescan.org/address/0xeb7cc683C9fBcc543d2B42Adcf021a7B4Ce3a040) | [`0x9ebd4a59…919421`](https://sepolia.basescan.org/tx/0x9ebd4a591f7ddff438219ab00befe3e2700f2cd665b3010097c54a61b9919421) | 68152275 | 2026-12-06T10:18:43Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| ChainlinkUsdValuer_fault | [`0x05076d5f…336A2B`](https://sepolia.basescan.org/address/0x05076d5f62B45be6120EDC493d36d2E34A336A2B) | [`0x850ba036…25b229`](https://sepolia.basescan.org/tx/0x850ba03676731b557e62ae7abb9ff8cbe5555aa41d71e7fab274f8d06825b229) | 68152268 | 2026-12-06T10:18:42Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| FaultInjectableAggregator_TestFeed_USD | [`0xF75Bedd8…7F9557`](https://sepolia.basescan.org/address/0xF75Bedd8DA53f5792E0e8413a175cC6Aa97F9557) | [`0xcc00758b…2c2bfb`](https://sepolia.basescan.org/tx/0xcc00758b2f35b1ae05dca1bfdfb1cc2d296cd2b1574f40d798c94d5afe2c2bfb) | 68152254 | 2026-12-06T10:18:39Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| FaultInjectableAggregator_TestFeed_ETH | [`0x2274A2E8…64e648`](https://sepolia.basescan.org/address/0x2274A2E815975f41cB17f5eb3C78dAf73a64e648) | [`0xc06735ff…7d943e`](https://sepolia.basescan.org/tx/0xc06735ffaec64911aa029fde8bdba5557803c373bbfc232600e075185c7d943e) | 68152261 | 2026-12-06T10:18:41Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| QuantumSwapGuardHook_real | [`0xa97b5E87…a9A040`](https://sepolia.basescan.org/address/0xa97b5E87fD8674FFBC36b69A8a8652A505a9A040) | [`0x96611c57…3f65b2`](https://sepolia.basescan.org/tx/0x96611c57fd2c069ff5f28a3db63531e5815a4e608874c19ed43d44a6153f65b2) | 68157792 | 2026-12-06T10:37:07Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| ChainlinkUsdValuer_real | [`0xA702eA1F…2a722F`](https://sepolia.basescan.org/address/0xA702eA1F91ac32bcC69F0e61F0282E2f3d2a722F) | [`0x69d33a3e…e775c8`](https://sepolia.basescan.org/tx/0x69d33a3efab22640266bc54f53b373d7910f6be98b06bb843dc5880cf8e775c8) | 68157786 | 2026-12-06T10:37:06Z | MATCHES_LOCAL_BUILD | VERIFIED_PARTIAL_MATCH |
| MLDSA44Verifier | [`0x764AF6ca…D7aeb1`](https://sepolia.basescan.org/address/0x764AF6ca85AC3A5e9E1e0C07FA1236c0f2D7aeb1) | reused | — | — | MATCHES_LOCAL_BUILD | VERIFIED_FULL_MATCH |
| KeccakHelper | [`0x6425644F…4e3aF6`](https://sepolia.basescan.org/address/0x6425644F57a329655565E9075A08D5a01f4e3aF6) | reused | — | — | MATCHES_HELPER_HEX | NOT_SOURCE_VERIFIABLE (raw bytecode) |
| FeeAdminKeyBlob | [`0x6f2A7709…48C48c`](https://sepolia.basescan.org/address/0x6f2A77092647a7430D044c64aAe51BFD8648C48c) | reused | — | — | CHECKED_BY_PREFLIGHT (== prepare.py(public key)) | n/a |

**Smart wallet:** [`0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe`](https://sepolia.basescan.org/address/0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe), key hash `0xf0d84d49739753f949fbcddd0f4e23115cec570d6994c74782598b8e86e42e2c`, created in [`0xdf47c70b…47dd49`](https://sepolia.basescan.org/tx/0xdf47c70b740519f0810eff01f612228823d5e2c55f06426f466eaf5c6d47dd49) (block 68153625). The private key is stored only in a local file outside the repository.

**Pools** (all on the official PoolManager `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408`):

| Instance | Pool ID | Hook | Tokens | Oracle |
|---|---|---|---|---|
| chainlink | `0x5caac6d3ab90f4a4c5adaa8b56b11860992126e3b38e6712b3b343a20da91807` | [`0xd9DF5A…a040`](https://sepolia.basescan.org/address/0xd9DF5A70A9de1CB3d60d5c8c8cBcF00D5c4fa040) | [`0x6d3956…0f30`](https://sepolia.basescan.org/address/0x6d3956F387320856b2652433CeA18f14F71A0f30) / [`0x793dB3…68B5`](https://sepolia.basescan.org/address/0x793dB3A2903763E2067f0B5DcE3B0948A41668B5) | CHAINLINK (genuine feeds, see oracles) |
| real | `0xf884937842287dbe4a2b20f25e2d994ef3707d4e3b5b8a96c60bb55d3601b308` | [`0xa97b5E…A040`](https://sepolia.basescan.org/address/0xa97b5E87fD8674FFBC36b69A8a8652A505a9A040) | [`0x036CbD…CF7e`](https://sepolia.basescan.org/address/0x036CbD53842c5426634e7929541eC2318f3dCF7e) / [`0x420000…0006`](https://sepolia.basescan.org/address/0x4200000000000000000000000000000000000006) | CHAINLINK (genuine feeds) |
| fault | `0x51142cb7052400be4387cf1b8ab03175f892d720914bff1ee4b9eb772258bfd9` | [`0xeb7cc6…a040`](https://sepolia.basescan.org/address/0xeb7cc683C9fBcc543d2B42Adcf021a7B4Ce3a040) | [`0x6d3956…0f30`](https://sepolia.basescan.org/address/0x6d3956F387320856b2652433CeA18f14F71A0f30) / [`0x793dB3…68B5`](https://sepolia.basescan.org/address/0x793dB3A2903763E2067f0B5DcE3B0948A41668B5) | NOT_CHAINLINK_TEST_FIXTURE |

**Oracle configuration:**

| Feed | Address | Pair | Decimals | Heartbeat | Configured max staleness | Assigned to |
|---|---|---|---|---|---|---|
| chainlink_ETH_USD (genuine Chainlink) | [`0x4aDC67…7cb1`](https://sepolia.basescan.org/address/0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1) | ETH / USD | 8 | 1200 s | 3600 s | qETH |
| chainlink_USDC_USD (genuine Chainlink) | [`0xd30e21…5165`](https://sepolia.basescan.org/address/0xd30e2101a97dcbAeBCBC04F14C3f624E67A35165) | USDC / USD | 8 | 86400 s | 90000 s | qUSD |
| testFixture_USD | [`0xF75Bed…9557`](https://sepolia.basescan.org/address/0xF75Bedd8DA53f5792E0e8413a175cC6Aa97F9557) | test fixture | 8 | — | — | fault pool (**NOT Chainlink**) |
| testFixture_ETH | [`0x2274A2…e648`](https://sepolia.basescan.org/address/0x2274A2E815975f41cB17f5eb3C78dAf73a64e648) | test fixture | 8 | — | — | fault pool (**NOT Chainlink**) |

### Test results (every row is an on-chain scenario)

**71 scenarios recorded: 69 passed, 0 failed, 2 untested** (untested: A04, A05).

#### Smart wallet (ML-DSA-44 UserOperations, direct EntryPoint calls)

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| W01 | Generate new ML-DSA-44 keypair locally (key file outside repo, mode 0600) | key generated, public key written | PASS | — | — |
| W02 | Deploy prepared public-key blob (data contract) | code == prepare.py(pk), 20,545 B, starts 0x00 | PASS | 4,434,529 | [`0xc0d900ee…e13b03`](https://sepolia.basescan.org/tx/0xc0d900ee6762a16478a12b025365be1b76a727261e60ab19b82dc49930e13b03) success |
| W03 | Create smart wallet; verify on-chain public key, EntryPoint, verifier, factory registration | all configuration matches the new key | PASS | 2,144,517 | [`0xdf47c70b…47dd49`](https://sepolia.basescan.org/tx/0xdf47c70b740519f0810eff01f612228823d5e2c55f06426f466eaf5c6d47dd49) success |
| W04 | No ECDSA fallback, recovery, rotation or admin path (deployed runtime scan + selector probes) | no SSTORE/DELEGATECALL/CALLCODE/CREATE/SELFDESTRUCT; all admin selectors revert | PASS | — | — |
| W05 | Native transfer of 0.0001 ETH via UserOperation | UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes | PASS | 1,452,328 | [`0xe0e28b92…1c2776`](https://sepolia.basescan.org/tx/0xe0e28b920e5f616e5d3f15bf6d899428987169a14c8647b94dfc3270b21c2776) success |
| W06 | ERC-20 transfer (10 qUSD) via UserOperation | UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes | PASS | 1,413,225 | [`0x45b5986d…b5d449`](https://sepolia.basescan.org/tx/0x45b5986d1771a1821ab06cc19a4dacfea2471153f9a9ec0716f729dad2b5d449) success |
| W07 | ERC-20 approval (25 qUSD to recipient) via UserOperation | UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes | PASS | 1,408,011 | [`0x4cc0628c…cf6f98`](https://sepolia.basescan.org/tx/0x4cc0628ccaf4f4b77b76184143d7c3cb60fc1677e7b3bf31041718a320cf6f98) success |
| W08 | Contract interaction (call qUSD.mint on a third-party contract) via UserOperation | UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes | PASS | 1,397,147 | [`0xefab0889…a200bc`](https://sepolia.basescan.org/tx/0xefab0889dd1a13f49bc7b8213677617c61042891797461c53f990c2eb6a200bc) success |
| W09 | Batch of 3 calls (native + qUSD + qETH transfers) in one UserOperation | UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes | PASS | 1,444,139 | [`0x1e71d1e6…8f096a`](https://sepolia.basescan.org/tx/0x1e71d1e636a947f22bb2be6db5885fccff2cb4d745e7f7a1a0350ff3648f096a) success |
| W10 | EIP-1271 isValidSignature on the deployed wallet (eth_call; not a transaction) | magic 0x1626ba7e for valid; 0xffffffff for other hash / tampered signature | PASS | — | — |
| W11 | Invalid ML-DSA signature (one hex digit of the signature changed) | handleOps reverts with AA24 signature error; nothing executes | PASS | 1,368,154 | [`0x144116fa…01009b`](https://sepolia.basescan.org/tx/0x144116fae98f56a621b7b08b4f0d6f7e541c0b01de127319ceb90316d401009b) reverted |
| W12 | Modified UserOperation (callData changed after signing) | handleOps reverts with AA24 signature error; nothing executes | PASS | 1,368,166 | [`0x06018516…fa47e1`](https://sepolia.basescan.org/tx/0x0601851610721d40ec17a5d503e45ffc33f4663281180b56406aa1f849fa47e1) reverted |
| W13 | Modified UserOperation (gas fees changed after signing) | handleOps reverts with AA24 signature error; nothing executes | PASS | 1,368,154 | [`0x972a76fb…acefad`](https://sepolia.basescan.org/tx/0x972a76fbcd61bc49a9a406dfd07fe01b7cd743dc064aaf449f1cc4444dacefad) reverted |
| W14 | Replay of an already executed UserOperation | handleOps reverts with AA25 invalid account nonce; nothing executes | PASS | 1,369,919 | [`0x1846ab55…9c3115`](https://sepolia.basescan.org/tx/0x1846ab5557e7f1c446653af3936113efa4faf1306d885a192e8d154d6d9c3115) reverted |
| W15 | Valid ML-DSA signature from the WRONG key (fee-admin key) | handleOps reverts with AA24 signature error; nothing executes | PASS | 1,370,339 | [`0x98dc0437…d9ad6a`](https://sepolia.basescan.org/tx/0x98dc0437a7562b157c3250b1bbdd08b491ce52f13d0e43d5bdddfb42a5d9ad6a) reverted |
| W16 | Expired UserOperation (validUntil in the past) | handleOps reverts with AA22 expired or not due; nothing executes | PASS | 1,366,597 | [`0x3a075a32…b5d6d2`](https://sepolia.basescan.org/tx/0x3a075a32229bae3cdd1dc7c19da48bb24eecf11e0a8944bd7d254ad250b5d6d2) reverted |
| W17 | Direct (non-EntryPoint) calls to execute() are impossible, including from the funded deployer ECDSA account | both transactions revert "account: not from EntryPoint" | PASS | 23,220, 23,220 | [`0x04e8fe3d…a6bcd9`](https://sepolia.basescan.org/tx/0x04e8fe3d95cae9eb06580b8baa0c5f57c263eaae2bc725f7e593be3e64a6bcd9) reverted<br>[`0x125f78c5…8c898d`](https://sepolia.basescan.org/tx/0x125f78c51d6956ff15f01c893a26dd0e16fc2f2625201435b98510faeb8c898d) reverted |

#### Uniswap v4 pool, liquidity

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| U01 | Initialize new v4 pool on the official PoolManager (hook constructor calls PoolManager.initialize) | pool initialised, dynamic-fee key, first fee 3000, hook flags BEFORE_INITIALIZE|AFTER_SWAP | PASS | 3,766,936 | [`0x944ed59c…6e552b`](https://sepolia.basescan.org/tx/0x944ed59c776db402171d89942079204b2e48ff0a0cca8c0d16fafeea8e6e552b) success |
| U02 | Add liquidity through the official PoolModifyLiquidityTest | pool liquidity +9e16 | PASS | 162,380 | [`0xeda3a5be…2c2699`](https://sepolia.basescan.org/tx/0xeda3a5be85ae55a9cc4e3f8efff026b275604d7a7f67c1c8e0ed0697f02c2699) success |
| U03 | Remove liquidity (positions are never gated by the hook) | liquidity restored; tokens returned to the LP | PASS | 162,380, 128,692 | [`0xc41198eb…ef1f5a`](https://sepolia.basescan.org/tx/0xc41198ebcdbd333c8033fd365fc3571ffdc50d8a55a1fd0d4a0bbc3b40ef1f5a) success<br>[`0xfb7f58df…6533e8`](https://sepolia.basescan.org/tx/0xfb7f58dfe1a3b9d6a73195a67f9acb4dcd52033deee5405b9edee372306533e8) success |

#### $10,000 trade protection (genuine Chainlink feeds, test tokens)

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| T100 | $100 swap (below) executes WITHOUT a trade signature | swap executes; no trade authorisation consumed | PASS | 1,523,175 | [`0xedb7de33…2c56e3`](https://sepolia.basescan.org/tx/0xedb7de334155114cdc4b6eceb230e83ef9abde1e607dec04c1b64dfc6d2c56e3) success |
| T9999 | $9999 swap (below) executes WITHOUT a trade signature | swap executes; no trade authorisation consumed | PASS | 1,506,562 | [`0x02d45e15…aa6ec3`](https://sepolia.basescan.org/tx/0x02d45e15307c308b4b41352009e4766d47083dc709e9656641b634ea59aa6ec3) success |
| T10000 | $10000 swap (exactly at the threshold) executes WITHOUT a trade signature | swap executes; no trade authorisation consumed | PASS | 1,506,579 | [`0x31df6557…e81f4a`](https://sepolia.basescan.org/tx/0x31df6557e0a8a67f3901e883a2d001ae513dea166374e982f849aaac6de81f4a) success |
| T10001-unsigned | $10001 swap WITHOUT trade signature is rejected atomically | TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged | PASS | 1,490,947 | [`0xd673fd67…d2e8a4`](https://sepolia.basescan.org/tx/0xd673fd67135be9b3eb06bb431f5a1efe961993977d09bc98a27841ea77d2e8a4) success |
| T10001-signed | $10001 swap WITH valid ML-DSA-44 trade signature executes | swap executes, trade nonce +1 | PASS | 2,974,666 | [`0x8c285146…eeb0e6`](https://sepolia.basescan.org/tx/0x8c285146ae00f99d36672c3361f7eaa9a299f184c5c826a8924e3c6e67eeb0e6) success |
| T15000-unsigned | $15000 swap WITHOUT trade signature is rejected atomically | TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged | PASS | 1,490,540 | [`0x5fa7f68b…df48aa`](https://sepolia.basescan.org/tx/0x5fa7f68b3c49aacb39125897d6414c59a73c55612e5b5af4fefdaa658bdf48aa) success |
| T15000-signed | $15000 swap WITH valid ML-DSA-44 trade signature executes | swap executes, trade nonce +1 | PASS | 2,956,821 | [`0xbbbc27a8…fae768`](https://sepolia.basescan.org/tx/0xbbbc27a851dcedffa5c4b9a4d6ecc2b0999bc16a16dc066103b15035aefae768) success |
| T50000-unsigned | $50000 swap WITHOUT trade signature is rejected atomically | TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged | PASS | 1,490,634 | [`0x869f3da2…71c354`](https://sepolia.basescan.org/tx/0x869f3da24a485cd2f05e7ac50cfb1a7982f78203cbe8bd766bed9b2b5771c354) success |
| T50000-signed | $50000 swap WITH valid ML-DSA-44 trade signature executes | swap executes, trade nonce +1 | PASS | 2,955,614 | [`0x9bfbc731…031123`](https://sepolia.basescan.org/tx/0x9bfbc731fa90311b703780ea31d22a9898e2f745e2c8ddde6e3d122dfb031123) success |
| X01 | Exact-output swap below $10,000 executes without a trade signature | exactly 3 qETH received; input valued from the actual swap delta | PASS | 1,525,551 | [`0x242faad2…0e97b1`](https://sepolia.basescan.org/tx/0x242faad2a58fbe34fa20a0e80892eb6734b195e32603b3098cb5edef330e97b1) success |
| X02-unsigned | Exact-output swap above $10,000 (valued by ACTUAL input, not the max-input the user supplied) is rejected without a signature | TradeAuthorizationRequired reporting the actual input; atomic | PASS | 1,473,219 | [`0x3876addc…050e98`](https://sepolia.basescan.org/tx/0x3876addcb4047e3fc3ecfa8f39882516f820fc83d8d3789f1043beb62c050e98) success |
| X02-wrongamount | Exact-output: a trade signature over the max input (not the actual input) is rejected | InvalidTradeSignature; atomic | PASS | 2,916,575 | [`0xce890fdd…917dbf`](https://sepolia.basescan.org/tx/0xce890fdd98a8f52960e94c334e83fdb12202c10f2c9961205657eae0cb917dbf) success |
| X02-signed | Exact-output swap above $10,000 with a trade signature over the actual input executes | exactly 8 qETH received | PASS | 2,957,559 | [`0x25666073…51fe46`](https://sepolia.basescan.org/tx/0x256660731766c4723f7861b9cc28e2b4d7a240ee3a1aa1130af2cc267451fe46) success |
| N01 | $15,000 swap with an INVALID (tampered) trade signature | InvalidTradeSignature; atomic | PASS | 2,918,125 | [`0x0fe11225…db88bb`](https://sepolia.basescan.org/tx/0x0fe11225487ce6592aec7b8b1bd2c2b5dea51dac868f3a82dd408ce6f9db88bb) success |
| N02 | $15,000 swap with an EXPIRED trade signature | TradeAuthorizationExpired; atomic | PASS | 1,524,932 | [`0xd3aa264d…c5bf0f`](https://sepolia.basescan.org/tx/0xd3aa264de0efc5587e29cca7a6f191a6500793e92f5f0454e0f6c94eb7c5bf0f) success |
| N03 | $15,000 swap with a trade signature for the WRONG ACCOUNT | InvalidTradeSignature; atomic | PASS | 2,914,802 | [`0x56118f79…81b780`](https://sepolia.basescan.org/tx/0x56118f791470dab338d1fb20a0bcd396c1ec08d8cd230de4993189b23281b780) success |
| N04 | $15,000 swap with a trade signature for the WRONG POOL (the oracle-fault pool's real pool id) | InvalidTradeSignature; atomic | PASS | 2,914,217 | [`0xb3c2020e…c6551e`](https://sepolia.basescan.org/tx/0xb3c2020ede32f31d3aba628f4b7239a25aa9485e969b7657db9c500a60c6551e) success |
| N05 | $15,000 swap with a trade signature for the WRONG RECIPIENT | InvalidTradeSignature; atomic | PASS | 2,913,650 | [`0x9b188088…5c173b`](https://sepolia.basescan.org/tx/0x9b188088520008cf12ee6e80007f6c42853f4d6dc01acdb1a2bb98d0f15c173b) success |
| N06 | $15,000 swap with a trade signature for the WRONG ROUTER | InvalidTradeSignature; atomic | PASS | 2,912,979 | [`0xfa9adb43…86c29c`](https://sepolia.basescan.org/tx/0xfa9adb43d137506104e7341cbf63000a4d1cc021f774663231a5ebc33586c29c) success |
| N07 | $15,000 swap with a trade signature for the WRONG CHAIN (Ethereum Sepolia id) | InvalidTradeSignature; atomic | PASS | 2,915,895 | [`0x6c9792a8…635f3d`](https://sepolia.basescan.org/tx/0x6c9792a8276d6f5a9b97850f6d7671ad09c91b9e1e0a48470a3bfb4d6d635f3d) success |
| N08 | $15,000 swap with a trade signature for the WRONG HOOK address | InvalidTradeSignature; atomic | PASS | 2,916,719 | [`0x2925727d…b07562`](https://sepolia.basescan.org/tx/0x2925727d20eaf933844329416ea696250d4bb54aaf8c287a733457995ab07562) success |
| N09 | REPLAY of a previously used $15,000 trade signature | InvalidTradeNonce; atomic | PASS | 1,528,486 | [`0x14f13b7a…8beaac`](https://sepolia.basescan.org/tx/0x14f13b7a9b4a8346e5630a33c886e925a3b89db9bd1f611f29d876ffaa8beaac) success |
| R01 | Small swap via the official PoolSwapTest router (not our trusted router) still works | success (<= $10,000 needs no authorisation) | PASS | 45,831, 148,582 | [`0x27e9b1b0…973427`](https://sepolia.basescan.org/tx/0x27e9b1b0d4422bc7a86268b2ff075ce0ae76cf986a1bf6d43497cb0757973427) success<br>[`0x60f73ec7…96b2d9`](https://sepolia.basescan.org/tx/0x60f73ec7422de87896457c097a480d5f4398db7fc78dd71ad5b2b405d796b2d9) success |
| R02 | $15,000 swap through a router that cannot attest the account (official PoolSwapTest) is rejected | LargeSwapRequiresTrustedRouter | PASS | 107,971 | [`0xac512df1…ed0d66`](https://sepolia.basescan.org/tx/0xac512df11ff35c9141a5b82295da1d044b93a10d62939f7b121952aab3ed0d66) reverted |
| R03 | $15,000 swap by an EOA (not a factory-registered wallet) through the trusted router is rejected (UnknownAccount) | UnknownAccount(deployer) | PASS | 138,001 | [`0xf29dbc87…6873cf`](https://sepolia.basescan.org/tx/0xf29dbc87be660ed4c977f56b63b49d07931b7e76407f9a756e66372e056873cf) reverted |

#### Dynamic fee updates (existing ML-DSA-44 mechanism)

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| F01 | Valid ML-DSA-44 fee update (existing QuantumGuard mechanism) changes the LP fee on the new pool | fee 3000 -> 3500 in the official PoolManager (StateView) | PASS | 1,413,957 | [`0x9c06af0c…63638e`](https://sepolia.basescan.org/tx/0x9c06af0c0746c9ca7d613b14cf73c582da110d2ed2c9a12b39a5aa1e8763638e) success |
| F02 | Fee update with an INVALID (tampered) ML-DSA signature is rejected | InvalidSignature; fee unchanged | PASS | 1,382,071 | [`0x3d81d7c4…f245e6`](https://sepolia.basescan.org/tx/0x3d81d7c45b974abefc5cd23a14e4773aaecaaabea68137a06618422141f245e6) reverted |
| F03 | REPLAY of the accepted fee update is rejected | InvalidNonce; fee unchanged | PASS | 119,380 | [`0xa77cd2ec…03fa65`](https://sepolia.basescan.org/tx/0xa77cd2ecd3493ab30898f06898e77fc50eb2b900dec566cc06c9fe287203fa65) reverted |
| F04 | Valid signature submitted with a MODIFIED fee is rejected | InvalidSignature; fee unchanged | PASS | 1,381,641 | [`0xa6f7398c…107261`](https://sepolia.basescan.org/tx/0xa6f7398cc9332293a43a4040f16ed6729e4ce68a1acd52a9a515510c8c107261) reverted |
| F05 | Signature made for the ORIGINAL QuantumGuardHook (same admin key) is rejected on the new hook | InvalidSignature; fee unchanged | PASS | 1,383,376 | [`0x9101f6ea…adeb0d`](https://sepolia.basescan.org/tx/0x9101f6ead0a0b4bf6bfc41cd23040bfb0efc8fd5162780ae5f7f107b9badeb0d) reverted |
| F06 | EXPIRED fee-update signature is rejected | SignatureExpired; fee unchanged | PASS | 119,590 | [`0xc6ea9a37…6411e5`](https://sepolia.basescan.org/tx/0xc6ea9a37937cf140e4b6c091038fd7b6cd3f64e20399bf0d79412075646411e5) reverted |

#### Oracle failures (controllable TEST feed, not Chainlink)

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| O00 | [test feed] Healthy feed: $100 swap executes without a trade signature | success | PASS | 1,511,259 | [`0x43e7e8e4…89cac3`](https://sepolia.basescan.org/tx/0x43e7e8e4982b9e5efd8e8994d2c956116c668f2e55c569dcb3ea40173c89cac3) success |
| O01-unsigned | [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): swap is treated as needing authorisation and rejected atomically | valuer STALE_PRICE; TradeAuthorizationRequired(oracleStatus=6); no state change | PASS | 28,866, 1,481,148 | [`0x7e27dc34…324b0b`](https://sepolia.basescan.org/tx/0x7e27dc345f32e61e5471d9663b7329d3daa051b8d428813d096a81f635324b0b) success<br>[`0x1b695df9…91897c`](https://sepolia.basescan.org/tx/0x1b695df90633f3c1baec044eacf42e234f3c9ba20adf65a5022be6500f91897c) success |
| O01-signed | [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): a valid ML-DSA-44 trade signature still authorises the swap (fail closed, not fail dead) | executes; trade nonce +1 | PASS | 2,964,812 | [`0x683cc9bf…816b2e`](https://sepolia.basescan.org/tx/0x683cc9bfdf509fe34349ad3df2ba8357594715b78448a659afc296dc0d816b2e) success |
| O02-unsigned | [test feed] INVALID price: zero: swap is treated as needing authorisation and rejected atomically | valuer NON_POSITIVE_PRICE; TradeAuthorizationRequired(oracleStatus=3); no state change | PASS | 31,819, 1,480,487 | [`0x9020f034…45691a`](https://sepolia.basescan.org/tx/0x9020f03469739fac1531bee69ead871322200d044cf3847df862cc09de45691a) success<br>[`0xf4a92693…4371b6`](https://sepolia.basescan.org/tx/0xf4a92693995542564119c3cc3eef720809d5d8658c2e22e303e507ba524371b6) success |
| O02-untrusted | [test feed] Oracle fault + untrusted router: even a $100 swap is rejected (no way to authorise) | LargeSwapRequiresTrustedRouter(oracleStatus 3) | PASS | 97,686 | [`0xbd25b557…3e05c4`](https://sepolia.basescan.org/tx/0xbd25b557c83dcad608e20b0b60e4e45905b402b5160cc8d0c69c4631bf3e05c4) reverted |
| O03-unsigned | [test feed] INVALID price: negative: swap is treated as needing authorisation and rejected atomically | valuer NON_POSITIVE_PRICE; TradeAuthorizationRequired(oracleStatus=3); no state change | PASS | 37,003, 1,479,733 | [`0xedd020a8…a20951`](https://sepolia.basescan.org/tx/0xedd020a899111e2d007dabbbe4498b0a71bc34ec1f85884818d42f3aa8a20951) success<br>[`0xa9ffbe33…d039b4`](https://sepolia.basescan.org/tx/0xa9ffbe338835a6a77e474111dc7c14a71c1200267a9bbb8ea450c397fed039b4) success |
| O04-unsigned | [test feed] UNAVAILABLE oracle (latestRoundData reverts): swap is treated as needing authorisation and rejected atomically | valuer FEED_CALL_FAILED; TradeAuthorizationRequired(oracleStatus=2); no state change | PASS | 26,425, 1,477,045 | [`0x0b1225cc…a280d1`](https://sepolia.basescan.org/tx/0x0b1225ccfb920bc1f42b7298642cf4377f297c51178a3952325bac7b62a280d1) success<br>[`0x09ece7a8…e25c46`](https://sepolia.basescan.org/tx/0x09ece7a8bf8fd1c7217c80f3c7bf3d407cad7aaa351908bf6d0386a1d7e25c46) success |
| O04-signed | [test feed] UNAVAILABLE oracle (latestRoundData reverts): a valid ML-DSA-44 trade signature still authorises the swap (fail closed, not fail dead) | executes; trade nonce +1 | PASS | 2,939,108 | [`0x7d878e88…062b33`](https://sepolia.basescan.org/tx/0x7d878e8817ad279b591b2bd8a473985fb34dcdea71d7409ab32ab9c075062b33) success |
| O05 | [test feed] Recovery: after the feed is healthy again, $100 swaps need no signature | valuer OK | PASS | 33,867 | [`0x73124a7f…0db141`](https://sepolia.basescan.org/tx/0x73124a7f4a0a334a63a197cf0c5ffebebfc806aa84911700d768e9946a0db141) success |
| O06 | [test feed] $100 swap executes again without a signature once the feed recovers | success | PASS | 1,496,737 | [`0xd00acb2f…d957ab`](https://sepolia.basescan.org/tx/0xd00acb2f66e87b8dd5bde012bec3961444120aad36464114211c8dbb6bd957ab) success |

#### Public ERC-4337 v0.7 bundler (Pimlico public endpoint)

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| B01 | Public bundler public.pimlico.io: chain and EntryPoint v0.7 support | chain 84532, canonical EntryPoint v0.7 supported | PASS | — | — |
| B02 | Native transfer UserOperation sent through the public bundler (eth_sendUserOperation) | accepted, included, executed on-chain | PASS | 1,383,697 | [`0xb29a1b51…510be2`](https://sepolia.basescan.org/tx/0xb29a1b519c5fd92fff0694832e462fbecd1ec068deeae85d7e6309087e510be2) success |
| B03 | Bundled UserOperation changed on-chain state as signed | recipient +0.00005 ETH | PASS | — | — |
| B04 | Uniswap v4 swap ($100, approve + swap batch) through the public bundler | accepted, included, executed on-chain | PASS | 1,498,274 | [`0x54904caf…7324ff`](https://sepolia.basescan.org/tx/0x54904caffbe614808ca79726b45934edd98c905ea7be1ec6a913587a407324ff) success |
| B05 | Bundler rejects a UserOperation with an invalid ML-DSA signature during its own simulation | eth_sendUserOperation error (signature validation) | PASS | — | — |

#### Real tokens (Circle USDC, WETH9) with genuine Chainlink feeds

| ID | Scenario | Expected | Result | Gas (tx) | Transaction(s) |
|---|---|---|---|---|---|
| A01 | Feed suitability: each REAL input token is paired with the Chainlink feed of the same asset | USDC token <-> "USDC / USD"; WETH9 <-> "ETH / USD"; valuer status OK | PASS | — | — |
| A02 | Exact-input swap of 2 real USDC for real WETH through wallet -> trusted router -> real-asset hook (no trade signature needed) | success; settlement matches deltas | PASS | 62,159, 1,547,882 | [`0x64924f29…71c2d9`](https://sepolia.basescan.org/tx/0x64924f2945d80582d0871cf851e12ca97df5233b0a91e898d6ba1faecf71c2d9) success<br>[`0xf792d58b…f7e660`](https://sepolia.basescan.org/tx/0xf792d58bbb2ebd50a4a4c792e715c707621a4d842e700f390f8c5d0840f7e660) success |
| A03 | Exact-output swap (0.0005 real WETH out) on the real-asset pool | exactly 0.0005 WETH received | PASS | 1,531,337 | [`0x87f1b59c…4998ee`](https://sepolia.basescan.org/tx/0x87f1b59ce38aa5bcddf6bfff5dcda8f625e1fa3b6fbf2574984cbb60ce4998ee) success |
| A04 | Threshold ($10,000) with REAL assets | would need > $10,000 of real USDC/WETH | **UNTESTED** | — | — |
| A05 | Oracle stale / invalid / unavailable on the GENUINE Chainlink feeds | would need a live Chainlink feed in that state | **UNTESTED** | — | — |

### Actual gas and cost

- Deployment (forge scripts): **26 transactions, 20,204,673 gas, 0.000121233 ETH**.
- Live tests (deployer and submitter transactions): **75 transactions, 97,423,003 gas, 0.000584558 ETH**.
- Total: **101 transactions, 117,627,676 gas, 0.000705791 ETH** (L2 execution fee plus L1 data fee, from on-chain receipts).
- 2 further transactions were sent by the public bundler (2,881,971 gas); the wallet's EntryPoint deposit paid for them.

Typical gas (from receipts): ML-DSA UserOperation (transfer) ≈ 1.40–1.45M; Uniswap swap UserOperation below the threshold ≈ 1.5M; swap with a trade signature ≈ 2.95–2.97M (two ML-DSA verifications); fee update ≈ 1.41M.
