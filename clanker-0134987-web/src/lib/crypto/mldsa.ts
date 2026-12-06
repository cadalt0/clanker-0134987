// ML-DSA-44 (NIST FIPS 204) primitives — browser/TypeScript port of signer/src/mldsa.mjs.
// Same library and pin as the tested CLI signer: @noble/post-quantum 0.7.1. Pure ML-DSA with an EMPTY
// context (M' = 0x00 || 0x00 || M), which is what the on-chain Fireblocks MLDSA44Verifier implements.
// test/unit/signer-interop.test.ts cross-checks every function here against the original signer.
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';

export const SEED_BYTES = 32;
export const PUBLIC_KEY_BYTES = 1312;
export const SIGNATURE_BYTES = 2420;
const Q = 8380417;
const D = 13;
const GAMMA2 = (Q - 1) / 88;
/** Degenerate-key floor. MUST equal MLDSAKeyLib.MIN_LARGE_T1_COEFFS (enforced on-chain at account creation). */
export const MIN_LARGE_T1_COEFFS = 960;

export function keygenFromSeed(seed: Uint8Array) {
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`);
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  return { publicKey, secretKey };
}

/** 32 bytes from the platform CSPRNG (window.crypto / Node webcrypto). Throws if unavailable — never falls back. */
export function randomSeed(): Uint8Array {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('secure randomness (crypto.getRandomValues) is unavailable');
  const s = new Uint8Array(SEED_BYTES);
  c.getRandomValues(s);
  return s;
}

/** Hedged (randomised) FIPS 204 signing by default; `deterministic` only for reproducible fixtures. */
export function signPure(message: Uint8Array, secretKey: Uint8Array, opts: { deterministic?: boolean } = {}): Uint8Array {
  const sig = ml_dsa44.sign(message, secretKey, opts.deterministic ? { extraEntropy: false } : {});
  if (sig.length !== SIGNATURE_BYTES) throw new Error('unexpected signature length');
  return sig;
}

export function verifyPure(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  return ml_dsa44.verify(signature, message, publicKey);
}

export function decodeT1(publicKey: Uint8Array): number[] {
  if (publicKey.length !== PUBLIC_KEY_BYTES) throw new Error(`public key must be ${PUBLIC_KEY_BYTES} bytes`);
  const out: number[] = new Array(1024);
  let k = 0;
  for (let off = 32; off < PUBLIC_KEY_BYTES; off += 5) {
    let v = 0n;
    for (let i = 4; i >= 0; i--) v = (v << 8n) | BigInt(publicKey[off + i]);
    for (let j = 0; j < 4; j++) out[k++] = Number((v >> BigInt(10 * j)) & 0x3ffn);
  }
  return out;
}

const centredLift = (v: number) => {
  const t = (v * (1 << D)) % Q;
  return t > (Q - 1) / 2 ? t - Q : t;
};
export const countLargeT1 = (pk: Uint8Array) => decodeT1(pk).filter((v) => Math.abs(centredLift(v)) > GAMMA2).length;

export function validatePublicKey(publicKey: Uint8Array, seed?: Uint8Array) {
  const problems: string[] = [];
  if (publicKey.length !== PUBLIC_KEY_BYTES) problems.push(`length ${publicKey.length} != ${PUBLIC_KEY_BYTES}`);
  let large: number | null = null;
  if (publicKey.length === PUBLIC_KEY_BYTES) {
    large = countLargeT1(publicKey);
    if (large < MIN_LARGE_T1_COEFFS) problems.push(`degenerate-key floor: ${large} < ${MIN_LARGE_T1_COEFFS}`);
  }
  let seedRederived: boolean | null = null;
  if (seed) {
    const again = keygenFromSeed(seed).publicKey;
    seedRederived = again.length === publicKey.length && again.every((b, i) => b === publicKey[i]);
    if (!seedRederived) problems.push('public key does not re-derive from the seed');
  }
  return { ok: problems.length === 0, largeT1Coeffs: large, seedRederived, problems };
}
