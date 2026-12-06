// Protected swaps through the QuantumSwapRouter (the hook's trusted router), and large-swap trade authorizations.
import { encodeAbiParameters, encodeFunctionData, type Address, type Hex } from 'viem';
import { erc20Abi, quoterAbi, routerAbi, swapGuardAbi } from './abis';
import { readClient } from './clients';
import { decodeRevert, revertDataOf } from './errors';
import { D, PERIPHERY, poolKeyOf, type PoolConfig } from '@/config';
import { tradeMessage } from '@/lib/crypto/messages';
import { toHex } from '@/lib/crypto/bytes';
import type { Call } from './userop';

export const MIN_SQRT_PRICE_PLUS_1 = 4295128740n;
export const MAX_SQRT_PRICE_MINUS_1 = 1461446703485210103287273052203988822378723970341n;
const Q96 = 1n << 96n;

export interface Quote { amountOut: bigint; source: 'v4-quoter' | 'estimate'; note?: string }

/** Constant-liquidity estimate inside the current range (used when the quoter cannot quote, i.e. above $10k). */
export function estimateExactIn(sqrtP: bigint, L: bigint, feePips: number, zeroForOne: boolean, amountIn: bigint): bigint {
  if (L === 0n) return 0n;
  const a = (amountIn * BigInt(1_000_000 - feePips)) / 1_000_000n;
  if (zeroForOne) {
    const next = (L * Q96 * sqrtP) / (L * Q96 + a * sqrtP);
    return (L * (sqrtP - next)) / Q96;
  }
  const next = sqrtP + (a * Q96) / L;
  return (L * Q96 * (next - sqrtP)) / sqrtP / next;
}

export async function quoteExactIn(p: PoolConfig, zeroForOne: boolean, amountIn: bigint, state: { sqrtPriceX96: bigint; liquidity: bigint; currentFee: number }): Promise<Quote> {
  try {
    const { result } = await readClient().simulateContract({
      address: PERIPHERY.v4Quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle',
      args: [{ poolKey: poolKeyOf(p), zeroForOne, exactAmount: amountIn, hookData: '0x' }],
    });
    return { amountOut: result[0], source: 'v4-quoter' };
  } catch (e) {
    const d = decodeRevert(revertDataOf(e));
    const note = d.name === 'LargeSwapRequiresTrustedRouter'
      ? 'Above the $10,000 threshold the hook refuses the quoter (only the trusted router may execute large swaps); this is a constant-liquidity estimate.'
      : `Quoter unavailable (${d.text}); constant-liquidity estimate.`;
    return { amountOut: estimateExactIn(state.sqrtPriceX96, state.liquidity, state.currentFee, zeroForOne, amountIn), source: 'estimate', note };
  }
}

export interface SwapParams {
  pool: PoolConfig; zeroForOne: boolean; amountIn: bigint; minOut: bigint; recipient: Address; deadline: bigint; tradeAuthorization?: Hex;
}
export function swapRequest(s: SwapParams) {
  return {
    key: poolKeyOf(s.pool), zeroForOne: s.zeroForOne, amountSpecified: -s.amountIn,
    sqrtPriceLimitX96: s.zeroForOne ? MIN_SQRT_PRICE_PLUS_1 : MAX_SQRT_PRICE_MINUS_1,
    limit: s.minOut, recipient: s.recipient, deadline: s.deadline, tradeAuthorization: s.tradeAuthorization ?? '0x',
  } as const;
}
export const swapCallData = (s: SwapParams) => encodeFunctionData({ abi: routerAbi, functionName: 'swap', args: [swapRequest(s)] });
export const currencyIn = (p: PoolConfig, zeroForOne: boolean) => (zeroForOne ? p.currency0 : p.currency1);
export const currencyOut = (p: PoolConfig, zeroForOne: boolean) => (zeroForOne ? p.currency1 : p.currency0);

/** Calls for the smart wallet: approve exactly amountIn to the router, then swap (one atomic batch). */
export function swapCalls(s: SwapParams): Call[] {
  return [
    { target: currencyIn(s.pool, s.zeroForOne), data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [D.core.quantumSwapRouter as Address, s.amountIn] }) },
    { target: D.core.quantumSwapRouter as Address, data: swapCallData(s) },
  ];
}

export const tradeNonce = (p: PoolConfig, account: Address) =>
  readClient().readContract({ address: p.hook, abi: swapGuardAbi, functionName: 'tradeNonce', args: [account] });

/** Exact trade message fields (MUST equal QuantumSwapGuardHook.tradeAuthorizationMessage). */
export function tradeFields(s: SwapParams & { account: Address; nonce: bigint; authDeadline: bigint }) {
  return {
    chainId: D.chainId, hook: s.pool.hook, router: D.core.quantumSwapRouter, account: s.account, poolId: s.pool.poolId,
    currencyIn: currencyIn(s.pool, s.zeroForOne), currencyOut: currencyOut(s.pool, s.zeroForOne),
    zeroForOne: s.zeroForOne, exactInput: true, amountIn: s.amountIn, limit: s.minOut, recipient: s.recipient,
    nonce: s.nonce, deadline: s.authDeadline,
  };
}

/** Sign the trade with the wallet's ML-DSA key; returns the flat abi.encode(nonce, deadline, signature). */
export function buildTradeAuthorization(sign: (m: Uint8Array) => Uint8Array, f: ReturnType<typeof tradeFields>): { message: Uint8Array; authorization: Hex } {
  const message = tradeMessage(f);
  const sig = sign(message);
  return { message, authorization: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }], [f.nonce, f.deadline, toHex(sig)]) };
}

/** Byte-compare the local trade message with the hook's own view before signing. */
export async function onchainTradeMessage(f: ReturnType<typeof tradeFields>): Promise<Hex> {
  return readClient().readContract({
    address: f.hook as Address, abi: swapGuardAbi, functionName: 'tradeAuthorizationMessage',
    args: [{ account: f.account, zeroForOne: f.zeroForOne, exactInput: f.exactInput, amountIn: f.amountIn, amountOut: 0n, limit: f.limit, recipient: f.recipient }, f.nonce, f.deadline],
  });
}
