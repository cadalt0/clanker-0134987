# clanker-0134987-web: security model

## Authorization boundaries (enforced on-chain)

| action | who authorizes | verified by | EOA role |
|---|---|---|---|
| Smart-wallet operation (send, approve, call, swap, liquidity) | the wallet's ML-DSA-44 key | `MLDSAAccount.validateUserOp` → MLDSA44Verifier | none (the bundler submits) |
| Swap > $10,000, or any swap while the oracle is not OK, in a guarded pool | the wallet's ML-DSA-44 key (trade authorization) | `QuantumSwapGuardHook.afterSwap` | cannot authorize; EOA large swaps revert |
| Dynamic fee change | the hook's immutable ML-DSA-44 operator key | `updateFee` → MLDSA44Verifier | relays and pays gas; cannot alter any signed field |
| Key-blob / account deployment | nobody (public data; the factory validates key + blob) | `MLDSAKeyLib.validate` | pays gas |

There is **no ECDSA path, recovery, guardian or rotation**. The app never asks the EOA to sign a message: the
E2E test wallet refuses `personal_sign` / `eth_signTypedData`, and every flow still passes.

## Key handling in the browser

**Generation.** The seed comes from `crypto.getRandomValues(32 bytes)`. If secure randomness is unavailable, the
app throws; there is no fallback. KeyGen is FIPS 204 via `@noble/post-quantum@0.7.1`.

**At rest.** Only an **encrypted** record is ever persisted, in `localStorage` key `clanker.wallets.v1`.
- Format: scrypt (N=2^17, r=8, p=1, 32-byte key, UTF-8 password) → AES-256-GCM (random 16-byte salt, 12-byte
  IV, 128-bit tag). This is the same format as the CLI signer.
- `walletStore.upsert` throws if a record has no `encryptedSeed`, or has a `seed` or an `unencrypted` flag.
- The E2E test checks that neither the seed nor the secret key appears in `localStorage`, `sessionStorage` or
  cookies.

**In memory.** The decrypted seed and secret key live only in module-level variables in `src/lib/crypto/session.ts`.
- They are never put in React state, query caches, URLs or logs.
- Components receive only the public key hash and an unlocked flag.

**Lock.** Lock overwrites the seed and secret-key buffers with zeros. Lock happens:
- on the user's request (top-bar lock button, wallet page),
- after 10 minutes without signing,
- on `pagehide`.

JavaScript cannot guarantee that no other copy exists (engine internals, noble's temporaries), so this is best
effort.

**Never transmitted.** No backend, analytics, telemetry or error reporting exists. The Content-Security-Policy
`connect-src` allows only the configured RPCs, the bundler and wallet-connector domains. Only signed messages
leave the browser: signatures inside UserOperations and fee-update transactions.

**Passwords.** At least 12 characters, required in the create, re-encrypt and plaintext-import flows. Unlocking
runs scrypt with a progress bar, and a wrong password is reported as an AEAD authentication failure.

**Imports.**
- Encrypted backups are decrypted.
- The seed must re-derive the stored public key (integrity and complete degenerate-key check).
- The account is then validated against the chain: `factory.isAccount`, plus `account.publicKeyHash()` must equal
  `keccak256(pk)`.
- A plaintext CLI key file needs an explicit acknowledgement. It is re-encrypted immediately, and the plaintext
  is never stored.

## No recovery, no rotation

Users see this before key generation and must tick three acknowledgements. The backup is downloaded before the
wallet is saved. "Remove from browser" requires typing REMOVE.

## Pre-signing checks (defence in depth)

- The UserOperation hash is computed locally and must equal `EntryPoint.getUserOpHash` before signing.
- The returned bundler hash must equal the local hash.
- Trade and fee messages must be byte-identical to the hook's own `tradeAuthorizationMessage` /
  `feeUpdateMessage` views before signing.
- Every ML-DSA signature is verified locally against the public key before submission.
- EOA transactions are simulated with `eth_call` first, and reverts are decoded (hook errors are unwrapped from
  v4's `WrappedError`).
- Signature validity windows are short: UserOperations 15 minutes, trade authorizations 15 minutes, fee updates
  1–60 minutes (user-chosen).

## What the UI claims, and what it does not

Every fact carries a provenance badge:
- **On-chain**: read from contracts or logs in this session.
- **Derived**: computed locally from public inputs, for example the CREATE2 blob address.
- **Frontend-only**: known only to this browser, for example the local attempt log, the unlocked state, or the
  registry's reported source-verification status.

The UI never shows "secure" because a wallet is connected. The Security Center lists on-chain integrity checks
with pass/fail:
- verifier and Keccak-helper code hashes,
- factory, router and PositionManager wiring,
- each hook's operator key hash and key-blob code hash.

Honest limitations stated in the UI:
- The $10,000 threshold is **per swap**. Splitting a trade into several smaller swaps is not prevented.
- The oracle fails closed. If a feed is stale or invalid, every swap through a guarded pool needs an ML-DSA trade
  authorization, so EOAs cannot trade at all.
- Rejected signatures and failed simulations never reach the chain. The "failed attempts" list for those is this
  browser's local log only. On-chain failures (UserOperations with `success=false`) are listed separately.
- qUSD, qETH, QGTA and QGTB are **mock** tokens and are labeled MOCK.

## Residual risks

- A compromised browser, extension, OS or a malicious build of this app can exfiltrate an unlocked key or a
  password. Use a dedicated browser profile.
- `localStorage` holds the encrypted backup. Its security is the password's strength against offline scrypt
  attacks.
- The public Pimlico bundler can censor or delay operations (not forge them). The public RPCs can return stale
  data. On-chain authorization is unaffected, but the displayed state may lag.
- `@noble/post-quantum` is self-audited, not independently audited. It is validated against NIST ACVP vectors in
  `../signer/test`.
