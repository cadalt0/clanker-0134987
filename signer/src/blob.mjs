// Prepared public-key blob for the Fireblocks MLDSA44Verifier.
//
// The verifier does not read the 1312-byte FIPS 204 key directly; it reads a 20,545-byte
// "prepared" blob deployed as contract code (0x00 || tr || NTT(t1·2^d) || ExpandA(rho)).
// We do not reimplement that transform: we run the upstream tool
// lib/evm-ml-dsa-verifier/prepare/prepare.py (Python stdlib only, deterministic) at the pinned commit.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fromHex, toHex, keccak256 } from './message.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const PREPARE_PY = resolve(here, '../../lib/evm-ml-dsa-verifier/prepare/prepare.py');
export const BLOB_BYTES = 20545;

export function prepareBlob(publicKey) {
  const out = execFileSync('python3', ['-I', PREPARE_PY], {
    input: Buffer.from(toHex(publicKey).slice(2)),
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    maxBuffer: 1 << 20,
  });
  const blob = fromHex(out.toString().trim());
  if (blob.length !== BLOB_BYTES || blob[0] !== 0) throw new Error('prepare.py produced an unexpected blob');
  return blob;
}

/** keccak256 of the blob = the EXTCODEHASH the deployed blob contract must have. */
export const blobCodehash = (blob) => toHex(keccak256(blob));
