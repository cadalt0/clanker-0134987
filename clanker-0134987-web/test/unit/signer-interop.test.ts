// The browser crypto modules MUST behave exactly like the tested CLI signer (../signer, used read-only here).
import { describe, it, expect } from 'vitest';
import * as ref from '../../../signer/src/mldsa.mjs';
import * as refMsg from '../../../signer/src/message.mjs';
import * as web from '@/lib/crypto/mldsa';
import * as msg from '@/lib/crypto/messages';
import { toHex } from '@/lib/crypto/bytes';

const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const hex32 = () => toHex(rnd(32));
const addr = () => toHex(rnd(20));

describe('ML-DSA-44 keygen / sign / verify interoperate with the CLI signer', () => {
  it('same seed -> identical keys (10 random seeds)', () => {
    for (let i = 0; i < 10; i++) {
      const seed = web.randomSeed();
      const a = web.keygenFromSeed(seed), b = ref.keygenFromSeed(seed);
      expect(toHex(a.publicKey)).toBe(toHex(b.publicKey));
      expect(toHex(a.secretKey)).toBe(toHex(b.secretKey));
    }
  });
  it('deterministic signatures are byte-identical; cross-verification both ways', () => {
    const seed = web.randomSeed();
    const k = web.keygenFromSeed(seed);
    const m = rnd(288);
    const s1 = web.signPure(m, k.secretKey, { deterministic: true });
    const s2 = ref.signPure(m, k.secretKey, { deterministic: true });
    expect(toHex(s1)).toBe(toHex(s2));
    const hedged = web.signPure(m, k.secretKey);
    expect(hedged.length).toBe(2420);
    expect(ref.verifyPure(hedged, m, k.publicKey)).toBe(true);
    expect(web.verifyPure(ref.signPure(m, k.secretKey), m, k.publicKey)).toBe(true);
    const bad = hedged.slice(); bad[1000] ^= 1;
    expect(web.verifyPure(bad, m, k.publicKey)).toBe(false);
  });
  it('degenerate-key checks match (count, validate, seed re-derivation)', () => {
    const seed = web.randomSeed();
    const { publicKey } = web.keygenFromSeed(seed);
    expect(web.countLargeT1(publicKey)).toBe(ref.countLargeT1(publicKey));
    expect(web.MIN_LARGE_T1_COEFFS).toBe(ref.MIN_LARGE_T1_COEFFS);
    expect(web.validatePublicKey(publicKey, seed).ok).toBe(true);
    const degenerate = publicKey.slice(); degenerate.fill(0, 32);
    expect(web.validatePublicKey(degenerate).ok).toBe(false);
    expect(ref.validatePublicKey(degenerate).ok).toBe(false);
    expect(web.validatePublicKey(publicKey, web.randomSeed()).seedRederived).toBe(false);
  });
});

describe('message encoders are byte-identical to the CLI signer', () => {
  it('domain tags', () => {
    expect(toHex(msg.DOMAIN_TAG)).toBe(refMsg.toHex(refMsg.DOMAIN_TAG));
    expect(toHex(msg.USEROP_DOMAIN_TAG)).toBe(refMsg.toHex(refMsg.USEROP_DOMAIN_TAG));
    expect(toHex(msg.ERC1271_DOMAIN_TAG)).toBe(refMsg.toHex(refMsg.ERC1271_DOMAIN_TAG));
    expect(toHex(msg.TRADE_DOMAIN_TAG)).toBe(refMsg.toHex(refMsg.TRADE_DOMAIN_TAG));
  });
  it('fee update (288 bytes)', () => {
    const f = { chainId: 84532, hook: addr(), poolId: hex32(), publicKeyHash: hex32(), fee: 4321, nonce: 7, deadline: 1_900_000_000 };
    const a = msg.feeUpdateMessage(f);
    expect(a.length).toBe(288);
    expect(toHex(a)).toBe(refMsg.toHex(refMsg.feeUpdateMessage(f)));
  });
  it('userOp message + packed signature', () => {
    const f = { userOpHash: hex32(), validUntil: 1_900_000_000, validAfter: 12 };
    expect(toHex(msg.userOpMessage(f))).toBe(refMsg.toHex(refMsg.userOpMessage(f)));
    const sig = rnd(2420);
    expect(toHex(msg.packUserOpSignature(f, sig))).toBe(refMsg.toHex(refMsg.packUserOpSignature(f, sig)));
    expect(() => msg.userOpMessage({ ...f, validUntil: 2n ** 48n })).toThrow();
  });
  it('ERC-1271 message', () => {
    const f = { chainId: 84532, account: addr(), hash: hex32() };
    expect(toHex(msg.erc1271Message(f))).toBe(refMsg.toHex(refMsg.erc1271Message(f)));
  });
  it('trade authorization (480 bytes), both directions', () => {
    for (const zeroForOne of [true, false]) for (const exactInput of [true, false]) {
      const f = {
        chainId: 84532, hook: addr(), router: addr(), account: addr(), poolId: hex32(), currencyIn: addr(), currencyOut: addr(),
        zeroForOne, exactInput, amountIn: 10n ** 24n + 5n, limit: 123456789n, recipient: addr(), nonce: 3, deadline: 1_900_000_000,
      };
      const a = msg.tradeMessage(f);
      expect(a.length).toBe(480);
      expect(toHex(a)).toBe(refMsg.toHex(refMsg.tradeMessage(f)));
    }
  });
});
