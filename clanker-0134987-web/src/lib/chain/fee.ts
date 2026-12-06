// Dynamic-fee updates. AUTHORIZATION = an ML-DSA-44 signature by the hook's immutable operator key (publicKeyHash).
// The EOA that submits updateFee() only relays the signed message and pays gas; it cannot change any signed field.
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { feeHookAbi } from './abis';
import { readClient } from './clients';
import { D, type PoolConfig } from '@/config';
import { feeUpdateMessage } from '@/lib/crypto/messages';
import { toHex } from '@/lib/crypto/bytes';
import type { PoolState } from './pools';

export interface FeeCheck { ok: boolean; problems: string[] }

/** The same rules the hook enforces, checked before signing (the contract remains authoritative). */
export function checkFeeUpdate(s: PoolState, newFee: number, nowSeconds: number): FeeCheck {
  const problems: string[] = [];
  if (!Number.isInteger(newFee)) problems.push('fee must be an integer (hundredths of a basis point)');
  if (newFee < s.minFee || newFee > s.maxFee) problems.push(`fee must be within [${s.minFee}, ${s.maxFee}]`);
  if (Math.abs(newFee - s.currentFee) > s.maxFeeStep) problems.push(`change of ${Math.abs(newFee - s.currentFee)} exceeds maxFeeStep ${s.maxFeeStep}`);
  const next = s.lastFeeUpdate + s.minUpdateInterval;
  if (s.lastFeeUpdate !== 0 && nowSeconds < next) problems.push(`minUpdateInterval: next update allowed in ${next - nowSeconds}s`);
  if (newFee === s.currentFee) problems.push('fee is unchanged');
  return { ok: problems.length === 0, problems };
}

export function feeMessageFor(p: PoolConfig, s: PoolState, newFee: number, deadline: bigint) {
  return feeUpdateMessage({ chainId: D.chainId, hook: p.hook, poolId: p.poolId, publicKeyHash: s.publicKeyHash, fee: newFee, nonce: s.feeNonce, deadline });
}

/** The hook's own encoding of the same message (must be byte-identical before signing). */
export const onchainFeeMessage = (p: PoolConfig, newFee: number, nonce: bigint, deadline: bigint) =>
  readClient().readContract({ address: p.hook, abi: feeHookAbi, functionName: 'feeUpdateMessage', args: [newFee, nonce, deadline] });

export const updateFeeTx = (p: PoolConfig, newFee: number, nonce: bigint, deadline: bigint, signature: Uint8Array) => ({
  to: p.hook as Address,
  data: encodeFunctionData({ abi: feeHookAbi, functionName: 'updateFee', args: [newFee, nonce, deadline, toHex(signature)] }) as Hex,
});
