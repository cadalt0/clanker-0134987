// Read-only pool state, entirely from chain: StateView (slot0, liquidity), the hook's views and the Chainlink feeds.
import { keccak256, type Address, type Hex } from 'viem';
import { aggregatorAbi, feeHookAbi, stateViewAbi, swapGuardAbi, valuerAbi, originalHookExtraAbi } from './abis';
import { readClient } from './clients';
import { D, token, type PoolConfig } from '@/config';
import { ORACLE_STATUS } from './errors';

export interface FeedState { address: Address; description: string; decimals: number; answer: bigint; updatedAt: number; ageSeconds: number; maxStaleness: number | null; stale: boolean }
export interface PoolState {
  pool: PoolConfig;
  sqrtPriceX96: bigint; tick: number; lpFee: number; liquidity: bigint;
  currentFee: number; feeNonce: bigint; lastFeeUpdate: number;
  minFee: number; maxFee: number; maxFeeStep: number; minUpdateInterval: number;
  publicKeyHash: Hex; pkBlob: Address; pkBlobCodehash: Hex; pkBlobCodehashLive: Hex | null; verifier: Address;
  verifierCodehashLive: Hex | null;
  trustedRouter: Address | null; valuer: Address | null; accountFactory: Address | null; thresholdUsd: bigint | null;
  feeds: FeedState[];
  /** price of currency1 in units of currency0 (human units) */
  price1in0: number;
  blockNumber: bigint; blockTimestamp: number;
}

export function priceFromSqrt(sqrtPriceX96: bigint, dec0: number, dec1: number): number {
  const s = Number(sqrtPriceX96) / 2 ** 96;
  return (s * s) * 10 ** (dec0 - dec1); // token1 per token0
}

async function feed(address: Address, maxStaleness: number | null, now: number): Promise<FeedState> {
  const c = readClient();
  const [rd, description, decimals] = await Promise.all([
    c.readContract({ address, abi: aggregatorAbi, functionName: 'latestRoundData' }),
    c.readContract({ address, abi: aggregatorAbi, functionName: 'description' }),
    c.readContract({ address, abi: aggregatorAbi, functionName: 'decimals' }),
  ]);
  const updatedAt = Number(rd[3]);
  const age = now - updatedAt;
  return { address, description, decimals, answer: rd[1], updatedAt, ageSeconds: age, maxStaleness, stale: maxStaleness !== null && age > maxStaleness };
}

export async function readPoolState(p: PoolConfig): Promise<PoolState> {
  const c = readClient();
  const h = { address: p.hook, abi: feeHookAbi } as const;
  const block = await c.getBlock();
  const now = Number(block.timestamp);
  const [slot0, liquidity, currentFee, feeNonce, lastFeeUpdate, minFee, maxFee, maxFeeStep, minUpdateInterval, publicKeyHash, pkBlob, pkBlobCodehash, verifier] = await Promise.all([
    c.readContract({ address: D.official.stateView as Address, abi: stateViewAbi, functionName: 'getSlot0', args: [p.poolId] }),
    c.readContract({ address: D.official.stateView as Address, abi: stateViewAbi, functionName: 'getLiquidity', args: [p.poolId] }),
    c.readContract({ ...h, functionName: 'currentFee' }),
    c.readContract({ ...h, functionName: 'nonce' }),
    c.readContract({ ...h, functionName: 'lastFeeUpdate' }),
    c.readContract({ ...h, functionName: 'minFee' }),
    c.readContract({ ...h, functionName: 'maxFee' }),
    c.readContract({ ...h, functionName: 'maxFeeStep' }),
    c.readContract({ ...h, functionName: 'minUpdateInterval' }),
    c.readContract({ ...h, functionName: 'publicKeyHash' }),
    c.readContract({ ...h, functionName: 'pkBlob' }),
    c.readContract({ ...h, functionName: 'pkBlobCodehash' }),
    c.readContract({ ...h, functionName: 'verifier' }),
  ]);
  const [blobCode, verifierCode] = await Promise.all([c.getCode({ address: pkBlob }), c.getCode({ address: verifier })]);
  let trustedRouter: Address | null = null, valuer: Address | null = null, accountFactory: Address | null = null, thresholdUsd: bigint | null = null;
  const feeds: FeedState[] = [];
  if (p.kind === 'swap-guard') {
    const g = { address: p.hook, abi: swapGuardAbi } as const;
    [trustedRouter, valuer, accountFactory, thresholdUsd] = await Promise.all([
      c.readContract({ ...g, functionName: 'trustedRouter' }),
      c.readContract({ ...g, functionName: 'valuer' }),
      c.readContract({ ...g, functionName: 'accountFactory' }),
      c.readContract({ ...g, functionName: 'TRADE_AUTH_THRESHOLD_USD' }),
    ]);
    const v = { address: valuer, abi: valuerAbi } as const;
    const [f0, f1, s0, s1] = await Promise.all([
      c.readContract({ ...v, functionName: 'feed0' }), c.readContract({ ...v, functionName: 'feed1' }),
      c.readContract({ ...v, functionName: 'maxStaleness0' }), c.readContract({ ...v, functionName: 'maxStaleness1' }),
    ]);
    feeds.push(await feed(f0, s0, now), await feed(f1, s1, now));
  }
  let verifierCodehashLive: Hex | null = verifierCode ? keccak256(verifierCode) : null;
  if (p.kind === 'fee-guard') {
    // the original hook also pins the verifier's codehash
    await c.readContract({ address: p.hook, abi: originalHookExtraAbi, functionName: 'verifierCodehash' }).catch(() => null);
  }
  const t0 = token(p.currency0), t1 = token(p.currency1);
  return {
    pool: p, sqrtPriceX96: slot0[0], tick: slot0[1], lpFee: slot0[3], liquidity,
    currentFee, feeNonce, lastFeeUpdate: Number(lastFeeUpdate), minFee, maxFee, maxFeeStep, minUpdateInterval,
    publicKeyHash, pkBlob, pkBlobCodehash, pkBlobCodehashLive: blobCode ? keccak256(blobCode) : null, verifier, verifierCodehashLive,
    trustedRouter, valuer, accountFactory, thresholdUsd, feeds,
    price1in0: priceFromSqrt(slot0[0], t0.decimals, t1.decimals),
    blockNumber: block.number, blockTimestamp: now,
  };
}

/** Authoritative check: the same valuer call the hook makes in afterSwap. */
export async function valuation(p: PoolConfig, currencyIn: Address, amountIn: bigint) {
  if (p.kind !== 'swap-guard' || !p.valuer) return { applicable: false as const };
  const [status, usd] = await readClient().readContract({ address: p.valuer, abi: valuerAbi, functionName: 'usdValue', args: [currencyIn, amountIn] });
  const required = status !== 0 || usd > 10_000n * 10n ** 18n;
  return { applicable: true as const, status, statusName: ORACLE_STATUS[status] ?? `status ${status}`, usd, required };
}
