// ML-DSA-44 (NIST FIPS 204) primitives for the QuantumGuard signer.
//
// Implementation: @noble/post-quantum 0.7.1 (pinned). This is an implementation independent of the
// on-chain verifier (Fireblocks MLDSA44Verifier). noble is NOT independently audited (its README:
// self-audited at 0.6.1); it is validated in test/acvp.test.mjs against official NIST ACVP vectors.
//
// The on-chain verifier implements *pure* ML-DSA-44 with an EMPTY context string
// (M' = 0x00 || 0x00 || M). Every signature produced here therefore uses the pure interface with no
// context. Signing with a context or with HashML-DSA produces signatures the hook will reject.
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';

export const SEED_BYTES = 32;
export const PUBLIC_KEY_BYTES = 1312;
export const SIGNATURE_BYTES = 2420;

// FIPS 204 constants used by the public-key sanity check below.
const Q = 8380417;
const D = 13;
const GAMMA2 = (Q - 1) / 88; // 95232

/**
 * Minimum number of t1 coefficients (out of 1024) whose centred lift |(t1 << d) mod± q| must exceed
 * gamma2. MUST equal QuantumGuardHook.MIN_LARGE_T1_COEFFS.
 *
 * Rationale (docs/SECURITY.md §"Degenerate keys"): keys whose t1 is concentrated near 0 or 1023
 * are "degenerate" and admit key-free forgeries (evm-ml-dsa-verifier docs/SAFETY.md §3.1). An
 * honestly generated key has ~1000 large coefficients (each is large with probability 1000/1024).
 * 960 sits ~8 standard deviations below that mean, so honest keys essentially never fail, while
 * the upstream suggested floor (512) is far more permissive. This is a FLOOR, not a proof of
 * non-degeneracy; the complete check is re-deriving the key from its seed (see validatePublicKey).
 */
export const MIN_LARGE_T1_COEFFS = 960;

const toBytes = (x) => (x instanceof Uint8Array ? x : new Uint8Array(x));

export function keygenFromSeed(seed) {
  seed = toBytes(seed);
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`);
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  return { publicKey, secretKey };
}

export function randomSeed() {
  const s = new Uint8Array(SEED_BYTES);
  globalThis.crypto.getRandomValues(s);
  return s;
}

/**
 * Pure ML-DSA-44 signature with an empty context.
 * Default is FIPS 204 *hedged* signing (fresh randomness per signature). `deterministic: true`
 * selects the FIPS 204 deterministic variant (used only for reproducible test fixtures).
 */
export function signPure(message, secretKey, { deterministic = false } = {}) {
  const opts = deterministic ? { extraEntropy: false } : {};
  const sig = ml_dsa44.sign(toBytes(message), toBytes(secretKey), opts);
  if (sig.length !== SIGNATURE_BYTES) throw new Error('unexpected signature length');
  return sig;
}

export function verifyPure(signature, message, publicKey) {
  return ml_dsa44.verify(toBytes(signature), toBytes(message), toBytes(publicKey));
}

/** Test-only helpers to produce signatures the hook MUST reject. */
export function signWithContext(message, secretKey, context) {
  return ml_dsa44.sign(toBytes(message), toBytes(secretKey), { context: toBytes(context), extraEntropy: false });
}
export function signPrehashed(message, secretKey, hash) {
  return ml_dsa44.prehash(hash).sign(toBytes(message), toBytes(secretKey), { extraEntropy: false });
}

/** Decode the 1024 ten-bit t1 coefficients from a FIPS 204 public key (pkEncode: rho || SimpleBitPack(t1, 10)). */
export function decodeT1(publicKey) {
  publicKey = toBytes(publicKey);
  if (publicKey.length !== PUBLIC_KEY_BYTES) throw new Error(`public key must be ${PUBLIC_KEY_BYTES} bytes`);
  const out = new Array(1024);
  let k = 0;
  for (let off = 32; off < PUBLIC_KEY_BYTES; off += 5) {
    // 5 bytes -> 4 coefficients, little-endian bit order
    let v = 0n;
    for (let i = 4; i >= 0; i--) v = (v << 8n) | BigInt(publicKey[off + i]);
    for (let j = 0; j < 4; j++) out[k++] = Number((v >> BigInt(10 * j)) & 0x3ffn);
  }
  return out;
}

export function centredLift(v) {
  const t = (v * (1 << D)) % Q;
  return t > (Q - 1) / 2 ? t - Q : t;
}

export function countLargeT1(publicKey) {
  return decodeT1(publicKey).filter((v) => Math.abs(centredLift(v)) > GAMMA2).length;
}

/**
 * Public-key checks performed before a key is ever committed on-chain.
 *  - exact length (FIPS 204: other lengths SHALL be rejected)
 *  - degenerate-key floor (same rule the hook enforces in its constructor)
 *  - if the seed is available: re-derive the key from the seed and require byte equality. This is
 *    the only COMPLETE degeneracy criterion (evm-ml-dsa-verifier SAFETY.md §3.1(2)(ii)); it can
 *    only be run by the key holder because the seed is secret.
 */
export function validatePublicKey(publicKey, seed) {
  publicKey = toBytes(publicKey);
  const problems = [];
  if (publicKey.length !== PUBLIC_KEY_BYTES) problems.push(`length ${publicKey.length} != ${PUBLIC_KEY_BYTES}`);
  let large = null;
  if (publicKey.length === PUBLIC_KEY_BYTES) {
    large = countLargeT1(publicKey);
    if (large < MIN_LARGE_T1_COEFFS) problems.push(`degenerate-key floor: ${large} < ${MIN_LARGE_T1_COEFFS} large t1 coefficients`);
  }
  let seedRederived = null;
  if (seed) {
    const { publicKey: again } = keygenFromSeed(seed);
    seedRederived = again.length === publicKey.length && again.every((b, i) => b === publicKey[i]);
    if (!seedRederived) problems.push('public key does not re-derive from the seed');
  }
  return { ok: problems.length === 0, largeT1Coeffs: large, seedRederived, problems };
}
