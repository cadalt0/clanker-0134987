// Builds test/fixtures/acvp-mldsa44.json for the on-chain verifier test (test/MLDSAVerifier.t.sol)
// from the official NIST ACVP ML-DSA-44 vectors vendored in the pinned evm-ml-dsa-verifier commit.
//
// The on-chain verifier implements pure ML-DSA-44 with an EMPTY context. Expected on-chain verdict:
//   accept  <=> pure interface AND empty context AND NIST says the signature is valid
//   reject  otherwise (non-empty context, HashML-DSA, or NIST-invalid)
// Each case also records noble's verdict under the same empty-context rule, so the test checks the
// on-chain verifier and the independent signer agree case by case.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { fromHex } from '../src/message.mjs';

const LIB = new URL('../../lib/evm-ml-dsa-verifier/', import.meta.url);
const v = JSON.parse(readFileSync(new URL('tools/fixtures/acvp_data/mldsa44.json', LIB)));

const cases = [];
const add = (src, x, kind) => {
  const emptyCtx = !x.context;
  const nistValid = x.testPassed === undefined ? true : x.testPassed;
  const expect = kind === 'pure' && emptyCtx && nistValid;
  const nobleEmptyCtx = kind === 'pure' ? ml_dsa44.verify(fromHex(x.signature), fromHex(x.message), fromHex(x.pk)) : false;
  if (nobleEmptyCtx !== expect) throw new Error(`noble disagrees with expectation for ${src} ${x.tcId}`);
  cases.push({
    name: `${src}/${kind}/tc${x.tcId}${emptyCtx ? '' : '/ctx'}${x.reason ? '/' + x.reason.replace(/\s+/g, '_') : ''}`,
    pk: '0x' + x.pk, message: '0x' + x.message, signature: '0x' + x.signature, expect,
  });
};
for (const set of ['sigGen', 'tr1']) {
  for (const x of v[set].pure) add(set, x, 'pure');
  for (const x of v[set].preHash.slice(0, 8)) add(set, x, 'preHash');
}
for (const x of v.sigVer.pure) add('sigVer', x, 'pure');
for (const x of v.sigVer.preHash) add('sigVer', x, 'preHash');

const out = new URL('../../test/fixtures/acvp-mldsa44.json', import.meta.url);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, JSON.stringify({
  source: 'NIST ACVP ML-DSA-44 (sigGen-FIPS204, sigGen-FIPS204-tr1, sigVer-FIPS204) via evm-ml-dsa-verifier@cca262b tools/fixtures/acvp_data/mldsa44.json',
  rule: 'accept iff pure && empty context && NIST-valid',
  accepts: cases.filter((c) => c.expect).length,
  rejects: cases.filter((c) => !c.expect).length,
  cases,
}, null, 1) + '\n');
console.log(`wrote ${cases.length} cases: ${cases.filter((c) => c.expect).length} must-accept, ${cases.filter((c) => !c.expect).length} must-reject`);
