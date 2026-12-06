# clanker-0134987 — Test details

> Every test below was run against **Base Sepolia (chain 84532)** unless marked as a unit test. Each transaction links to BaseScan, so every on-chain step can be checked independently. Generated from the repository’s test result files on 2026-12-06.

## Summary

| Suite | Scope | Result | Chain transactions |
|---|---|---|---|
| Foundry contract tests | Hooks, router, account, verifier (local EVM) | **72 / 72 passed** | none |
| Signer tests | ML-DSA-44 signer and message encoders | **16 / 16 passed** | none |
| Web unit tests | Crypto interop, key blob, keystore, error decoding | **19 / 19 passed** | none |
| Web integration tests | Library code against live Base Sepolia and the Pimlico bundler | **25 / 25 passed** | 11 |
| Browser E2E (Playwright) | Real UI, injected test EOA, live Base Sepolia | **6 / 6 passed** | 4 EOA + 4 UserOperations |
| Live contract scenarios | Earlier contract-level scenarios, deployment evidence | **69 passed**, 2 untested | 70 |

Untested by necessity: A04 (Threshold ($10,000) with REAL assets), A05 (Oracle stale / invalid / unavailable on the GENUINE Chainlink feeds).

---

## 1. Browser E2E on Base Sepolia (UI)

### 1.1 Specs

| # | Spec | Result | Duration |
|---|---|---|---|
| 1 | every page renders real on-chain data | PASS | 35.1s |
| 2 | fee management controls are hidden from non-operators | PASS | 5.2s |
| 3 | EOA connection, wrong-network detection, switching, account menu, disconnect | PASS | 2.8s |
| 4 | create → backup (CLI-compatible) → deploy → mint → small swap → large swap with trade authorization → liquidity → lock | PASS | 63.8s |
| 5 | import an encrypted backup and validate it against the deployed account | PASS | 12.6s |
| 6 | pool operator signs a fee update with ML-DSA; the EOA only relays it | PASS | 11.4s |

### 1.2 Smart-wallet UserOperations (submitted by the UI through the bundler)

Smart wallet created in the lifecycle test: [`0xe15f6ec89CEaE1760C39dB4b9BAB58D7886da2D5`](https://sepolia.basescan.org/address/0xe15f6ec89CEaE1760C39dB4b9BAB58D7886da2D5). The four UserOperations below were found by filtering EntryPoint `UserOperationEvent` logs for this sender.

| Step (order) | Transaction | Block | Result | Nonce | Gas used |
|---|---|---|---|---|---|
| 1. Mint 20,000 qUSD + 5 qETH (executeBatch) | [`0xa42d4d04…a28889`](https://sepolia.basescan.org/tx/0xa42d4d047a83858a8298b8371099661ea3c7d85c3b2e7c86a0adffc9f3a28889) | 68205036 | success | 0 | 1,513,255 |
| 2. Small swap 100 qUSD → qETH (approve + swap) | [`0x5faac107…a66a0c`](https://sepolia.basescan.org/tx/0x5faac1073d74cc7cdce9d76bfa78da78a5d44306f57ec371f92320d9bfa66a0c) | 68205081 | success | 1 | 1,559,613 |
| 3. Large swap 12,000 qUSD → qETH with ML-DSA trade authorization | [`0xf19ca47d…85c5a9`](https://sepolia.basescan.org/tx/0xf19ca47dd8003d8df69a7d2083953875e73b74f332d17f0b90964ce2e685c5a9) | 68205118 | success | 2 | 3,110,813 |
| 4. Add full-range liquidity via PositionManager | [`0xde6725a8…457bc1`](https://sepolia.basescan.org/tx/0xde6725a8321f0079888ae55e4bdd47f8ab71e6c8f107e4e67fd8905042457bc1) | 68205151 | success | 3 | 1,778,949 |

### 1.3 EOA transactions in the E2E run (pay gas only)

| Step | Transaction | From → To |
|---|---|---|
| Deploy ML-DSA key blob (CREATE2 deployer), EOA pays gas | [`0xc9c75790…edcc6e`](https://sepolia.basescan.org/tx/0xc9c757908a1730a018d2374dc2ff3f04a4069e7003d6cf02bcb8501e5bedcc6e) | 0xb585f8… → [`0x4e59b44847b379578588920cA78FbF26c0B4956C`](https://sepolia.basescan.org/address/0x4e59b44847b379578588920cA78FbF26c0B4956C) |
| factory.createAccount, EOA pays gas | [`0xb7a8d244…a18ec9`](https://sepolia.basescan.org/tx/0xb7a8d24442b0566bea2c7223ac3decf4e7007ff13e834df76e370f8084a18ec9) | 0xb585f8… → [`0xABE6e690c015392cda65c229667441aBA0b95849`](https://sepolia.basescan.org/address/0xABE6e690c015392cda65c229667441aBA0b95849) |
| Fund smart wallet with testnet ETH | [`0x51508117…935487`](https://sepolia.basescan.org/tx/0x515081178ba0b7631ccedce9f7e849278a1a63803fceb825a47da7a7a0935487) | 0xb585f8… → [`0xE15f6ec89CEaE1760C39dB4b9BAB58D7886da2D5`](https://sepolia.basescan.org/address/0xE15f6ec89CEaE1760C39dB4b9BAB58D7886da2D5) |
| Operator fee update relayed by EOA (4000 → 3500) | [`0xe343ebef…3c366c`](https://sepolia.basescan.org/tx/0xe343ebefcc5f262b51048adfef7b2f5f169339e61aa0a7cbf3dfe20f923c366c) | 0xb585f8… → [`0xd9DF5A70A9de1CB3d60d5c8c8cBcF00D5c4fa040`](https://sepolia.basescan.org/address/0xd9DF5A70A9de1CB3d60d5c8c8cBcF00D5c4fa040) |

### 1.4 Other browser tests

- **Page rendering:** every route loads and shows live chain data; screenshots are in `clanker-0134987-web/docs/screenshots/`.
- **Operator gating:** fee controls are hidden from non-operators.
- **Import:** an encrypted backup is decrypted and matched to the deployed account; a wrong password is rejected.
- **Operator:** a plaintext operator key is re-encrypted in the browser and then signs a fee update, which the EOA relays.

---

## 2. Web integration tests against Base Sepolia

Library code (the same modules the UI calls) exercised against the live network and the Pimlico public bundler.

| # | Test | Result | Duration |
|---|---|---|---|
| 1 | RPC is Base Sepolia; the public bundler supports EntryPoint v0.7 on 84532 | PASS | 7.2s |
| 2 | chainlink pool state is consistent with the registry | PASS | 8.2s |
| 3 | real pool state is consistent with the registry | PASS | 8.9s |
| 4 | original pool state is consistent with the registry | PASS | 7.9s |
| 5 | fee-update message encoder == hook.feeUpdateMessage (all pools) | PASS | 14.3s |
| 6 | generates an ML-DSA-44 key from the CSPRNG and round-trips an encrypted backup | PASS | 6.8s |
| 7 | derives blob + account addresses; a fresh key has no account | PASS | 7.8s |
| 8 | detects the existing reference wallet from its public key alone (factory AccountCreated events) | PASS | 8.4s |
| 9 | deploys the key blob (CREATE2) and the account (factory); no duplicates | PASS | 12.8s |
| 10 | funds the smart wallet with testnet ETH (plain EOA transfer) | PASS | 7.9s |
| 11 | local userOpHash == EntryPoint.getUserOpHash; signature verifies; message == account.userOpMessage | PASS | 8.7s |
| 12 | ERC-1271: isValidSignature accepts an ML-DSA signature over erc1271Message | PASS | 6.7s |
| 13 | contract interaction: mint mock qUSD + qETH to the wallet (executeBatch UserOperation) | PASS | 12.0s |
| 14 | native ETH transfer | PASS | 12.2s |
| 15 | ERC-20 transfer + approval | PASS | 12.0s |
| 16 | balances are read from chain | PASS | 6.9s |
| 17 | tampered ML-DSA signature is rejected by the bundler (never reaches the chain) | PASS | 10.5s |
| 18 | expired signature window is rejected (AA22) | PASS | 8.5s |
| 19 | a large swap WITHOUT a trade authorization is refused during estimation (TradeAuthorizationRequired) | PASS | 7.3s |
| 20 | small swap ($100 qUSD -> qETH) via UserOperation, no trade authorization needed | PASS | 15.0s |
| 21 | large swap ($15,000 qUSD -> qETH) with an ML-DSA trade authorization; message == hook view | PASS | 16.5s |
| 22 | mints a full-range position from the smart wallet (Permit2 + MINT_POSITION + SETTLE_PAIR), then removes it | PASS | 22.6s |
| 23 | signs and applies a fee update on the chainlink pool; a tampered signature is rejected | PASS | 11.4s |
| 24 | wallet UserOperations, ML-DSA swaps with trade authorization, fee updates and EOA test-router swaps are classified correctly | PASS | 10.9s |
| 25 | lock wipes the key | PASS | 6.0s |

### 2.1 Transactions from this run (in execution order)

| Step | Transaction | Status | Gas | Kind |
|---|---|---|---|---|
| deploy pk blob via CREATE2 deployer | [`0xed00c1fe…74c7db`](https://sepolia.basescan.org/tx/0xed00c1fe35ea051229b80bb3ee756c1190d960dee663fab98de5cef3a374c7db) | success | 4,443,489 | EOA transaction (pays gas only) |
| factory.createAccount | [`0xad717b02…573677`](https://sepolia.basescan.org/tx/0xad717b02de295e8c5c8e1a86c3b695e8c7532c796be667be2a4eb31d3e573677) | success | 2,144,549 | EOA transaction (pays gas only) |
| fund smart wallet 0.004 ETH | [`0xdda3ff6f…96330a`](https://sepolia.basescan.org/tx/0xdda3ff6f22958b6f479d6c52542e253130a0c0b67191b9814389e2449596330a) | success | 21,067 | EOA transaction (pays gas only) |
| UserOp: mint mock qUSD/qETH (executeBatch) | [`0xfe3b404f…84e8c8`](https://sepolia.basescan.org/tx/0xfe3b404f78c0ae82f631564b40435ab9591d4e15785fce9ba52c5858e284e8c8) | success | 1,510,117 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: send 0.00001 ETH | [`0x07912d4d…25465c`](https://sepolia.basescan.org/tx/0x07912d4d40290a896ffc3de99d8342b04be54d17a4058e6ebee207d43b25465c) | success | 1,415,689 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: transfer 5 qUSD + approve 7 qUSD | [`0x6f8f5cf0…f2dd14`](https://sepolia.basescan.org/tx/0x6f8f5cf05b8efcbffdae037835173c33ad8bc5d8145ae97da14de9a47cf2dd14) | success | 1,454,269 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: small swap 100 qUSD -> qETH | [`0x55bb6ba2…65769f`](https://sepolia.basescan.org/tx/0x55bb6ba24a047ded5f6a86bd4c51e52548467b136e4a35ea6b06d0777765769f) | success | 1,559,648 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: LARGE swap 15,000 qUSD -> qETH with ML-DSA trade authorization | [`0x38c99635…ffb68f`](https://sepolia.basescan.org/tx/0x38c996358d3a19ba78acfc513f78fd101d565f3fdb17c5d3ebb882f2b2ffb68f) | success | 3,107,362 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: PositionManager mint full-range position | [`0xaae64328…acb78e`](https://sepolia.basescan.org/tx/0xaae643287472f6d0c8fda2e199d16e7cc89616175814e99b7890b6c3c8acb78e) | success | 1,776,269 | ML-DSA-44 UserOperation via Pimlico bundler |
| UserOp: PositionManager decrease + burn position | [`0xa604ae6a…d1fe2e`](https://sepolia.basescan.org/tx/0xa604ae6a92a3b8786a38c9a8b012c8a70db2fa06e259acb9cb511f1d98d1fe2e) | success | 1,556,115 | ML-DSA-44 UserOperation via Pimlico bundler |
| EOA relays ML-DSA-signed updateFee 3500 -> 4000 | [`0x45f9fabf…f132cf`](https://sepolia.basescan.org/tx/0x45f9fabf3f0ce9c9ef656394c23115f02dd07e90e96741069b55e23afaf132cf) | success | 1,394,815 | EOA transaction (pays gas only) |

---

## 3. Web unit tests (offline)

| # | Test | Result | Duration |
|---|---|---|---|
| 1 | pk blob (browser port of prepare.py) equals prepare.py for 5 random keys | PASS | 0.3s |
| 2 | pk blob (browser port of prepare.py) reproduces the deployed fee-admin key blob codehash | PASS | 0.0s |
| 3 | pk blob (browser port of prepare.py) reproduces the deployed reference smart-wallet blob codehash | PASS | 0.0s |
| 4 | pk blob (browser port of prepare.py) initcode wrapper matches the deployment scripts (0x61 LLLL 80600c6000396000f3) | PASS | 0.0s |
| 5 | pk blob (browser port of prepare.py) rejects wrong-length keys | PASS | 0.0s |
| 6 | revert decoding unwraps V4Quoter UnexpectedRevertBytes -> v4 WrappedError -> LargeSwapRequiresTrustedRouter | PASS | 0.0s |
| 7 | keystore interop (scrypt N=2^17 + AES-256-GCM) browser backup -> CLI loadKey | PASS | 0.6s |
| 8 | keystore interop (scrypt N=2^17 + AES-256-GCM) CLI saveKey -> browser decrypt | PASS | 0.6s |
| 9 | keystore interop (scrypt N=2^17 + AES-256-GCM) wrong password / tampered ciphertext / swapped public key are rejected | PASS | 1.8s |
| 10 | keystore interop (scrypt N=2^17 + AES-256-GCM) refuses short passwords | PASS | 0.0s |
| 11 | keystore interop (scrypt N=2^17 + AES-256-GCM) cleanup | PASS | 0.0s |
| 12 | ML-DSA-44 keygen / sign / verify interoperate with the CLI signer same seed -> identical keys (10 random seeds) | PASS | 0.1s |
| 13 | ML-DSA-44 keygen / sign / verify interoperate with the CLI signer deterministic signatures are byte-identical; cross-verification both ways | PASS | 0.0s |
| 14 | ML-DSA-44 keygen / sign / verify interoperate with the CLI signer degenerate-key checks match (count, validate, seed re-derivation) | PASS | 0.0s |
| 15 | message encoders are byte-identical to the CLI signer domain tags | PASS | 0.0s |
| 16 | message encoders are byte-identical to the CLI signer fee update (288 bytes) | PASS | 0.0s |
| 17 | message encoders are byte-identical to the CLI signer userOp message + packed signature | PASS | 0.0s |
| 18 | message encoders are byte-identical to the CLI signer ERC-1271 message | PASS | 0.0s |
| 19 | message encoders are byte-identical to the CLI signer trade authorization (480 bytes), both directions | PASS | 0.0s |

---

## 4. Contract and signer tests (offline)

- **Foundry:** 72 tests across 4 suites (`MLDSAAccount`, `MLDSAVerifier`, `QuantumGuardHook`, `QuantumSwapGuard`), all passing. Run with `forge test`.
- **Signer:** 16 tests (`signer/test/`), covering the ACVP vectors and the message encoders. Run with `npm test` in `signer/`.

---

## 5. Earlier live contract scenarios (CLI driver)

71 scenarios were recorded by the earlier contract-level driver (`testnet/`). Every transaction is linked.

### wallet

#### W01 · Generate new ML-DSA-44 keypair locally (key file outside repo, mode 0600) — **PASS**

- **Expected:** key generated, public key written
- **Observed:** publicKeyHash 0xf0d84d49739753f949fbcddd0f4e23115cec570d6994c74782598b8e86e42e2c, largeT1Coeffs 1007, seed re-derives pk: true

#### W02 · Deploy prepared public-key blob (data contract) — **PASS**

- **Expected:** code == prepare.py(pk), 20,545 B, starts 0x00
- **Observed:** 0x1c2fe11798b9b8ff67654086b2056f18164952a9: 20545 B, codehash 0x49ca9f757f9d24eee97483d6d5ef06015014e7f5e156fa2006c6880b1bbe627e, matches prepare.py: true
- **Transactions:**
  - [`0xc0d900ee…e13b03`](https://sepolia.basescan.org/tx/0xc0d900ee6762a16478a12b025365be1b76a727261e60ab19b82dc49930e13b03) · success · gas 4,434,529 · deploy wallet public-key blob

#### W03 · Create smart wallet; verify on-chain public key, EntryPoint, verifier, factory registration — **PASS**

- **Expected:** all configuration matches the new key
- **Observed:** wallet 0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe; createdAtPredictedAddress=true, publicKeyHashOnchain=true, pkBlob=true, pkBlobCodehash=true, entryPoint=true, verifier=true, registeredByFactory=true
- **Transactions:**
  - [`0xdf47c70b…47dd49`](https://sepolia.basescan.org/tx/0xdf47c70b740519f0810eff01f612228823d5e2c55f06426f466eaf5c6d47dd49) · success · gas 2,144,517 · factory.createAccount(pk, blob)

#### W04 · No ECDSA fallback, recovery, rotation or admin path (deployed runtime scan + selector probes) — **PASS**

- **Expected:** no SSTORE/DELEGATECALL/CALLCODE/CREATE/SELFDESTRUCT; all admin selectors revert
- **Observed:** dangerous opcodes found: [none]; setPublicKey(bytes):reverts; transferOwnership(address):reverts; recover(address):reverts; addGuardian(address):reverts; rotateKey(bytes):reverts; upgradeTo(address):reverts; owner():reverts; runtime 3678 B

#### W05 · Native transfer of 0.0001 ETH via UserOperation — **PASS**

- **Expected:** UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes
- **Observed:** tx 0xe0e28b920e5f616e5d3f15bf6d899428987169a14c8647b94dfc3270b21c2776 status success, userOp success=true, handleOps gas 1452328, userOp gas 1515818; recipient +100000000000000 wei
- **Transactions:**
  - [`0xe0e28b92…1c2776`](https://sepolia.basescan.org/tx/0xe0e28b920e5f616e5d3f15bf6d899428987169a14c8647b94dfc3270b21c2776) · success · gas 1,452,328 · Native transfer of 0.0001 ETH via UserOperation

#### W06 · ERC-20 transfer (10 qUSD) via UserOperation — **PASS**

- **Expected:** UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes
- **Observed:** tx 0x45b5986d1771a1821ab06cc19a4dacfea2471153f9a9ec0716f729dad2b5d449 status success, userOp success=true, handleOps gas 1413225, userOp gas 1476401; recipient +10000000 units
- **Transactions:**
  - [`0x45b5986d…b5d449`](https://sepolia.basescan.org/tx/0x45b5986d1771a1821ab06cc19a4dacfea2471153f9a9ec0716f729dad2b5d449) · success · gas 1,413,225 · ERC-20 transfer (10 qUSD) via UserOperation

#### W07 · ERC-20 approval (25 qUSD to recipient) via UserOperation — **PASS**

- **Expected:** UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes
- **Observed:** tx 0x4cc0628ccaf4f4b77b76184143d7c3cb60fc1677e7b3bf31041718a320cf6f98 status success, userOp success=true, handleOps gas 1408011, userOp gas 1471776; allowance 25000000
- **Transactions:**
  - [`0x4cc0628c…cf6f98`](https://sepolia.basescan.org/tx/0x4cc0628ccaf4f4b77b76184143d7c3cb60fc1677e7b3bf31041718a320cf6f98) · success · gas 1,408,011 · ERC-20 approval (25 qUSD to recipient) via UserOperation

#### W08 · Contract interaction (call qUSD.mint on a third-party contract) via UserOperation — **PASS**

- **Expected:** UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes
- **Observed:** tx 0xefab0889dd1a13f49bc7b8213677617c61042891797461c53f990c2eb6a200bc status success, userOp success=true, handleOps gas 1397147, userOp gas 1462002; wallet qUSD +7000000
- **Transactions:**
  - [`0xefab0889…a200bc`](https://sepolia.basescan.org/tx/0xefab0889dd1a13f49bc7b8213677617c61042891797461c53f990c2eb6a200bc) · success · gas 1,397,147 · Contract interaction (call qUSD.mint on a third-party contract) via UserOperation

#### W09 · Batch of 3 calls (native + qUSD + qETH transfers) in one UserOperation — **PASS**

- **Expected:** UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes
- **Observed:** tx 0x1e71d1e636a947f22bb2be6db5885fccff2cb4d745e7f7a1a0350ff3648f096a status success, userOp success=true, handleOps gas 1444139, userOp gas 1511469; recipient +10000000000000 / +1000000 / +1000000000000000
- **Transactions:**
  - [`0x1e71d1e6…8f096a`](https://sepolia.basescan.org/tx/0x1e71d1e636a947f22bb2be6db5885fccff2cb4d745e7f7a1a0350ff3648f096a) · success · gas 1,444,139 · Batch of 3 calls (native + qUSD + qETH transfers) in one UserOperation

#### W10 · EIP-1271 isValidSignature on the deployed wallet (eth_call; not a transaction) — **PASS**

- **Expected:** magic 0x1626ba7e for valid; 0xffffffff for other hash / tampered signature
- **Observed:** valid=0x1626ba7e, otherHash=0xffffffff, tampered=0xffffffff, call gas 1341806

#### W11 · Invalid ML-DSA signature (one hex digit of the signature changed) — **PASS**

- **Expected:** handleOps reverts with AA24 signature error; nothing executes
- **Observed:** tx 0x144116fae98f56a621b7b08b4f0d6f7e541c0b01de127319ceb90316d401009b status reverted gasUsed 1368154; simulation: FailedOp(0, AA24 signature error); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x144116fa…01009b`](https://sepolia.basescan.org/tx/0x144116fae98f56a621b7b08b4f0d6f7e541c0b01de127319ceb90316d401009b) · reverted · gas 1,368,154 · Invalid ML-DSA signature (one hex digit of the signature changed)

#### W12 · Modified UserOperation (callData changed after signing) — **PASS**

- **Expected:** handleOps reverts with AA24 signature error; nothing executes
- **Observed:** tx 0x0601851610721d40ec17a5d503e45ffc33f4663281180b56406aa1f849fa47e1 status reverted gasUsed 1368166; simulation: FailedOp(0, AA24 signature error); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x06018516…fa47e1`](https://sepolia.basescan.org/tx/0x0601851610721d40ec17a5d503e45ffc33f4663281180b56406aa1f849fa47e1) · reverted · gas 1,368,166 · Modified UserOperation (callData changed after signing)

#### W13 · Modified UserOperation (gas fees changed after signing) — **PASS**

- **Expected:** handleOps reverts with AA24 signature error; nothing executes
- **Observed:** tx 0x972a76fbcd61bc49a9a406dfd07fe01b7cd743dc064aaf449f1cc4444dacefad status reverted gasUsed 1368154; simulation: FailedOp(0, AA24 signature error); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x972a76fb…acefad`](https://sepolia.basescan.org/tx/0x972a76fbcd61bc49a9a406dfd07fe01b7cd743dc064aaf449f1cc4444dacefad) · reverted · gas 1,368,154 · Modified UserOperation (gas fees changed after signing)

#### W14 · Replay of an already executed UserOperation — **PASS**

- **Expected:** handleOps reverts with AA25 invalid account nonce; nothing executes
- **Observed:** tx 0x1846ab5557e7f1c446653af3936113efa4faf1306d885a192e8d154d6d9c3115 status reverted gasUsed 1369919; simulation: FailedOp(0, AA25 invalid account nonce); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x1846ab55…9c3115`](https://sepolia.basescan.org/tx/0x1846ab5557e7f1c446653af3936113efa4faf1306d885a192e8d154d6d9c3115) · reverted · gas 1,369,919 · Replay of an already executed UserOperation

#### W15 · Valid ML-DSA signature from the WRONG key (fee-admin key) — **PASS**

- **Expected:** handleOps reverts with AA24 signature error; nothing executes
- **Observed:** tx 0x98dc0437a7562b157c3250b1bbdd08b491ce52f13d0e43d5bdddfb42a5d9ad6a status reverted gasUsed 1370339; simulation: FailedOp(0, AA24 signature error); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x98dc0437…d9ad6a`](https://sepolia.basescan.org/tx/0x98dc0437a7562b157c3250b1bbdd08b491ce52f13d0e43d5bdddfb42a5d9ad6a) · reverted · gas 1,370,339 · Valid ML-DSA signature from the WRONG key (fee-admin key)

#### W16 · Expired UserOperation (validUntil in the past) — **PASS**

- **Expected:** handleOps reverts with AA22 expired or not due; nothing executes
- **Observed:** tx 0x3a075a32229bae3cdd1dc7c19da48bb24eecf11e0a8944bd7d254ad250b5d6d2 status reverted gasUsed 1366597; simulation: FailedOp(0, AA22 expired or not due); wallet/recipient balances unchanged: true
- **Transactions:**
  - [`0x3a075a32…b5d6d2`](https://sepolia.basescan.org/tx/0x3a075a32229bae3cdd1dc7c19da48bb24eecf11e0a8944bd7d254ad250b5d6d2) · reverted · gas 1,366,597 · Expired UserOperation (validUntil in the past)

#### W17 · Direct (non-EntryPoint) calls to execute() are impossible, including from the funded deployer ECDSA account — **PASS**

- **Expected:** both transactions revert "account: not from EntryPoint"
- **Observed:** submitter EOA: Error(account: not from EntryPoint) | deployer EOA (holds all test funds): Error(account: not from EntryPoint); txs 0x04e8fe3d95cae9eb06580b8baa0c5f57c263eaae2bc725f7e593be3e64a6bcd9 reverted, 0x125f78c51d6956ff15f01c893a26dd0e16fc2f2625201435b98510faeb8c898d reverted
- **Transactions:**
  - [`0x04e8fe3d…a6bcd9`](https://sepolia.basescan.org/tx/0x04e8fe3d95cae9eb06580b8baa0c5f57c263eaae2bc725f7e593be3e64a6bcd9) · reverted · gas 23,220 · direct execute() from submitter EOA
  - [`0x125f78c5…8c898d`](https://sepolia.basescan.org/tx/0x125f78c51d6956ff15f01c893a26dd0e16fc2f2625201435b98510faeb8c898d) · reverted · gas 23,220 · direct execute() from deployer EOA (holds all test funds)

### uniswap

#### U01 · Initialize new v4 pool on the official PoolManager (hook constructor calls PoolManager.initialize) — **PASS**

- **Expected:** pool initialised, dynamic-fee key, first fee 3000, hook flags BEFORE_INITIALIZE|AFTER_SWAP
- **Observed:** deploy tx 0x944ed59c776db402171d89942079204b2e48ff0a0cca8c0d16fafeea8e6e552b block 68151431 gas 3766936; StateView.getSlot0: tick 203809, lpFee 3000; poolKey.fee=0x800000; hook flags 0x2040
- **Transactions:**
  - [`0x944ed59c…6e552b`](https://sepolia.basescan.org/tx/0x944ed59c776db402171d89942079204b2e48ff0a0cca8c0d16fafeea8e6e552b) · success · gas 3,766,936 · deploy QuantumSwapGuardHook (Chainlink pool) + initialize pool

#### U02 · Add liquidity through the official PoolModifyLiquidityTest — **PASS**

- **Expected:** pool liquidity +9e16
- **Observed:** liquidity 10000000000000000 -> 100000000000000000; tx 0xeda3a5be85ae55a9cc4e3f8efff026b275604d7a7f67c1c8e0ed0697f02c2699 gas 162380
- **Transactions:**
  - [`0xeda3a5be…2c2699`](https://sepolia.basescan.org/tx/0xeda3a5be85ae55a9cc4e3f8efff026b275604d7a7f67c1c8e0ed0697f02c2699) · success · gas 162,380 · add liquidity +9e16 (official PoolModifyLiquidityTest)

#### U03 · Remove liquidity (positions are never gated by the hook) — **PASS**

- **Expected:** liquidity restored; tokens returned to the LP
- **Observed:** liquidity 101000000000000000 -> 100000000000000000; LP received 37546120094 qUSD units and 26633910440756167654 qETH wei; add tx 0xc41198ebcdbd333c8033fd365fc3571ffdc50d8a55a1fd0d4a0bbc3b40ef1f5a, remove tx 0xfb7f58dfe1a3b9d6a73195a67f9acb4dcd52033deee5405b9edee372306533e8 gas 128692
- **Transactions:**
  - [`0xc41198eb…ef1f5a`](https://sepolia.basescan.org/tx/0xc41198ebcdbd333c8033fd365fc3571ffdc50d8a55a1fd0d4a0bbc3b40ef1f5a) · success · gas 162,380 · add liquidity +1e15 (temporary position, salt 3)
  - [`0xfb7f58df…6533e8`](https://sepolia.basescan.org/tx/0xfb7f58dfe1a3b9d6a73195a67f9acb4dcd52033deee5405b9edee372306533e8) · success · gas 128,692 · remove liquidity -1e15 (salt 3)

### threshold

#### T100 · $100 swap (below) executes WITHOUT a trade signature — **PASS**

- **Expected:** swap executes; no trade authorisation consumed
- **Observed:** input 100018893 qUSD units, oracle value 99.9999994311123 USD (status OK), tx 0xedb7de334155114cdc4b6eceb230e83ef9abde1e607dec04c1b64dfc6d2c56e3 (success), userOp success=true, handleOps gas 1523175; wallet -100018893 qUSD, +70735191925879548 qETH wei, PoolManager +100018893, tradeNonce 0->0, oracle answer unchanged during test: true
- **Transactions:**
  - [`0xedb7de33…2c56e3`](https://sepolia.basescan.org/tx/0xedb7de334155114cdc4b6eceb230e83ef9abde1e607dec04c1b64dfc6d2c56e3) · success · gas 1,523,175 · $100 exact-input swap, no trade signature

#### T9999 · $9999 swap (below) executes WITHOUT a trade signature — **PASS**

- **Expected:** swap executes; no trade authorisation consumed
- **Observed:** input 10000889167 qUSD units, oracle value 9998.999999036354 USD (status OK), tx 0x02d45e15307c308b4b41352009e4766d47083dc709e9656641b634ea59aa6ec3 (success), userOp success=true, handleOps gas 1506562; wallet -10000889167 qUSD, +7053891981738669172 qETH wei, PoolManager +10000889167, tradeNonce 0->0, oracle answer unchanged during test: true
- **Transactions:**
  - [`0x02d45e15…aa6ec3`](https://sepolia.basescan.org/tx/0x02d45e15307c308b4b41352009e4766d47083dc709e9656641b634ea59aa6ec3) · success · gas 1,506,562 · $9999 exact-input swap, no trade signature

#### T10000 · $10000 swap (exactly at the threshold) executes WITHOUT a trade signature — **PASS**

- **Expected:** swap executes; no trade authorisation consumed
- **Observed:** input 10001889356 qUSD units, oracle value 9999.999999100652 USD (status OK), tx 0x31df6557e0a8a67f3901e883a2d001ae513dea166374e982f849aaac6de81f4a (success), userOp success=true, handleOps gas 1506579; wallet -10001889356 qUSD, +7017325628508697355 qETH wei, PoolManager +10001889356, tradeNonce 0->0, oracle answer unchanged during test: true
- **Transactions:**
  - [`0x31df6557…e81f4a`](https://sepolia.basescan.org/tx/0x31df6557e0a8a67f3901e883a2d001ae513dea166374e982f849aaac6de81f4a) · success · gas 1,506,579 · $10000 exact-input swap, no trade signature

#### T10001-unsigned · $10001 swap WITHOUT trade signature is rejected atomically — **PASS**

- **Expected:** TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged
- **Observed:** oracle value 10001.00000016476 USD; tx 0xd673fd67135be9b3eb06bb431f5a1efe961993977d09bc98a27841ea77d2e8a4 (success), userOp success=false, handleOps gas 1490947; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 10002889546, 10001000000164760600000, 0)); state unchanged (balances, PoolManager, allowance, pool price, nonce): true
- **Transactions:**
  - [`0xd673fd67…d2e8a4`](https://sepolia.basescan.org/tx/0xd673fd67135be9b3eb06bb431f5a1efe961993977d09bc98a27841ea77d2e8a4) · success · gas 1,490,947 · $10001 exact-input swap, NO trade signature (must be rejected)

#### T10001-signed · $10001 swap WITH valid ML-DSA-44 trade signature executes — **PASS**

- **Expected:** swap executes, trade nonce +1
- **Observed:** tx 0x8c285146ae00f99d36672c3361f7eaa9a299f184c5c826a8924e3c6e67eeb0e6 (success), userOp success=true, handleOps gas 2974666; wallet -10002889546 qUSD, +6981042769177083970 qETH wei; tradeNonce 0->1
- **Transactions:**
  - [`0x8c285146…eeb0e6`](https://sepolia.basescan.org/tx/0x8c285146ae00f99d36672c3361f7eaa9a299f184c5c826a8924e3c6e67eeb0e6) · success · gas 2,974,666 · $10001 exact-input swap WITH ML-DSA-44 trade signature

#### T15000-unsigned · $15000 swap WITHOUT trade signature is rejected atomically — **PASS**

- **Expected:** TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged
- **Observed:** oracle value 15000.0000006506 USD; tx 0x5fa7f68b3c49aacb39125897d6414c59a73c55612e5b5af4fefdaa658bdf48aa (success), userOp success=false, handleOps gas 1490540; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 15002834036, 15000000000650599600000, 0)); state unchanged (balances, PoolManager, allowance, pool price, nonce): true
- **Transactions:**
  - [`0x5fa7f68b…df48aa`](https://sepolia.basescan.org/tx/0x5fa7f68b3c49aacb39125897d6414c59a73c55612e5b5af4fefdaa658bdf48aa) · success · gas 1,490,540 · $15000 exact-input swap, NO trade signature (must be rejected)

#### T15000-signed · $15000 swap WITH valid ML-DSA-44 trade signature executes — **PASS**

- **Expected:** swap executes, trade nonce +1
- **Observed:** tx 0xbbbc27a851dcedffa5c4b9a4d6ecc2b0999bc16a16dc066103b15035aefae768 (success), userOp success=true, handleOps gas 2956821; wallet -15002834036 qUSD, +10401815553435149012 qETH wei; tradeNonce 1->2
- **Transactions:**
  - [`0xbbbc27a8…fae768`](https://sepolia.basescan.org/tx/0xbbbc27a851dcedffa5c4b9a4d6ecc2b0999bc16a16dc066103b15035aefae768) · success · gas 2,956,821 · $15000 exact-input swap WITH ML-DSA-44 trade signature

#### T50000-unsigned · $50000 swap WITHOUT trade signature is rejected atomically — **PASS**

- **Expected:** TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged
- **Observed:** oracle value 50000.00000050232 USD; tx 0x869f3da24a485cd2f05e7ac50cfb1a7982f78203cbe8bd766bed9b2b5771c354 (success), userOp success=false, handleOps gas 1490634; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 50009446785, 50000000000502313500000, 0)); state unchanged (balances, PoolManager, allowance, pool price, nonce): true
- **Transactions:**
  - [`0x869f3da2…71c354`](https://sepolia.basescan.org/tx/0x869f3da24a485cd2f05e7ac50cfb1a7982f78203cbe8bd766bed9b2b5771c354) · success · gas 1,490,634 · $50000 exact-input swap, NO trade signature (must be rejected)

#### T50000-signed · $50000 swap WITH valid ML-DSA-44 trade signature executes — **PASS**

- **Expected:** swap executes, trade nonce +1
- **Observed:** tx 0x9bfbc731fa90311b703780ea31d22a9898e2f745e2c8ddde6e3d122dfb031123 (success), userOp success=true, handleOps gas 2955614; wallet -50009446785 qUSD, +34088896616801512705 qETH wei; tradeNonce 2->3
- **Transactions:**
  - [`0x9bfbc731…031123`](https://sepolia.basescan.org/tx/0x9bfbc731fa90311b703780ea31d22a9898e2f745e2c8ddde6e3d122dfb031123) · success · gas 2,955,614 · $50000 exact-input swap WITH ML-DSA-44 trade signature

#### X01 · Exact-output swap below $10,000 executes without a trade signature — **PASS**

- **Expected:** exactly 3 qETH received; input valued from the actual swap delta
- **Observed:** tx 0x242faad2a58fbe34fa20a0e80892eb6734b195e32603b3098cb5edef330e97b1 (success), userOp success=true, handleOps gas 1525551; actual input 4463998879 qUSD units (4463.155629611757 USD), received 3000000000000000000 qETH wei (requested 3000000000000000000); user max-input 20000000000
- **Transactions:**
  - [`0x242faad2…0e97b1`](https://sepolia.basescan.org/tx/0x242faad2a58fbe34fa20a0e80892eb6734b195e32603b3098cb5edef330e97b1) · success · gas 1,525,551 · exact-OUTPUT swap, 3 qETH out, below threshold

#### X02-unsigned · Exact-output swap above $10,000 (valued by ACTUAL input, not the max-input the user supplied) is rejected without a signature — **PASS**

- **Expected:** TradeAuthorizationRequired reporting the actual input; atomic
- **Observed:** simulation: Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 11954617512, 11952359284751983200000, 0)); actual input 11954617512 (11952.359284751983 USD) vs user max-input 30000000000; tx 0x3876addcb4047e3fc3ecfa8f39882516f820fc83d8d3789f1043beb62c050e98 (success), userOp success=false, handleOps gas 1473219; state unchanged: true
- **Transactions:**
  - [`0x3876addc…050e98`](https://sepolia.basescan.org/tx/0x3876addcb4047e3fc3ecfa8f39882516f820fc83d8d3789f1043beb62c050e98) · success · gas 1,473,219 · exact-OUTPUT swap 8 qETH out, NO trade signature (must be rejected)

#### X02-wrongamount · Exact-output: a trade signature over the max input (not the actual input) is rejected — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0xce890fdd98a8f52960e94c334e83fdb12202c10f2c9961205657eae0cb917dbf (success), userOp success=false, handleOps gas 2916575; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0xce890fdd…917dbf`](https://sepolia.basescan.org/tx/0xce890fdd98a8f52960e94c334e83fdb12202c10f2c9961205657eae0cb917dbf) · success · gas 2,916,575 · exact-OUTPUT swap, signature commits to the max input (must be rejected)

#### X02-signed · Exact-output swap above $10,000 with a trade signature over the actual input executes — **PASS**

- **Expected:** exactly 8 qETH received
- **Observed:** tx 0x256660731766c4723f7861b9cc28e2b4d7a240ee3a1aa1130af2cc267451fe46 (success), userOp success=true, handleOps gas 2957559; input 11954617512, received 8000000000000000000 qETH wei (requested 8000000000000000000); tradeNonce 3->4
- **Transactions:**
  - [`0x25666073…51fe46`](https://sepolia.basescan.org/tx/0x256660731766c4723f7861b9cc28e2b4d7a240ee3a1aa1130af2cc267451fe46) · success · gas 2,957,559 · exact-OUTPUT swap 8 qETH out WITH trade signature over the actual input

#### N01 · $15,000 swap with an INVALID (tampered) trade signature — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0x0fe11225487ce6592aec7b8b1bd2c2b5dea51dac868f3a82dd408ce6f9db88bb (success), userOp success=false, handleOps gas 2918125; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0x0fe11225…db88bb`](https://sepolia.basescan.org/tx/0x0fe11225487ce6592aec7b8b1bd2c2b5dea51dac868f3a82dd408ce6f9db88bb) · success · gas 2,918,125 · $15,000 swap with an INVALID (tampered) trade signature

#### N02 · $15,000 swap with an EXPIRED trade signature — **PASS**

- **Expected:** TradeAuthorizationExpired; atomic
- **Observed:** tx 0xd3aa264de0efc5587e29cca7a6f191a6500793e92f5f0454e0f6c94eb7c5bf0f (success), userOp success=false, handleOps gas 1524932; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationExpired()); state unchanged: true
- **Transactions:**
  - [`0xd3aa264d…c5bf0f`](https://sepolia.basescan.org/tx/0xd3aa264de0efc5587e29cca7a6f191a6500793e92f5f0454e0f6c94eb7c5bf0f) · success · gas 1,524,932 · $15,000 swap with an EXPIRED trade signature

#### N03 · $15,000 swap with a trade signature for the WRONG ACCOUNT — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0x56118f791470dab338d1fb20a0bcd396c1ec08d8cd230de4993189b23281b780 (success), userOp success=false, handleOps gas 2914802; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0x56118f79…81b780`](https://sepolia.basescan.org/tx/0x56118f791470dab338d1fb20a0bcd396c1ec08d8cd230de4993189b23281b780) · success · gas 2,914,802 · $15,000 swap with a trade signature for the WRONG ACCOUNT

#### N04 · $15,000 swap with a trade signature for the WRONG POOL (the oracle-fault pool's real pool id) — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0xb3c2020ede32f31d3aba628f4b7239a25aa9485e969b7657db9c500a60c6551e (success), userOp success=false, handleOps gas 2914217; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0xb3c2020e…c6551e`](https://sepolia.basescan.org/tx/0xb3c2020ede32f31d3aba628f4b7239a25aa9485e969b7657db9c500a60c6551e) · success · gas 2,914,217 · $15,000 swap with a trade signature for the WRONG POOL (the oracle-fault pool's real pool id)

#### N05 · $15,000 swap with a trade signature for the WRONG RECIPIENT — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0x9b188088520008cf12ee6e80007f6c42853f4d6dc01acdb1a2bb98d0f15c173b (success), userOp success=false, handleOps gas 2913650; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0x9b188088…5c173b`](https://sepolia.basescan.org/tx/0x9b188088520008cf12ee6e80007f6c42853f4d6dc01acdb1a2bb98d0f15c173b) · success · gas 2,913,650 · $15,000 swap with a trade signature for the WRONG RECIPIENT

#### N06 · $15,000 swap with a trade signature for the WRONG ROUTER — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0xfa9adb43d137506104e7341cbf63000a4d1cc021f774663231a5ebc33586c29c (success), userOp success=false, handleOps gas 2912979; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0xfa9adb43…86c29c`](https://sepolia.basescan.org/tx/0xfa9adb43d137506104e7341cbf63000a4d1cc021f774663231a5ebc33586c29c) · success · gas 2,912,979 · $15,000 swap with a trade signature for the WRONG ROUTER

#### N07 · $15,000 swap with a trade signature for the WRONG CHAIN (Ethereum Sepolia id) — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0x6c9792a8276d6f5a9b97850f6d7671ad09c91b9e1e0a48470a3bfb4d6d635f3d (success), userOp success=false, handleOps gas 2915895; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0x6c9792a8…635f3d`](https://sepolia.basescan.org/tx/0x6c9792a8276d6f5a9b97850f6d7671ad09c91b9e1e0a48470a3bfb4d6d635f3d) · success · gas 2,915,895 · $15,000 swap with a trade signature for the WRONG CHAIN (Ethereum Sepolia id)

#### N08 · $15,000 swap with a trade signature for the WRONG HOOK address — **PASS**

- **Expected:** InvalidTradeSignature; atomic
- **Observed:** tx 0x2925727d20eaf933844329416ea696250d4bb54aaf8c287a733457995ab07562 (success), userOp success=false, handleOps gas 2916719; Wrapped(hook call 0xb47b2fb1: InvalidTradeSignature()); state unchanged: true
- **Transactions:**
  - [`0x2925727d…b07562`](https://sepolia.basescan.org/tx/0x2925727d20eaf933844329416ea696250d4bb54aaf8c287a733457995ab07562) · success · gas 2,916,719 · $15,000 swap with a trade signature for the WRONG HOOK address

#### N09 · REPLAY of a previously used $15,000 trade signature — **PASS**

- **Expected:** InvalidTradeNonce; atomic
- **Observed:** tx 0x14f13b7a9b4a8346e5630a33c886e925a3b89db9bd1f611f29d876ffaa8beaac (success), userOp success=false, handleOps gas 1528486; Wrapped(hook call 0xb47b2fb1: InvalidTradeNonce(4, 1)); state unchanged: true
- **Transactions:**
  - [`0x14f13b7a…8beaac`](https://sepolia.basescan.org/tx/0x14f13b7a9b4a8346e5630a33c886e925a3b89db9bd1f611f29d876ffaa8beaac) · success · gas 1,528,486 · REPLAY of a previously used $15,000 trade signature

#### R01 · Small swap via the official PoolSwapTest router (not our trusted router) still works — **PASS**

- **Expected:** success (<= $10,000 needs no authorisation)
- **Observed:** tx 0x60f73ec7422de87896457c097a480d5f4398db7fc78dd71ad5b2b405d796b2d9 success gas 148582
- **Transactions:**
  - [`0x27e9b1b0…973427`](https://sepolia.basescan.org/tx/0x27e9b1b0d4422bc7a86268b2ff075ce0ae76cf986a1bf6d43497cb0757973427) · success · gas 45,831 · approve qUSD to official PoolSwapTest
  - [`0x60f73ec7…96b2d9`](https://sepolia.basescan.org/tx/0x60f73ec7422de87896457c097a480d5f4398db7fc78dd71ad5b2b405d796b2d9) · success · gas 148,582 · $50 swap through the official PoolSwapTest (allowed)

#### R02 · $15,000 swap through a router that cannot attest the account (official PoolSwapTest) is rejected — **PASS**

- **Expected:** LargeSwapRequiresTrustedRouter
- **Observed:** tx 0xac512df11ff35c9141a5b82295da1d044b93a10d62939f7b121952aab3ed0d66 reverted; Wrapped(hook call 0xb47b2fb1: LargeSwapRequiresTrustedRouter(0x8B5bcC363ddE2614281aD875bad385E0A785D3B9, 15002834036, 15000000000650599600000, 0))
- **Transactions:**
  - [`0xac512df1…ed0d66`](https://sepolia.basescan.org/tx/0xac512df11ff35c9141a5b82295da1d044b93a10d62939f7b121952aab3ed0d66) · reverted · gas 107,971 · $15,000 swap via the untrusted official router (must be rejected)

#### R03 · $15,000 swap by an EOA (not a factory-registered wallet) through the trusted router is rejected (UnknownAccount) — **PASS**

- **Expected:** UnknownAccount(deployer)
- **Observed:** tx 0xf29dbc87be660ed4c977f56b63b49d07931b7e76407f9a756e66372e056873cf reverted; Wrapped(hook call 0xb47b2fb1: UnknownAccount(0xb585f8e096e17dFB1f0B20FA0F9eC9Da4b2646A3))
- **Transactions:**
  - [`0xf29dbc87…6873cf`](https://sepolia.basescan.org/tx/0xf29dbc87be660ed4c977f56b63b49d07931b7e76407f9a756e66372e056873cf) · reverted · gas 138,001 · $15,000 swap by an EOA (not a registered MLDSAAccount) via the trusted router

### fee

#### F01 · Valid ML-DSA-44 fee update (existing QuantumGuard mechanism) changes the LP fee on the new pool — **PASS**

- **Expected:** fee 3000 -> 3500 in the official PoolManager (StateView)
- **Observed:** tx 0x9c06af0c0746c9ca7d613b14cf73c582da110d2ed2c9a12b39a5aa1e8763638e success gas 1413957; StateView lpFee 3000 -> 3500; hook nonce 0 -> 1
- **Transactions:**
  - [`0x9c06af0c…63638e`](https://sepolia.basescan.org/tx/0x9c06af0c0746c9ca7d613b14cf73c582da110d2ed2c9a12b39a5aa1e8763638e) · success · gas 1,413,957 · updateFee 3000->3500 with ML-DSA-44 signature

#### F02 · Fee update with an INVALID (tampered) ML-DSA signature is rejected — **PASS**

- **Expected:** InvalidSignature; fee unchanged
- **Observed:** tx 0x3d81d7c45b974abefc5cd23a14e4773aaecaaabea68137a06618422141f245e6 reverted; InvalidSignature(); fee still 3500
- **Transactions:**
  - [`0x3d81d7c4…f245e6`](https://sepolia.basescan.org/tx/0x3d81d7c45b974abefc5cd23a14e4773aaecaaabea68137a06618422141f245e6) · reverted · gas 1,382,071 · Fee update with an INVALID (tampered) ML-DSA signature is rejected

#### F03 · REPLAY of the accepted fee update is rejected — **PASS**

- **Expected:** InvalidNonce; fee unchanged
- **Observed:** tx 0xa77cd2ecd3493ab30898f06898e77fc50eb2b900dec566cc06c9fe287203fa65 reverted; InvalidNonce(); fee still 3500
- **Transactions:**
  - [`0xa77cd2ec…03fa65`](https://sepolia.basescan.org/tx/0xa77cd2ecd3493ab30898f06898e77fc50eb2b900dec566cc06c9fe287203fa65) · reverted · gas 119,380 · REPLAY of the accepted fee update is rejected

#### F04 · Valid signature submitted with a MODIFIED fee is rejected — **PASS**

- **Expected:** InvalidSignature; fee unchanged
- **Observed:** tx 0xa6f7398cc9332293a43a4040f16ed6729e4ce68a1acd52a9a515510c8c107261 reverted; InvalidSignature(); fee still 3500
- **Transactions:**
  - [`0xa6f7398c…107261`](https://sepolia.basescan.org/tx/0xa6f7398cc9332293a43a4040f16ed6729e4ce68a1acd52a9a515510c8c107261) · reverted · gas 1,381,641 · Valid signature submitted with a MODIFIED fee is rejected

#### F05 · Signature made for the ORIGINAL QuantumGuardHook (same admin key) is rejected on the new hook — **PASS**

- **Expected:** InvalidSignature; fee unchanged
- **Observed:** tx 0x9101f6ead0a0b4bf6bfc41cd23040bfb0efc8fd5162780ae5f7f107b9badeb0d reverted; InvalidSignature(); fee still 3500
- **Transactions:**
  - [`0x9101f6ea…adeb0d`](https://sepolia.basescan.org/tx/0x9101f6ead0a0b4bf6bfc41cd23040bfb0efc8fd5162780ae5f7f107b9badeb0d) · reverted · gas 1,383,376 · Signature made for the ORIGINAL QuantumGuardHook (same admin key) is rejected on the new hook

#### F06 · EXPIRED fee-update signature is rejected — **PASS**

- **Expected:** SignatureExpired; fee unchanged
- **Observed:** tx 0xc6ea9a37937cf140e4b6c091038fd7b6cd3f64e20399bf0d79412075646411e5 reverted; SignatureExpired(); fee still 3500
- **Transactions:**
  - [`0xc6ea9a37…6411e5`](https://sepolia.basescan.org/tx/0xc6ea9a37937cf140e4b6c091038fd7b6cd3f64e20399bf0d79412075646411e5) · reverted · gas 119,590 · EXPIRED fee-update signature is rejected

### oracle

#### O00 · [test feed] Healthy feed: $100 swap executes without a trade signature — **PASS**

- **Expected:** success
- **Observed:** valuer status OK (99.98111000000002 USD); tx 0x43e7e8e4982b9e5efd8e8994d2c956116c668f2e55c569dcb3ea40173c89cac3 (success), userOp success=true; wallet qUSD -100000000
- **Transactions:**
  - [`0x43e7e8e4…89cac3`](https://sepolia.basescan.org/tx/0x43e7e8e4982b9e5efd8e8994d2c956116c668f2e55c569dcb3ea40173c89cac3) · success · gas 1,511,259 · fault pool: $100 swap with healthy test feed

#### O01-unsigned · [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): swap is treated as needing authorisation and rejected atomically — **PASS**

- **Expected:** valuer STALE_PRICE; TradeAuthorizationRequired(oracleStatus=6); no state change
- **Observed:** valuer: STALE_PRICE; tx 0x1b695df90633f3c1baec044eacf42e234f3c9ba20adf65a5022be6500f91897c (success), userOp success=false; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 100000000, 0, 6)); state unchanged: true; feed fault tx 0x7e27dc345f32e61e5471d9663b7329d3daa051b8d428813d096a81f635324b0b
- **Transactions:**
  - [`0x7e27dc34…324b0b`](https://sepolia.basescan.org/tx/0x7e27dc345f32e61e5471d9663b7329d3daa051b8d428813d096a81f635324b0b) · success · gas 28,866 · test feed: setAge(100000)
  - [`0x1b695df9…91897c`](https://sepolia.basescan.org/tx/0x1b695df90633f3c1baec044eacf42e234f3c9ba20adf65a5022be6500f91897c) · success · gas 1,481,148 · [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): $100 swap, NO signature

#### O01-signed · [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): a valid ML-DSA-44 trade signature still authorises the swap (fail closed, not fail dead) — **PASS**

- **Expected:** executes; trade nonce +1
- **Observed:** tx 0x683cc9bfdf509fe34349ad3df2ba8357594715b78448a659afc296dc0d816b2e (success), userOp success=true; wallet qUSD -100000000; tradeNonce 0->1
- **Transactions:**
  - [`0x683cc9bf…816b2e`](https://sepolia.basescan.org/tx/0x683cc9bfdf509fe34349ad3df2ba8357594715b78448a659afc296dc0d816b2e) · success · gas 2,964,812 · [test feed] STALE price (USD test feed 100,000 s old; limit 90,000 s): $100 swap WITH trade signature

#### O02-unsigned · [test feed] INVALID price: zero: swap is treated as needing authorisation and rejected atomically — **PASS**

- **Expected:** valuer NON_POSITIVE_PRICE; TradeAuthorizationRequired(oracleStatus=3); no state change
- **Observed:** valuer: NON_POSITIVE_PRICE; tx 0xf4a92693995542564119c3cc3eef720809d5d8658c2e22e303e507ba524371b6 (success), userOp success=false; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 100000000, 0, 3)); state unchanged: true; feed fault tx 0x9020f03469739fac1531bee69ead871322200d044cf3847df862cc09de45691a
- **Transactions:**
  - [`0x9020f034…45691a`](https://sepolia.basescan.org/tx/0x9020f03469739fac1531bee69ead871322200d044cf3847df862cc09de45691a) · success · gas 31,819 · test feed: setAnswer(0)
  - [`0xf4a92693…4371b6`](https://sepolia.basescan.org/tx/0xf4a92693995542564119c3cc3eef720809d5d8658c2e22e303e507ba524371b6) · success · gas 1,480,487 · [test feed] INVALID price: zero: $100 swap, NO signature

#### O02-untrusted · [test feed] Oracle fault + untrusted router: even a $100 swap is rejected (no way to authorise) — **PASS**

- **Expected:** LargeSwapRequiresTrustedRouter(oracleStatus 3)
- **Observed:** tx 0xbd25b557c83dcad608e20b0b60e4e45905b402b5160cc8d0c69c4631bf3e05c4 reverted; Wrapped(hook call 0xb47b2fb1: LargeSwapRequiresTrustedRouter(0x8B5bcC363ddE2614281aD875bad385E0A785D3B9, 100000000, 0, 3))
- **Transactions:**
  - [`0xbd25b557…3e05c4`](https://sepolia.basescan.org/tx/0xbd25b557c83dcad608e20b0b60e4e45905b402b5160cc8d0c69c4631bf3e05c4) · reverted · gas 97,686 · [test feed] oracle fault: $100 swap via the untrusted official router

#### O03-unsigned · [test feed] INVALID price: negative: swap is treated as needing authorisation and rejected atomically — **PASS**

- **Expected:** valuer NON_POSITIVE_PRICE; TradeAuthorizationRequired(oracleStatus=3); no state change
- **Observed:** valuer: NON_POSITIVE_PRICE; tx 0xa9ffbe338835a6a77e474111dc7c14a71c1200267a9bbb8ea450c397fed039b4 (success), userOp success=false; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 100000000, 0, 3)); state unchanged: true; feed fault tx 0xedd020a899111e2d007dabbbe4498b0a71bc34ec1f85884818d42f3aa8a20951
- **Transactions:**
  - [`0xedd020a8…a20951`](https://sepolia.basescan.org/tx/0xedd020a899111e2d007dabbbe4498b0a71bc34ec1f85884818d42f3aa8a20951) · success · gas 37,003 · test feed: setAnswer(-1)
  - [`0xa9ffbe33…d039b4`](https://sepolia.basescan.org/tx/0xa9ffbe338835a6a77e474111dc7c14a71c1200267a9bbb8ea450c397fed039b4) · success · gas 1,479,733 · [test feed] INVALID price: negative: $100 swap, NO signature

#### O04-unsigned · [test feed] UNAVAILABLE oracle (latestRoundData reverts): swap is treated as needing authorisation and rejected atomically — **PASS**

- **Expected:** valuer FEED_CALL_FAILED; TradeAuthorizationRequired(oracleStatus=2); no state change
- **Observed:** valuer: FEED_CALL_FAILED; tx 0x09ece7a8bf8fd1c7217c80f3c7bf3d407cad7aaa351908bf6d0386a1d7e25c46 (success), userOp success=false; Wrapped(hook call 0xb47b2fb1: TradeAuthorizationRequired(0x9d978dcA3d0a62B209174c8710C1B07D58f929Fe, 100000000, 0, 2)); state unchanged: true; feed fault tx 0x0b1225ccfb920bc1f42b7298642cf4377f297c51178a3952325bac7b62a280d1
- **Transactions:**
  - [`0x0b1225cc…a280d1`](https://sepolia.basescan.org/tx/0x0b1225ccfb920bc1f42b7298642cf4377f297c51178a3952325bac7b62a280d1) · success · gas 26,425 · test feed: setFailing(true)
  - [`0x09ece7a8…e25c46`](https://sepolia.basescan.org/tx/0x09ece7a8bf8fd1c7217c80f3c7bf3d407cad7aaa351908bf6d0386a1d7e25c46) · success · gas 1,477,045 · [test feed] UNAVAILABLE oracle (latestRoundData reverts): $100 swap, NO signature

#### O04-signed · [test feed] UNAVAILABLE oracle (latestRoundData reverts): a valid ML-DSA-44 trade signature still authorises the swap (fail closed, not fail dead) — **PASS**

- **Expected:** executes; trade nonce +1
- **Observed:** tx 0x7d878e8817ad279b591b2bd8a473985fb34dcdea71d7409ab32ab9c075062b33 (success), userOp success=true; wallet qUSD -100000000; tradeNonce 1->2
- **Transactions:**
  - [`0x7d878e88…062b33`](https://sepolia.basescan.org/tx/0x7d878e8817ad279b591b2bd8a473985fb34dcdea71d7409ab32ab9c075062b33) · success · gas 2,939,108 · [test feed] UNAVAILABLE oracle (latestRoundData reverts): $100 swap WITH trade signature

#### O05 · [test feed] Recovery: after the feed is healthy again, $100 swaps need no signature — **PASS**

- **Expected:** valuer OK
- **Observed:** valuer OK (99.98111000000002 USD); restore tx 0x73124a7f4a0a334a63a197cf0c5ffebebfc806aa84911700d768e9946a0db141
- **Transactions:**
  - [`0x73124a7f…0db141`](https://sepolia.basescan.org/tx/0x73124a7f4a0a334a63a197cf0c5ffebebfc806aa84911700d768e9946a0db141) · success · gas 33,867 · restore test USD feed

#### O06 · [test feed] $100 swap executes again without a signature once the feed recovers — **PASS**

- **Expected:** success
- **Observed:** tx 0xd00acb2f66e87b8dd5bde012bec3961444120aad36464114211c8dbb6bd957ab (success), userOp success=true; wallet qUSD -100000000
- **Transactions:**
  - [`0xd00acb2f…d957ab`](https://sepolia.basescan.org/tx/0xd00acb2f66e87b8dd5bde012bec3961444120aad36464114211c8dbb6bd957ab) · success · gas 1,496,737 · fault pool: $100 swap after feed recovery

### bundler

#### B01 · Public bundler public.pimlico.io: chain and EntryPoint v0.7 support — **PASS**

- **Expected:** chain 84532, canonical EntryPoint v0.7 supported
- **Observed:** eth_chainId 0x14a34 (84532); eth_supportedEntryPoints ["0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789","0x0000000071727De22E5E9d8BAf0edAc6f37da032","0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108","0x433709009B8330FDa32311DF1C2AFA402eD8D009"]

#### B02 · Native transfer UserOperation sent through the public bundler (eth_sendUserOperation) — **PASS**

- **Expected:** accepted, included, executed on-chain
- **Observed:** gasPrice from bundler: maxFee 7700000 maxPriority 1100000; bundler estimate: verificationGasLimit 1386536, callGasLimit 17955, preVerificationGas 89543; accepted, userOpHash 0x775354166a6fbf31b6cfb3809501eca59bebf6ef633da0f7388360f54c1e3f7f (matches EntryPoint hash: true); included in tx 0xb29a1b519c5fd92fff0694832e462fbecd1ec068deeae85d7e6309087e510be2 (block 68156828), userOp success=true, actualGasUsed 1409281, tx gasUsed 1383697
- **Transactions:**
  - [`0xb29a1b51…510be2`](https://sepolia.basescan.org/tx/0xb29a1b519c5fd92fff0694832e462fbecd1ec068deeae85d7e6309087e510be2) · success · gas 1,383,697 · Native transfer UserOperation sent through the public bundler (eth_sendUserOperation)

#### B03 · Bundled UserOperation changed on-chain state as signed — **PASS**

- **Expected:** recipient +0.00005 ETH
- **Observed:** recipient +50000000000000 wei

#### B04 · Uniswap v4 swap ($100, approve + swap batch) through the public bundler — **PASS**

- **Expected:** accepted, included, executed on-chain
- **Observed:** gasPrice from bundler: maxFee 7700000 maxPriority 1100000; bundler estimate: verificationGasLimit 1406312, callGasLimit 162973, preVerificationGas 95870; accepted, userOpHash 0xda8167caa7607871560af7f1e63ede4a1c617dadca3362603c812db8a5cd9164 (matches EntryPoint hash: true); included in tx 0x54904caffbe614808ca79726b45934edd98c905ea7be1ec6a913587a407324ff (block 68156867), userOp success=true, actualGasUsed 1550161, tx gasUsed 1498274
- **Transactions:**
  - [`0x54904caf…7324ff`](https://sepolia.basescan.org/tx/0x54904caffbe614808ca79726b45934edd98c905ea7be1ec6a913587a407324ff) · success · gas 1,498,274 · Uniswap v4 swap ($100, approve + swap batch) through the public bundler

#### B05 · Bundler rejects a UserOperation with an invalid ML-DSA signature during its own simulation — **PASS**

- **Expected:** eth_sendUserOperation error (signature validation)
- **Observed:** {"message":"UserOperation reverted with reason: AA24 signature error","code":-32507}

### real-assets

#### A01 · Feed suitability: each REAL input token is paired with the Chainlink feed of the same asset — **PASS**

- **Expected:** USDC token <-> "USDC / USD"; WETH9 <-> "ETH / USD"; valuer status OK
- **Observed:** 0x036CbD53842c5426634e7929541eC2318f3dCF7e: symbol USDC, 6 dec <-> feed 0xd30e2101a97dcbAeBCBC04F14C3f624E67A35165 "USDC / USD" (age 39783 s); 0x4200000000000000000000000000000000000006: symbol WETH, 18 dec <-> feed 0x4aDC67696bA383F43DD60A9e78F2C97Fbbfc7cb1 "ETH / USD" (age 80 s); valuer: 1 USDC = 0.9998111 USD, 0.01 WETH = 14.0932884987 USD

#### A02 · Exact-input swap of 2 real USDC for real WETH through wallet -> trusted router -> real-asset hook (no trade signature needed) — **PASS**

- **Expected:** success; settlement matches deltas
- **Observed:** tx 0xf792d58bbb2ebd50a4a4c792e715c707621a4d842e700f390f8c5d0840f7e660 success, userOp success=true, handleOps gas 1547882; wallet -2000000 USDC units, +1277078565319870 WETH wei; PoolManager USDC +2000000; router holds 0; transfer tx 0x64924f2945d80582d0871cf851e12ca97df5233b0a91e898d6ba1faecf71c2d9
- **Transactions:**
  - [`0x64924f29…71c2d9`](https://sepolia.basescan.org/tx/0x64924f2945d80582d0871cf851e12ca97df5233b0a91e898d6ba1faecf71c2d9) · success · gas 62,159 · transfer 5 real USDC to the wallet
  - [`0xf792d58b…f7e660`](https://sepolia.basescan.org/tx/0xf792d58bbb2ebd50a4a4c792e715c707621a4d842e700f390f8c5d0840f7e660) · success · gas 1,547,882 · REAL assets: exact-input swap 2 USDC -> WETH

#### A03 · Exact-output swap (0.0005 real WETH out) on the real-asset pool — **PASS**

- **Expected:** exactly 0.0005 WETH received
- **Observed:** tx 0x87f1b59ce38aa5bcddf6bfff5dcda8f625e1fa3b6fbf2574984cbb60ce4998ee success, userOp success=true; input 903713 USDC units (max 3000000), received 500000000000000 WETH wei (requested 500000000000000)
- **Transactions:**
  - [`0x87f1b59c…4998ee`](https://sepolia.basescan.org/tx/0x87f1b59ce38aa5bcddf6bfff5dcda8f625e1fa3b6fbf2574984cbb60ce4998ee) · success · gas 1,531,337 · REAL assets: exact-OUTPUT swap 0.0005 WETH out

#### A04 · Threshold ($10,000) with REAL assets — **UNTESTED**

- **Expected:** would need > $10,000 of real USDC/WETH
- **Observed:** UNTESTED: the deployer holds about 16 USDC and 0.3 ETH of testnet assets; Circle testnet USDC cannot be minted programmatically. The threshold was exercised only with the worthless test tokens (section "threshold") against the same genuine feeds.

#### A05 · Oracle stale / invalid / unavailable on the GENUINE Chainlink feeds — **UNTESTED**

- **Expected:** would need a live Chainlink feed in that state
- **Observed:** UNTESTED on live Chainlink feeds (they cannot be forced into those states). The same hook and valuer code was exercised with a controllable test feed (section "oracle"). A real outage would produce the same fail-closed behaviour only if the feed contract itself reverts or reports a stale/non-positive answer.

---

## 6. Known gaps

- The $10,000 threshold was not exercised with real assets: the real-asset pool holds only a few dollars of liquidity.
- Oracle failure on the genuine Chainlink feeds was not forced; it was tested on fault-injection feeds.
- Gas figures are from transaction receipts or EntryPoint `actualGasUsed`; they vary with network conditions.
- The browser E2E creates testnet wallets and sends small testnet amounts; nothing here uses mainnet.
