import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  keygenFromSeed, signPure, verifyPure, validatePublicKey, countLargeT1, MIN_LARGE_T1_COEFFS, PUBLIC_KEY_BYTES,
} from '../src/mldsa.mjs';
import { feeUpdateMessage, MESSAGE_BYTES, toHex, keccak256 } from '../src/message.mjs';
import { prepareBlob, BLOB_BYTES } from '../src/blob.mjs';

const seed = new Uint8Array(32).fill(7);

test('pure, empty-context signatures verify; hedged signatures differ, deterministic repeat', () => {
  const { publicKey, secretKey } = keygenFromSeed(seed);
  const m = new TextEncoder().encode('clanker');
  const a = signPure(m, secretKey), b = signPure(m, secretKey);
  assert.ok(verifyPure(a, m, publicKey) && verifyPure(b, m, publicKey));
  assert.notEqual(toHex(a), toHex(b));
  assert.equal(toHex(signPure(m, secretKey, { deterministic: true })), toHex(signPure(m, secretKey, { deterministic: true })));
});

test('degenerate-key floor: honest keys pass; t1 = 0 and t1 = 1023 keys fail', () => {
  for (let i = 0; i < 20; i++) {
    const s = new Uint8Array(32); s[0] = i; s[31] = 0xa5;
    const { publicKey } = keygenFromSeed(s);
    const v = validatePublicKey(publicKey, s);
    assert.ok(v.ok, v.problems.join(';'));
    assert.ok(v.largeT1Coeffs >= MIN_LARGE_T1_COEFFS);
  }
  const zero = new Uint8Array(PUBLIC_KEY_BYTES); // rho = 0, t1 = 0 everywhere
  assert.equal(countLargeT1(zero), 0);
  const max = new Uint8Array(PUBLIC_KEY_BYTES).fill(0xff); // t1 = 1023 everywhere
  assert.equal(countLargeT1(max), 0);
  assert.equal(validatePublicKey(zero).ok, false);
  assert.equal(validatePublicKey(max).ok, false);
});

test('seed re-derivation check catches a public key that does not belong to the seed', () => {
  const { publicKey } = keygenFromSeed(seed);
  const other = new Uint8Array(32).fill(9);
  assert.equal(validatePublicKey(publicKey, other).seedRederived, false);
});

test('fee message is 288 bytes, fixed layout, and binds every field', () => {
  const base = {
    chainId: 31337, hook: '0x' + '11'.repeat(20), poolId: '0x' + '22'.repeat(32),
    publicKeyHash: '0x' + '33'.repeat(32), fee: 3000, nonce: 0, deadline: 1_900_000_000,
  };
  const m = feeUpdateMessage(base);
  assert.equal(m.length, MESSAGE_BYTES);
  for (const [k, v] of Object.entries({ chainId: 1, hook: '0x' + '12'.repeat(20), poolId: '0x' + '23'.repeat(32), publicKeyHash: '0x' + '34'.repeat(32), fee: 3001, nonce: 1, deadline: 1 })) {
    assert.notEqual(toHex(feeUpdateMessage({ ...base, [k]: v })), toHex(m), `field ${k} not bound`);
  }
  assert.throws(() => feeUpdateMessage({ ...base, fee: 1_000_001 }));
});

test('prepare.py blob: 20,545 bytes, 0x00 prefix, deterministic', () => {
  const { publicKey } = keygenFromSeed(seed);
  const a = prepareBlob(publicKey), b = prepareBlob(publicKey);
  assert.equal(a.length, BLOB_BYTES);
  assert.equal(a[0], 0);
  assert.equal(toHex(keccak256(a)), toHex(keccak256(b)));
});

import { userOpMessage, packUserOpSignature, erc1271Message, tradeMessage } from '../src/message.mjs';

test('ERC-4337 UserOperation message and packed signature layout', () => {
  const m = userOpMessage({ userOpHash: '0x' + 'ab'.repeat(32), validUntil: 0x0102030405, validAfter: 7 });
  assert.equal(m.length, 128);
  const packed = packUserOpSignature({ validUntil: 0x0102030405, validAfter: 7 }, new Uint8Array(2420).fill(9));
  assert.equal(packed.length, 2432);
  assert.equal(toHex(packed.slice(0, 12)), '0x' + '000102030405' + '000000000007');
  assert.equal(packed[12], 9);
  assert.throws(() => userOpMessage({ userOpHash: '0x' + 'ab'.repeat(32), validUntil: 2n ** 48n, validAfter: 0 }));
});

test('ERC-1271 message binds chain, account and hash', () => {
  const base = { chainId: 31337, account: '0x' + '11'.repeat(20), hash: '0x' + '22'.repeat(32) };
  const m = erc1271Message(base);
  assert.equal(m.length, 128);
  for (const [k, v] of Object.entries({ chainId: 1, account: '0x' + '12'.repeat(20), hash: '0x' + '23'.repeat(32) })) {
    assert.notEqual(toHex(erc1271Message({ ...base, [k]: v })), toHex(m), k);
  }
});

test('trade authorisation message is 480 bytes and binds every field', () => {
  const a = (b) => '0x' + b.repeat(20);
  const base = {
    chainId: 31337, hook: a('01'), router: a('02'), account: a('03'), poolId: '0x' + '04'.repeat(32),
    currencyIn: a('05'), currencyOut: a('06'), zeroForOne: true, exactInput: true, amountIn: 15000e6,
    limit: 1, recipient: a('07'), nonce: 0, deadline: 1_900_000_000,
  };
  const m = tradeMessage(base);
  assert.equal(m.length, 480);
  const changes = {
    chainId: 84532, hook: a('11'), router: a('12'), account: a('13'), poolId: '0x' + '14'.repeat(32),
    currencyIn: a('15'), currencyOut: a('16'), zeroForOne: false, exactInput: false, amountIn: 15001e6,
    limit: 2, recipient: a('17'), nonce: 1, deadline: 1,
  };
  for (const [k, v] of Object.entries(changes)) assert.notEqual(toHex(tradeMessage({ ...base, [k]: v })), toHex(m), `field ${k} not bound`);
});
