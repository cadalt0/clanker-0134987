// Local key storage for the permanent ML-DSA-44 key.
//
// Only the 32-byte FIPS 204 KeyGen seed is stored (the secret key is re-derived on use). Keeping
// the seed is what allows the complete degenerate-key check (re-derive pk from seed).
//
// If QG_KEY_PASSPHRASE is set, the seed is encrypted with scrypt (N=2^17) + AES-256-GCM using Node's
// built-in crypto. Without a passphrase the file is written in plaintext and marked as such; that is
// acceptable only for disposable local/testnet keys.
//
// THERE IS NO RECOVERY: losing this file (or its passphrase) permanently loses control of the hook's
// fee administration. Copying it increases the risk of compromise. This trade-off is by design.
import { scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { keygenFromSeed, SEED_BYTES } from './mldsa.mjs';
import { toHex, fromHex, keccak256 } from './message.mjs';

const SCRYPT = { N: 1 << 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 };

export function saveKey(path, seed, { passphrase = process.env.QG_KEY_PASSPHRASE, force = false } = {}) {
  if (existsSync(path) && !force) throw new Error(`refusing to overwrite existing key file ${path}`);
  if (seed.length !== SEED_BYTES) throw new Error('bad seed length');
  const { publicKey } = keygenFromSeed(seed);
  const record = {
    version: 1,
    algorithm: 'ML-DSA-44 (FIPS 204), pure, empty context',
    implementation: '@noble/post-quantum 0.7.1',
    publicKey: toHex(publicKey),
    publicKeyHash: toHex(keccak256(publicKey)),
    createdAt: new Date().toISOString(),
  };
  if (passphrase) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = scryptSync(passphrase, salt, 32, SCRYPT);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([c.update(Buffer.from(seed)), c.final()]);
    record.encryptedSeed = {
      kdf: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
      salt: toHex(salt), cipher: 'aes-256-gcm', iv: toHex(iv), tag: toHex(c.getAuthTag()), ciphertext: toHex(ct),
    };
  } else {
    record.unencrypted = true;
    record.seed = toHex(seed);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: force ? 'w' : 'wx' });
  return record;
}

export function loadKey(path, { passphrase = process.env.QG_KEY_PASSPHRASE } = {}) {
  const record = JSON.parse(readFileSync(path, 'utf8'));
  let seed;
  if (record.encryptedSeed) {
    if (!passphrase) throw new Error('key file is encrypted: set QG_KEY_PASSPHRASE');
    const e = record.encryptedSeed;
    const key = scryptSync(passphrase, fromHex(e.salt), 32, { N: e.N, r: e.r, p: e.p, maxmem: SCRYPT.maxmem });
    const d = createDecipheriv('aes-256-gcm', key, fromHex(e.iv));
    d.setAuthTag(Buffer.from(fromHex(e.tag)));
    seed = new Uint8Array(Buffer.concat([d.update(Buffer.from(fromHex(e.ciphertext))), d.final()]));
  } else {
    seed = fromHex(record.seed);
  }
  const { publicKey, secretKey } = keygenFromSeed(seed);
  if (toHex(publicKey) !== record.publicKey) throw new Error('key file corrupted: seed does not re-derive the stored public key');
  return { seed, publicKey, secretKey, record };
}
