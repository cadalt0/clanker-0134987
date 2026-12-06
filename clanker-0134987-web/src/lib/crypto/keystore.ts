// Encrypted ML-DSA-44 key backup — browser implementation of the signer/src/keystore.mjs format.
//
// Only the 32-byte FIPS 204 KeyGen seed is stored; the secret key is re-derived on unlock and the result is
// required to re-derive the stored public key (integrity + complete degenerate-key check).
// Encryption: scrypt (N=2^17, r=8, p=1, 32-byte key; UTF-8 password) + AES-256-GCM (12-byte IV, 16-byte tag stored
// separately), byte-compatible with the CLI keystore in both directions (test/unit/keystore.test.ts).
// The web app adds an optional `wallet` section (account / blob / chain) — ignored by the CLI.
//
// NEVER produces an unencrypted record. A plaintext CLI record (`unencrypted: true`) can be imported only after an
// explicit user confirmation and is immediately re-encrypted; it is never stored.
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { fromHex, keccakHex, toHex, wipe, type Hex } from './bytes';
import { keygenFromSeed, SEED_BYTES, validatePublicKey } from './mldsa';

export const SCRYPT_PARAMS = { N: 1 << 17, r: 8, p: 1 } as const;
const MAXMEM = 512 * 1024 * 1024;
export const MIN_PASSWORD_LENGTH = 12;

export interface EncryptedSeed {
  kdf: 'scrypt'; N: number; r: number; p: number; salt: Hex; cipher: 'aes-256-gcm'; iv: Hex; tag: Hex; ciphertext: Hex;
}
export interface WalletBinding { chainId: number; account: Hex; pkBlob: Hex; factory: Hex }
export interface KeyRecord {
  version: 1;
  algorithm: string;
  implementation: string;
  publicKey: Hex;
  publicKeyHash: Hex;
  createdAt: string;
  encryptedSeed?: EncryptedSeed;
  unencrypted?: true;
  seed?: Hex;
  wallet?: WalletBinding;
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto (crypto.subtle) is unavailable — use a secure (https or localhost) context');
  return s;
}
const rand = (n: number) => { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b; };

async function deriveKey(password: string, salt: Uint8Array, p: { N: number; r: number; p: number }, onProgress?: (f: number) => void) {
  if (p.N > 1 << 20 || p.r > 32 || p.p > 16) throw new Error('refusing excessive scrypt parameters');
  const pw = utf8ToBytes(password);
  try {
    return await scryptAsync(pw, salt, { N: p.N, r: p.r, p: p.p, dkLen: 32, maxmem: MAXMEM, onProgress });
  } finally {
    wipe(pw);
  }
}

export async function encryptSeed(seed: Uint8Array, password: string, opts: { wallet?: WalletBinding; onProgress?: (f: number) => void; createdAt?: string } = {}): Promise<KeyRecord> {
  if (seed.length !== SEED_BYTES) throw new Error('bad seed length');
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  const { publicKey, secretKey } = keygenFromSeed(seed);
  wipe(secretKey);
  const salt = rand(16), iv = rand(12);
  const key = await deriveKey(password, salt, SCRYPT_PARAMS, opts.onProgress);
  const ck = await subtle().importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt']);
  wipe(key);
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource, tagLength: 128 }, ck, seed as BufferSource));
  const ct = sealed.slice(0, sealed.length - 16), tag = sealed.slice(sealed.length - 16);
  return {
    version: 1,
    algorithm: 'ML-DSA-44 (FIPS 204), pure, empty context',
    implementation: '@noble/post-quantum 0.7.1',
    publicKey: toHex(publicKey),
    publicKeyHash: keccakHex(publicKey),
    createdAt: opts.createdAt ?? new Date().toISOString(),
    encryptedSeed: { kdf: 'scrypt', ...SCRYPT_PARAMS, salt: toHex(salt), cipher: 'aes-256-gcm', iv: toHex(iv), tag: toHex(tag), ciphertext: toHex(ct) },
    ...(opts.wallet ? { wallet: opts.wallet } : {}),
  };
}

export class WrongPasswordError extends Error { constructor() { super('wrong password or corrupted backup (authentication failed)'); } }

export function parseRecord(text: string): KeyRecord {
  let r: KeyRecord;
  try { r = JSON.parse(text); } catch { throw new Error('backup is not valid JSON'); }
  if (r?.version !== 1 || typeof r.publicKey !== 'string' || typeof r.publicKeyHash !== 'string') throw new Error('not a clanker-0134987 ML-DSA-44 key backup (version 1)');
  if (!/ML-DSA-44/.test(r.algorithm ?? '')) throw new Error(`unsupported algorithm: ${r.algorithm}`);
  const pk = fromHex(r.publicKey);
  if (pk.length !== 1312) throw new Error('backup public key is not 1312 bytes');
  if (keccakHex(pk) !== r.publicKeyHash.toLowerCase()) throw new Error('backup publicKeyHash does not match its public key');
  if (r.encryptedSeed) {
    const e = r.encryptedSeed;
    if (e.kdf !== 'scrypt' || e.cipher !== 'aes-256-gcm') throw new Error('unsupported backup encryption');
  } else if (!r.unencrypted) throw new Error('backup has neither an encrypted seed nor an explicit plaintext marker');
  return r;
}

/** Decrypt and fully validate. Returns the seed; caller owns it and must wipe() it. */
export async function decryptSeed(r: KeyRecord, password: string | null, onProgress?: (f: number) => void): Promise<Uint8Array> {
  let seed: Uint8Array;
  if (r.encryptedSeed) {
    if (!password) throw new Error('this backup is encrypted: password required');
    const e = r.encryptedSeed;
    const key = await deriveKey(password, fromHex(e.salt), e, onProgress);
    const ck = await subtle().importKey('raw', key as BufferSource, 'AES-GCM', false, ['decrypt']);
    wipe(key);
    const ct = fromHex(e.ciphertext), tag = fromHex(e.tag);
    const sealed = new Uint8Array(ct.length + tag.length);
    sealed.set(ct); sealed.set(tag, ct.length);
    try {
      seed = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromHex(e.iv) as BufferSource, tagLength: 128 }, ck, sealed as BufferSource));
    } catch {
      throw new WrongPasswordError();
    }
  } else {
    seed = fromHex(r.seed ?? '');
  }
  if (seed.length !== SEED_BYTES) { wipe(seed); throw new Error('decrypted seed has the wrong length'); }
  const v = validatePublicKey(fromHex(r.publicKey), seed);
  if (!v.ok) { wipe(seed); throw new Error(`backup failed validation: ${v.problems.join('; ')}`); }
  return seed;
}
