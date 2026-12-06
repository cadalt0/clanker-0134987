// Exact byte encodings of every message the contracts verify — TypeScript port of signer/src/message.mjs.
// Each MUST equal the corresponding Solidity view; test/unit and test/integration compare them byte for byte
// against the original signer and against the deployed contracts (feeUpdateMessage / tradeAuthorizationMessage /
// userOpMessage / erc1271Message views).
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { fromHex } from './bytes';

export const DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/QuantumGuardHook/v1'));
export const OPERATION_SET_DYNAMIC_LP_FEE = keccak_256(utf8ToBytes('SET_DYNAMIC_LP_FEE'));
export const USEROP_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/MLDSAAccount/v1/UserOperation'));
export const ERC1271_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/MLDSAAccount/v1/ERC1271'));
export const TRADE_DOMAIN_TAG = keccak_256(utf8ToBytes('clanker-0134987/QuantumSwapGuardHook/v1/TradeAuthorization'));

type Num = bigint | number | string;

function uintWord(v: Num): Uint8Array {
  let x = BigInt(v);
  if (x < 0n || x >= 1n << 256n) throw new Error(`uint256 out of range: ${v}`);
  const w = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) { w[i] = Number(x & 0xffn); x >>= 8n; }
  return w;
}
function bytes32Word(h: string | Uint8Array): Uint8Array {
  const b = typeof h === 'string' ? fromHex(h) : h;
  if (b.length !== 32) throw new Error('expected 32 bytes');
  return b;
}
function addressWord(a: string): Uint8Array {
  const b = fromHex(a);
  if (b.length !== 20) throw new Error(`bad address ${a}`);
  const w = new Uint8Array(32);
  w.set(b, 12);
  return w;
}
const boolWord = (b: boolean) => uintWord(b ? 1 : 0);
const concatWords = (words: Uint8Array[]) => {
  const out = new Uint8Array(32 * words.length);
  words.forEach((w, i) => out.set(w, 32 * i));
  return out;
};

export interface FeeUpdateFields { chainId: Num; hook: string; poolId: string; publicKeyHash: string; fee: Num; nonce: Num; deadline: Num }
/** QuantumGuardHook / QuantumSwapGuardHook .feeUpdateMessage — 9 words, 288 bytes. */
export function feeUpdateMessage(f: FeeUpdateFields): Uint8Array {
  if (BigInt(f.fee) > 1_000_000n) throw new Error('fee above Uniswap v4 MAX_LP_FEE (1_000_000)');
  return concatWords([
    DOMAIN_TAG, uintWord(f.chainId), addressWord(f.hook), bytes32Word(f.poolId), bytes32Word(f.publicKeyHash),
    OPERATION_SET_DYNAMIC_LP_FEE, uintWord(f.fee), uintWord(f.nonce), uintWord(f.deadline),
  ]);
}

/** MLDSAAccount.userOpMessage: abi.encode(TAG, userOpHash, uint256 validUntil, uint256 validAfter). */
export function userOpMessage(f: { userOpHash: string; validUntil: Num; validAfter: Num }): Uint8Array {
  if (BigInt(f.validUntil) >= 1n << 48n || BigInt(f.validAfter) >= 1n << 48n) throw new Error('uint48 overflow');
  return concatWords([USEROP_DOMAIN_TAG, bytes32Word(f.userOpHash), uintWord(f.validUntil), uintWord(f.validAfter)]);
}

/** UserOperation.signature = validUntil (6 bytes) || validAfter (6 bytes) || 2420-byte ML-DSA-44 signature. */
export function packUserOpSignature(t: { validUntil: Num; validAfter: Num }, mldsaSig: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + mldsaSig.length);
  const u48 = (v: Num, at: number) => { let x = BigInt(v); for (let i = 5; i >= 0; i--) { out[at + i] = Number(x & 0xffn); x >>= 8n; } };
  u48(t.validUntil, 0);
  u48(t.validAfter, 6);
  out.set(mldsaSig, 12);
  return out;
}

/** MLDSAAccount.erc1271Message: abi.encode(TAG, chainid, account, hash). */
export function erc1271Message(f: { chainId: Num; account: string; hash: string }): Uint8Array {
  return concatWords([ERC1271_DOMAIN_TAG, uintWord(f.chainId), addressWord(f.account), bytes32Word(f.hash)]);
}

export interface TradeFields {
  chainId: Num; hook: string; router: string; account: string; poolId: string; currencyIn: string; currencyOut: string;
  zeroForOne: boolean; exactInput: boolean; amountIn: Num; limit: Num; recipient: string; nonce: Num; deadline: Num;
}
/** QuantumSwapGuardHook.tradeAuthorizationMessage — 15 words, 480 bytes. */
export function tradeMessage(f: TradeFields): Uint8Array {
  return concatWords([
    TRADE_DOMAIN_TAG, uintWord(f.chainId), addressWord(f.hook), addressWord(f.router), addressWord(f.account),
    bytes32Word(f.poolId), addressWord(f.currencyIn), addressWord(f.currencyOut), boolWord(f.zeroForOne),
    boolWord(f.exactInput), uintWord(f.amountIn), uintWord(f.limit), addressWord(f.recipient), uintWord(f.nonce),
    uintWord(f.deadline),
  ]);
}
