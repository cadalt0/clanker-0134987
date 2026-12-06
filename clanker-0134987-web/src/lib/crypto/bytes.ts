// Small byte helpers shared by the crypto modules. No dependencies on browser or Node APIs.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

export type Hex = `0x${string}`;
export const strip0x = (h: string) => (h.startsWith('0x') || h.startsWith('0X') ? h.slice(2) : h);
export const fromHex = (h: string): Uint8Array => hexToBytes(strip0x(h));
export const toHex = (b: Uint8Array): Hex => `0x${bytesToHex(b)}`;
export const keccak256 = (b: Uint8Array): Uint8Array => keccak_256(b);
export const keccakHex = (b: Uint8Array): Hex => toHex(keccak_256(b));

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** Overwrite sensitive bytes in place (best effort: JS cannot guarantee no copies exist elsewhere). */
export function wipe(...arrays: (Uint8Array | null | undefined)[]) {
  for (const a of arrays) if (a) a.fill(0);
}
