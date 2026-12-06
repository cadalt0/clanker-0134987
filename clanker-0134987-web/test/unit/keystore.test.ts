// Encrypted backups produced in the browser must open with the CLI signer and vice versa.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveKey, loadKey } from '../../../signer/src/keystore.mjs';
import { encryptSeed, decryptSeed, parseRecord, WrongPasswordError } from '@/lib/crypto/keystore';
import { randomSeed, keygenFromSeed } from '@/lib/crypto/mldsa';
import { toHex } from '@/lib/crypto/bytes';

const PW = 'correct horse battery staple';

describe('keystore interop (scrypt N=2^17 + AES-256-GCM)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clanker-ks-'));
  it('browser backup -> CLI loadKey', async () => {
    const seed = randomSeed();
    const rec = await encryptSeed(seed.slice(), PW);
    expect(rec.encryptedSeed!.N).toBe(1 << 17);
    expect(JSON.stringify(rec)).not.toContain(toHex(seed).slice(2));
    const p = join(dir, 'web.json');
    writeFileSync(p, JSON.stringify(rec));
    const k = loadKey(p, { passphrase: PW });
    expect(toHex(k.seed)).toBe(toHex(seed));
    expect(toHex(k.publicKey)).toBe(rec.publicKey);
  });
  it('CLI saveKey -> browser decrypt', async () => {
    const seed = randomSeed();
    const p = join(dir, 'cli.json');
    saveKey(p, seed, { passphrase: PW });
    const rec = parseRecord(readFileSync(p, 'utf8'));
    const out = await decryptSeed(rec, PW);
    expect(toHex(out)).toBe(toHex(seed));
    expect(toHex(keygenFromSeed(out).publicKey)).toBe(rec.publicKey);
  });
  it('wrong password / tampered ciphertext / swapped public key are rejected', async () => {
    const rec = await encryptSeed(randomSeed(), PW);
    await expect(decryptSeed(rec, PW + 'x')).rejects.toBeInstanceOf(WrongPasswordError);
    const t = structuredClone(rec); t.encryptedSeed!.ciphertext = (t.encryptedSeed!.ciphertext.slice(0, -2) + (t.encryptedSeed!.ciphertext.endsWith('00') ? '01' : '00')) as `0x${string}`;
    await expect(decryptSeed(t, PW)).rejects.toBeInstanceOf(WrongPasswordError);
    const other = await encryptSeed(randomSeed(), PW);
    const swapped = { ...rec, publicKey: other.publicKey, publicKeyHash: other.publicKeyHash };
    await expect(decryptSeed(swapped, PW)).rejects.toThrow(/re-derive/);
    expect(() => parseRecord(JSON.stringify({ ...rec, publicKeyHash: other.publicKeyHash }))).toThrow(/does not match/);
  });
  it('refuses short passwords', async () => {
    await expect(encryptSeed(randomSeed(), 'short')).rejects.toThrow(/at least/);
  });
  it('cleanup', () => rmSync(dir, { recursive: true, force: true }));
});
