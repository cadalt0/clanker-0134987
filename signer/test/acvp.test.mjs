// Validates the independent signer (@noble/post-quantum 0.7.1) against official NIST ACVP vectors
// for ML-DSA-44, as vendored (with sha256 provenance) in the pinned evm-ml-dsa-verifier commit:
//   formal/acvp/data/mldsa_keygen.json        (ML-DSA-keyGen-FIPS204)
//   tools/fixtures/acvp_data/mldsa44.json      (ML-DSA-sigGen-FIPS204, sigGen-FIPS204-tr1, sigVer-FIPS204)
// The sigGen projections carry no secret keys / rnd, so they are checked as must-verify vectors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { sha224, sha256, sha384, sha512, sha512_224, sha512_256 } from '@noble/hashes/sha2.js';
import { sha3_224, sha3_256, sha3_384, sha3_512, shake128_32, shake256_64 } from '@noble/hashes/sha3.js';
import { fromHex, toHex } from '../src/message.mjs';

const LIB = new URL('../../lib/evm-ml-dsa-verifier/', import.meta.url);
const keygen = JSON.parse(readFileSync(new URL('formal/acvp/data/mldsa_keygen.json', LIB)));
const sig = JSON.parse(readFileSync(new URL('tools/fixtures/acvp_data/mldsa44.json', LIB)));
const H = {
  'SHA2-224': sha224, 'SHA2-256': sha256, 'SHA2-384': sha384, 'SHA2-512': sha512,
  'SHA2-512/224': sha512_224, 'SHA2-512/256': sha512_256,
  'SHA3-224': sha3_224, 'SHA3-256': sha3_256, 'SHA3-384': sha3_384, 'SHA3-512': sha3_512,
  'SHAKE-128': shake128_32, 'SHAKE-256': shake256_64,
};
const ctxOf = (v) => (v.context ? fromHex(v.context) : new Uint8Array());
// noble refuses pre-hashes below the parameter set's 128-bit strength (SHA2-224, SHA2-512/224,
// SHA3-224) as a library policy. HashML-DSA is never used by the hook; these vectors are counted
// and reported as skipped-by-policy rather than silently dropped.
const POLICY_REFUSED = new Set(['SHA2-224', 'SHA2-512/224', 'SHA3-224']);
const skipped = [];

test('ACVP keyGen: seed -> (pk, sk) exact for all ML-DSA-44 vectors', () => {
  const group = keygen.testGroups.find((g) => g.parameterSet === 'ML-DSA-44');
  assert.equal(group.tests.length, 25);
  for (const t of group.tests) {
    const { publicKey, secretKey } = ml_dsa44.keygen(fromHex(t.seed));
    assert.equal(toHex(publicKey).toLowerCase(), '0x' + t.pk.toLowerCase(), `tcId ${t.tcId} pk`);
    assert.equal(toHex(secretKey).toLowerCase(), '0x' + t.sk.toLowerCase(), `tcId ${t.tcId} sk`);
  }
});

for (const set of ['sigGen', 'tr1']) {
  test(`ACVP ${set} pure: every expected signature verifies (with its context)`, () => {
    for (const v of sig[set].pure) {
      assert.ok(ml_dsa44.verify(fromHex(v.signature), fromHex(v.message), fromHex(v.pk), { context: ctxOf(v) }), `tcId ${v.tcId}`);
    }
  });
  test(`ACVP ${set} preHash (HashML-DSA): every expected signature verifies`, () => {
    for (const v of sig[set].preHash) {
      if (POLICY_REFUSED.has(v.hashAlg)) { skipped.push(`${set}:${v.tcId}:${v.hashAlg}`); continue; }
      const h = H[v.hashAlg];
      assert.ok(h, `unmapped hash ${v.hashAlg}`);
      assert.ok(ml_dsa44.prehash(h).verify(fromHex(v.signature), fromHex(v.message), fromHex(v.pk), { context: ctxOf(v) }), `tcId ${v.tcId} ${v.hashAlg}`);
    }
  });
}

test('ACVP sigVer pure: noble verdict equals NIST testPassed for every case', () => {
  for (const v of sig.sigVer.pure) {
    const got = ml_dsa44.verify(fromHex(v.signature), fromHex(v.message), fromHex(v.pk), { context: ctxOf(v) });
    assert.equal(got, v.testPassed, `tcId ${v.tcId} (${v.reason})`);
  }
});

test('ACVP sigVer preHash: noble verdict equals NIST testPassed for every case', () => {
  for (const v of sig.sigVer.preHash) {
    if (POLICY_REFUSED.has(v.hashAlg)) { skipped.push(`sigVer:${v.tcId}:${v.hashAlg}`); continue; }
    const got = ml_dsa44.prehash(H[v.hashAlg]).verify(fromHex(v.signature), fromHex(v.message), fromHex(v.pk), { context: ctxOf(v) });
    assert.equal(got, v.testPassed, `tcId ${v.tcId} (${v.reason})`);
  }
});

test('report HashML-DSA vectors skipped by noble policy', (t) => {
  t.diagnostic(`skipped (noble refuses <128-bit pre-hash for ML-DSA-44): ${skipped.length} -> ${skipped.join(', ')}`);
});
