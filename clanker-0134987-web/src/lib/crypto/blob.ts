// Browser port of lib/evm-ml-dsa-verifier/prepare/prepare.py (+ the parts of mldsa_min.py it uses).
// Builds the 20,545-byte public-key blob that MLDSA44Verifier reads with EXTCODECOPY:
//   [0]          0x00                 (EIP-3541 guard)
//   [1..65)      tr    = SHAKE256(pk, 64)
//   [65..4161)   t1hat = NTT(2^d * t1)          4 polys x 32 words
//   [4161..)     Ahat  = ExpandA(rho)            16 polys row-major (i*4+j) x 32 words
// Word packing: word w holds coefficients 8w..8w+7, coefficient (8w+s) at bit offset 32*s, serialised big-endian.
// test/unit/blob.test.ts requires byte equality with prepare.py and with the code of the blobs deployed on Base Sepolia.
import { shake128, shake256 } from '@noble/hashes/sha3.js';
import { PUBLIC_KEY_BYTES } from './mldsa';

export const BLOB_BYTES = 20545;
const Q = 8380417;
const N = 256;
const D = 13;
const ZETA = 1753;

function powMod(b: number, e: number): number {
  let r = 1n, x = BigInt(b), k = e;
  const q = BigInt(Q);
  while (k > 0) { if (k & 1) r = (r * x) % q; x = (x * x) % q; k >>= 1; }
  return Number(r);
}
const brv8 = (i: number) => { let r = 0; for (let b = 0; b < 8; b++) r |= ((i >> b) & 1) << (7 - b); return r; };
const ZETAS = Array.from({ length: 256 }, (_, i) => powMod(ZETA, brv8(i)));

// (a*b) mod Q for a,b < Q: product < 2^46, exact in IEEE doubles (< 2^53).
const mulMod = (a: number, b: number) => (a * b) % Q;

/** FIPS 204 Algorithm 41 (NTT), standard coefficient order. */
function ntt(a: number[]): number[] {
  const w = a.slice();
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const z = ZETAS[++m];
      for (let j = start; j < start + len; j++) {
        const t = mulMod(z, w[j + len]);
        w[j + len] = (w[j] - t + Q) % Q;
        w[j] = (w[j] + t) % Q;
      }
    }
  }
  return w;
}

/** FIPS 204 Algorithm 30 (RejNTTPoly); XOF output is extended exactly as prepare.py does. */
function rejNttPoly(seed: Uint8Array): number[] {
  let want = 3 * N + 96;
  for (;;) {
    const buf = shake128(seed, { dkLen: want });
    const out: number[] = [];
    for (let i = 0; i + 3 <= buf.length && out.length < N; i += 3) {
      const v = buf[i] | (buf[i + 1] << 8) | ((buf[i + 2] & 0x7f) << 16);
      if (v < Q) out.push(v);
    }
    if (out.length === N) return out;
    want *= 2;
  }
}

function compact32(coeffs: number[], out: Uint8Array, at: number) {
  for (let w = 0; w < 32; w++) {
    for (let s = 0; s < 8; s++) {
      const c = coeffs[8 * w + s] >>> 0;
      const p = at + 32 * w + (28 - 4 * s); // big-endian word: field s occupies bytes [28-4s, 32-4s)
      out[p] = (c >>> 24) & 0xff; out[p + 1] = (c >>> 16) & 0xff; out[p + 2] = (c >>> 8) & 0xff; out[p + 3] = c & 0xff;
    }
  }
}

export function buildPkBlob(pk: Uint8Array): Uint8Array {
  if (pk.length !== PUBLIC_KEY_BYTES) throw new Error(`ML-DSA-44 pk must be ${PUBLIC_KEY_BYTES} bytes, got ${pk.length}`);
  const rho = pk.subarray(0, 32);
  const t1: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const chunk = pk.subarray(32 + 320 * i, 32 + 320 * (i + 1));
    const row: number[] = new Array(N);
    for (let k = 0; k < N; k++) {
      const bit = 10 * k, byte = bit >> 3, sh = bit & 7;
      const v = chunk[byte] | (chunk[byte + 1] << 8) | ((byte + 2 < chunk.length ? chunk[byte + 2] : 0) << 16);
      row[k] = (v >> sh) & 0x3ff;
    }
    t1.push(row);
  }
  const blob = new Uint8Array(BLOB_BYTES);
  blob[0] = 0;
  blob.set(shake256(pk, { dkLen: 64 }), 1);
  let off = 65;
  for (let i = 0; i < 4; i++) {
    compact32(ntt(t1[i].map((c) => (c * (1 << D)) % Q)), blob, off);
    off += 1024;
  }
  const seed = new Uint8Array(34);
  seed.set(rho, 0);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      seed[32] = j; seed[33] = i; // A_hat[i][j] = RejNTTPoly(rho || j || i)
      compact32(rejNttPoly(seed), blob, off);
      off += 1024;
    }
  }
  if (off !== BLOB_BYTES) throw new Error('blob layout error');
  return blob;
}

/** Initcode that deploys `blob` verbatim as runtime code (same wrapper the deployment scripts use). */
export function blobInitCode(blob: Uint8Array): Uint8Array {
  const len = blob.length;
  const head = new Uint8Array([0x61, (len >> 8) & 0xff, len & 0xff, 0x80, 0x60, 0x0c, 0x60, 0x00, 0x39, 0x60, 0x00, 0xf3]);
  const out = new Uint8Array(head.length + len);
  out.set(head, 0);
  out.set(blob, head.length);
  return out;
}
