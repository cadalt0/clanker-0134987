#!/usr/bin/env node
// QuantumGuard ML-DSA-44 signer CLI. Runs entirely locally; it never contacts a network and never
// prints secret material. See README.md ("Signer") for usage.
//
// Production-style commands (use a key file):
//   keygen   --out <file> [--force]
//   info     --key <file> [--write-pk <file>] [--write-blob <file>]
//   sign-fee --key <file> --chain-id <n> --hook <addr> --pool-id <bytes32> --fee <n> --nonce <n> --deadline <unix>
//   message  --chain-id <n> --hook <addr> --pool-id <bytes32> --pk-hash <bytes32> --fee <n> --nonce <n> --deadline <unix>
//
// Test-only commands (Foundry ffi). They take a DISPOSABLE seed on the command line and refuse to
// run unless --insecure-test-seed is used, so they cannot be confused with real key handling:
//   test-pk       --insecure-test-seed <hex32>
//   test-sign     --insecure-test-seed <hex32> --msg <hex> [--mode hedged|deterministic|context:<hex>|prehash:sha256|prehash:sha512]
//   test-sign-fee --insecure-test-seed <hex32> --chain-id ... (same fields as sign-fee)
//
// ERC-4337 smart wallet (MLDSAAccount) and large-swap authorisation; each takes --key <file> or,
// for tests only, --insecure-test-seed <hex32>:
//   wallet-new  --out <file> --pk-out <file> [--force]       new permanent wallet key (+ public key file)
//   sign-userop --user-op-hash <bytes32> --valid-until <u48> --valid-after <u48>   -> packed 2,432-byte signature
//   sign-1271   --chain-id <n> --account <addr> --hash <bytes32>                   -> 2,420-byte signature
//   sign-trade  --chain-id --hook --router --account --pool-id --currency-in --currency-out --zero-for-one
//               --exact-input --amount-in --limit --recipient --nonce --deadline   -> 2,420-byte signature
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { writeFileSync } from 'node:fs';
import {
  keygenFromSeed, randomSeed, signPure, verifyPure, signWithContext, signPrehashed, validatePublicKey,
} from './src/mldsa.mjs';
import {
  feeUpdateMessage, toHex, fromHex, keccak256, userOpMessage, packUserOpSignature, erc1271Message, tradeMessage,
} from './src/message.mjs';
import { saveKey, loadKey } from './src/keystore.mjs';
import { prepareBlob, blobCodehash } from './src/blob.mjs';

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const k = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) opts[k] = true;
    else { opts[k] = next; i++; }
  }
  return { cmd, opts };
}
const need = (o, k) => { if (o[k] === undefined || o[k] === true) throw new Error(`missing --${k}`); return o[k]; };
const out = (x) => process.stdout.write((typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '\n');

function feeFields(o, publicKeyHash) {
  return {
    chainId: need(o, 'chain-id'), hook: need(o, 'hook'), poolId: need(o, 'pool-id'),
    publicKeyHash: publicKeyHash ?? need(o, 'pk-hash'),
    fee: need(o, 'fee'), nonce: need(o, 'nonce'), deadline: need(o, 'deadline'),
  };
}

function testSeed(o) {
  const s = need(o, 'insecure-test-seed');
  const seed = fromHex(s);
  if (seed.length !== 32) throw new Error('test seed must be 32 bytes');
  return seed;
}

function keyFrom(o) {
  if (o['insecure-test-seed'] !== undefined) return keygenFromSeed(testSeed(o));
  return loadKey(need(o, 'key'));
}

function signChecked(message, { publicKey, secretKey }) {
  const sig = signPure(message, secretKey);
  if (!verifyPure(sig, message, publicKey)) throw new Error('self-check failed: produced signature does not verify');
  return sig;
}

function signFee(seedOrKey, o) {
  const { publicKey, secretKey } = seedOrKey;
  const publicKeyHash = toHex(keccak256(publicKey));
  const message = feeUpdateMessage(feeFields(o, publicKeyHash));
  const signature = signPure(message, secretKey);
  if (!verifyPure(signature, message, publicKey)) throw new Error('self-check failed: produced signature does not verify');
  return { message: toHex(message), signature: toHex(signature), publicKeyHash };
}

const commands = {
  keygen(o) {
    const path = need(o, 'out');
    const seed = randomSeed();
    const { publicKey } = keygenFromSeed(seed);
    const v = validatePublicKey(publicKey, seed);
    if (!v.ok) throw new Error(`generated key failed validation: ${v.problems.join('; ')} — regenerate`);
    const rec = saveKey(path, seed, { force: !!o.force });
    const blob = prepareBlob(publicKey);
    out({
      keyFile: path, encrypted: !rec.unencrypted, publicKeyHash: rec.publicKeyHash,
      largeT1Coeffs: v.largeT1Coeffs, seedRederived: v.seedRederived, blobCodehash: blobCodehash(blob),
      warning: 'PERMANENT KEY. No recovery exists. Losing this file loses fee control forever; leaking it gives an attacker fee control within the hook limits.',
    });
  },
  info(o) {
    const { publicKey, seed, record } = loadKey(need(o, 'key'));
    const v = validatePublicKey(publicKey, seed);
    const blob = prepareBlob(publicKey);
    if (o['write-pk']) writeFileSync(o['write-pk'], toHex(publicKey) + '\n');
    if (o['write-blob']) writeFileSync(o['write-blob'], toHex(blob) + '\n');
    out({ publicKeyHash: record.publicKeyHash, publicKeyBytes: publicKey.length, blobCodehash: blobCodehash(blob), validation: v });
  },
  'sign-fee'(o) { out(signFee(loadKey(need(o, 'key')), o)); },
  message(o) { out(toHex(feeUpdateMessage(feeFields(o)))); },

  // ---------------- ERC-4337 wallet + trade authorisation ----------------
  'wallet-new'(o) {
    const path = need(o, 'out');
    const seed = randomSeed();
    const { publicKey } = keygenFromSeed(seed);
    const v = validatePublicKey(publicKey, seed);
    if (!v.ok) throw new Error(`generated key failed validation: ${v.problems.join('; ')} — regenerate`);
    const rec = saveKey(path, seed, { force: !!o.force });
    if (o['pk-out']) writeFileSync(o['pk-out'], toHex(publicKey) + '\n');
    out({
      keyFile: path, encrypted: !rec.unencrypted, publicKeyHash: rec.publicKeyHash, largeT1Coeffs: v.largeT1Coeffs,
      seedRederived: v.seedRederived,
      warning: 'PERMANENT WALLET KEY. No recovery, no rotation, no guardian. Losing this file makes the wallet permanently inaccessible.',
    });
  },
  'sign-userop'(o) {
    const w = { validUntil: need(o, 'valid-until'), validAfter: need(o, 'valid-after') };
    const sig = signChecked(userOpMessage({ userOpHash: need(o, 'user-op-hash'), ...w }), keyFrom(o));
    out(toHex(packUserOpSignature(w, sig)));
  },
  'sign-1271'(o) {
    out(toHex(signChecked(erc1271Message({ chainId: need(o, 'chain-id'), account: need(o, 'account'), hash: need(o, 'hash') }), keyFrom(o))));
  },
  'sign-trade'(o) {
    const f = {
      chainId: need(o, 'chain-id'), hook: need(o, 'hook'), router: need(o, 'router'), account: need(o, 'account'),
      poolId: need(o, 'pool-id'), currencyIn: need(o, 'currency-in'), currencyOut: need(o, 'currency-out'),
      zeroForOne: need(o, 'zero-for-one'), exactInput: need(o, 'exact-input'), amountIn: need(o, 'amount-in'),
      limit: need(o, 'limit'), recipient: need(o, 'recipient'), nonce: need(o, 'nonce'), deadline: need(o, 'deadline'),
    };
    if (o['print-message']) return out(toHex(tradeMessage(f)));
    out(toHex(signChecked(tradeMessage(f), keyFrom(o))));
  },

  // ---------------- test-only ----------------
  'test-pk'(o) { out(toHex(keygenFromSeed(testSeed(o)).publicKey)); },
  'test-sign'(o) {
    const { secretKey } = keygenFromSeed(testSeed(o));
    const msg = fromHex(o.msg === true || o.msg === undefined ? need(o, 'msg') : o.msg);
    const mode = o.mode ?? 'hedged';
    let sig;
    if (mode === 'hedged') sig = signPure(msg, secretKey);
    else if (mode === 'deterministic') sig = signPure(msg, secretKey, { deterministic: true });
    else if (mode.startsWith('context:')) sig = signWithContext(msg, secretKey, fromHex(mode.slice(8)));
    else if (mode === 'prehash:sha256') sig = signPrehashed(msg, secretKey, sha256);
    else if (mode === 'prehash:sha512') sig = signPrehashed(msg, secretKey, sha512);
    else throw new Error(`unknown mode ${mode}`);
    out(toHex(sig));
  },
  'test-sign-fee'(o) { out(signFee(keygenFromSeed(testSeed(o)), o).signature); },
};

try {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  const fn = commands[cmd];
  if (!fn) throw new Error(`unknown command "${cmd}". Commands: ${Object.keys(commands).join(', ')}`);
  fn(opts);
} catch (e) {
  process.stderr.write(`error: ${e.message}\n`);
  process.exit(1);
}
