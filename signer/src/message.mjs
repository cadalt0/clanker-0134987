// Exact byte encoding of the message that the QuantumGuard hook verifies.
//
// MUST match QuantumGuardHook.feeUpdateMessage():
//   abi.encode(
//     DOMAIN_TAG,                  // keccak256("clanker-0134987/QuantumGuardHook/v1")
//     block.chainid,               // uint256
//     address(this),               // hook address
//     PoolId.unwrap(poolId),       // bytes32
//     PUBLIC_KEY_HASH,             // keccak256(1312-byte ML-DSA public key)
//     OPERATION_SET_DYNAMIC_LP_FEE,// keccak256("SET_DYNAMIC_LP_FEE")
//     uint256(newFee),
//     nonce,
//     deadline
//   )
// 9 static words = 288 bytes, fixed length. (The verifier has a special-case path for 734-byte
// messages; a fixed 288-byte message never takes it.) The test suite cross-checks this encoder
// against the deployed contract.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/QuantumGuardHook/v1'));
export const OPERATION_SET_DYNAMIC_LP_FEE = keccak_256(utf8ToBytes('SET_DYNAMIC_LP_FEE'));
export const MESSAGE_BYTES = 9 * 32;

export const strip0x = (h) => (h.startsWith('0x') || h.startsWith('0X') ? h.slice(2) : h);
export const fromHex = (h) => hexToBytes(strip0x(h));
export const toHex = (b) => '0x' + bytesToHex(b);
export const keccak256 = (b) => keccak_256(b);

function uintWord(v) {
  let x = BigInt(v);
  if (x < 0n || x >= 1n << 256n) throw new Error(`uint256 out of range: ${v}`);
  const w = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    w[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return w;
}

function bytes32Word(h) {
  const b = typeof h === 'string' ? fromHex(h) : h;
  if (b.length !== 32) throw new Error('expected 32 bytes');
  return b;
}

function addressWord(a) {
  const b = fromHex(a);
  if (b.length !== 20) throw new Error(`bad address ${a}`);
  const w = new Uint8Array(32);
  w.set(b, 12);
  return w;
}

export function feeUpdateMessage({ chainId, hook, poolId, publicKeyHash, fee, nonce, deadline }) {
  if (BigInt(fee) > 1_000_000n) throw new Error('fee above Uniswap v4 MAX_LP_FEE (1_000_000)');
  const words = [
    DOMAIN_TAG,
    uintWord(chainId),
    addressWord(hook),
    bytes32Word(poolId),
    bytes32Word(publicKeyHash),
    OPERATION_SET_DYNAMIC_LP_FEE,
    uintWord(fee),
    uintWord(nonce),
    uintWord(deadline),
  ];
  const out = new Uint8Array(MESSAGE_BYTES);
  words.forEach((w, i) => out.set(w, 32 * i));
  return out;
}

// ---------------------------------------------------------------------------------------------
// ERC-4337 smart account (MLDSAAccount) and large-swap authorisation (QuantumSwapGuardHook).
// Each encoder MUST match the corresponding Solidity view; the Foundry tests cross-check them.

export const USEROP_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/MLDSAAccount/v1/UserOperation'));
export const ERC1271_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/MLDSAAccount/v1/ERC1271'));
export const TRADE_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/QuantumSwapGuardHook/v1/TradeAuthorization'));

const boolWord = (b) => uintWord(b === true || b === 'true' || b === 1 || b === '1' ? 1 : 0);
const concatWords = (words) => {
  const out = new Uint8Array(32 * words.length);
  words.forEach((w, i) => out.set(w, 32 * i));
  return out;
};

/** MLDSAAccount.userOpMessage: abi.encode(TAG, userOpHash, uint256 validUntil, uint256 validAfter) */
export function userOpMessage({ userOpHash, validUntil, validAfter }) {
  if (BigInt(validUntil) >= 1n << 48n || BigInt(validAfter) >= 1n << 48n) throw new Error('uint48 overflow');
  return concatWords([USEROP_DOMAIN_TAG, bytes32Word(userOpHash), uintWord(validUntil), uintWord(validAfter)]);
}

/** UserOperation.signature = validUntil (6 bytes) || validAfter (6 bytes) || ML-DSA-44 signature */
export function packUserOpSignature({ validUntil, validAfter }, mldsaSig) {
  const out = new Uint8Array(12 + mldsaSig.length);
  const u48 = (v, at) => { let x = BigInt(v); for (let i = 5; i >= 0; i--) { out[at + i] = Number(x & 0xffn); x >>= 8n; } };
  u48(validUntil, 0);
  u48(validAfter, 6);
  out.set(mldsaSig, 12);
  return out;
}

/** MLDSAAccount.erc1271Message: abi.encode(TAG, chainid, account, hash) */
export function erc1271Message({ chainId, account, hash }) {
  return concatWords([ERC1271_DOMAIN_TAG, uintWord(chainId), addressWord(account), bytes32Word(hash)]);
}

/** QuantumSwapGuardHook.tradeAuthorizationMessage (15 words, 480 bytes) */
export function tradeMessage(f) {
  return concatWords([
    TRADE_DOMAIN_TAG, uintWord(f.chainId), addressWord(f.hook), addressWord(f.router), addressWord(f.account),
    bytes32Word(f.poolId), addressWord(f.currencyIn), addressWord(f.currencyOut), boolWord(f.zeroForOne),
    boolWord(f.exactInput), uintWord(f.amountIn), uintWord(f.limit), addressWord(f.recipient), uintWord(f.nonce),
    uintWord(f.deadline),
  ]);
}
