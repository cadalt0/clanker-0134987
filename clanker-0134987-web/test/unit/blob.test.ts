// The TypeScript blob builder MUST equal prepare.py byte for byte, and must reproduce the code of the blobs
// already deployed on Base Sepolia (codehashes recorded in the deployment registries).
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPkBlob, blobInitCode, BLOB_BYTES } from '@/lib/crypto/blob';
import { keygenFromSeed, randomSeed } from '@/lib/crypto/mldsa';
import { fromHex, keccakHex, toHex } from '@/lib/crypto/bytes';
import { DEPLOYMENTS } from '@/config/deployments.generated';

const REPO = join(__dirname, '../../..');
const PREPARE = join(REPO, 'lib/evm-ml-dsa-verifier/prepare/prepare.py');
const prepare = (pk: Uint8Array) => fromHex(execFileSync('python3', ['-I', PREPARE], { input: toHex(pk).slice(2), maxBuffer: 1 << 20 }).toString().trim());
const repoJson = (p: string) => JSON.parse(readFileSync(join(REPO, p), 'utf8'));

describe('pk blob (browser port of prepare.py)', () => {
  it('equals prepare.py for 5 random keys', () => {
    for (let i = 0; i < 5; i++) {
      const { publicKey } = keygenFromSeed(randomSeed());
      const a = buildPkBlob(publicKey);
      expect(a.length).toBe(BLOB_BYTES);
      expect(toHex(a)).toBe(toHex(prepare(publicKey)));
    }
  });
  it('reproduces the deployed fee-admin key blob codehash', () => {
    const pk = fromHex(readFileSync(join(REPO, 'deployments/base-sepolia-mldsa-public-key.hex'), 'utf8').trim());
    expect(keccakHex(pk)).toBe(DEPLOYMENTS.core.feeAdminPublicKeyHash.toLowerCase());
    expect(keccakHex(buildPkBlob(pk))).toBe(DEPLOYMENTS.core.feeAdminKeyBlobCodehash.toLowerCase());
  });
  it('reproduces the deployed reference smart-wallet blob codehash', () => {
    const pk = fromHex(readFileSync(join(REPO, 'deployments/base-sepolia-wallet-public-key.hex'), 'utf8').trim());
    const w = repoJson('deployments/base-sepolia-wallet.json').wallets[0];
    expect(keccakHex(pk)).toBe(w.publicKeyHash.toLowerCase());
    expect(keccakHex(buildPkBlob(pk))).toBe(w.publicKeyBlobCodehash.toLowerCase());
  });
  it('initcode wrapper matches the deployment scripts (0x61 LLLL 80600c6000396000f3)', () => {
    const blob = buildPkBlob(keygenFromSeed(randomSeed()).publicKey);
    expect(toHex(blobInitCode(blob).slice(0, 12))).toBe('0x615041' + '80600c6000396000f3');
  });
  it('rejects wrong-length keys', () => {
    expect(() => buildPkBlob(new Uint8Array(1311))).toThrow();
  });
});
