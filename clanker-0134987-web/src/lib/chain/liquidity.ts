// Liquidity through the OFFICIAL Uniswap v4 PositionManager on Base Sepolia (Permit2 approvals, MINT_POSITION /
// DECREASE_LIQUIDITY / BURN_POSITION + SETTLE_PAIR / TAKE_PAIR). Encoded with @uniswap/v4-sdk's V4PositionPlanner;
// amounts from the SDK's Position math. PoolSwapTest / PoolModifyLiquidityTest are never used here.
import { encodeFunctionData, maxUint160, maxUint256, type Address, type Hex } from 'viem';
import { Token, Percent } from '@uniswap/sdk-core';
import { Pool, Position, V4PositionPlanner } from '@uniswap/v4-sdk';
import { erc20Abi, permit2Abi, positionManagerAbi } from './abis';
import { readClient } from './clients';
import { getLogsChunked } from './logs';
import { D, PERIPHERY, POOLS, DYNAMIC_FEE_FLAG, token, type PoolConfig } from '@/config';
import type { Call } from './userop';

export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const fullRange = (spacing: number) => ({ tickLower: Math.ceil(MIN_TICK / spacing) * spacing, tickUpper: Math.floor(MAX_TICK / spacing) * spacing });

function sdkPool(p: PoolConfig, sqrtPriceX96: bigint, liquidity: bigint, tick: number) {
  const t0 = token(p.currency0), t1 = token(p.currency1);
  return new Pool(
    new Token(D.chainId, t0.address, t0.decimals, t0.symbol), new Token(D.chainId, t1.address, t1.decimals, t1.symbol),
    DYNAMIC_FEE_FLAG, p.tickSpacing, p.hook, sqrtPriceX96.toString(), liquidity.toString(), tick,
  );
}

export interface MintPlan { liquidity: bigint; amount0: bigint; amount1: bigint; amount0Max: bigint; amount1Max: bigint; tickLower: number; tickUpper: number }

export function planMint(p: PoolConfig, st: { sqrtPriceX96: bigint; liquidity: bigint; tick: number }, amount0: bigint, amount1: bigint, slippageBps: number, ticks = fullRange(p.tickSpacing)): MintPlan {
  const pool = sdkPool(p, st.sqrtPriceX96, st.liquidity, st.tick);
  const pos = Position.fromAmounts({ pool, tickLower: ticks.tickLower, tickUpper: ticks.tickUpper, amount0: amount0.toString(), amount1: amount1.toString(), useFullPrecision: true });
  const exact = pos.mintAmounts;
  const max = pos.mintAmountsWithSlippage(new Percent(slippageBps, 10_000));
  return {
    liquidity: BigInt(pos.liquidity.toString()), amount0: BigInt(exact.amount0.toString()), amount1: BigInt(exact.amount1.toString()),
    amount0Max: BigInt(max.amount0.toString()), amount1Max: BigInt(max.amount1.toString()), ...ticks,
  };
}

export function mintUnlockData(p: PoolConfig, st: { sqrtPriceX96: bigint; liquidity: bigint; tick: number }, plan: MintPlan, owner: Address): Hex {
  const pool = sdkPool(p, st.sqrtPriceX96, st.liquidity, st.tick);
  const planner = new V4PositionPlanner();
  planner.addMint(pool, plan.tickLower, plan.tickUpper, plan.liquidity.toString(), plan.amount0Max.toString(), plan.amount1Max.toString(), owner, '0x');
  planner.addSettlePair(pool.currency0, pool.currency1);
  return planner.finalize() as Hex;
}

export function decreaseUnlockData(p: PoolConfig, tokenId: bigint, liquidity: bigint, min0: bigint, min1: bigint, recipient: Address, burn: boolean): Hex {
  const pool = sdkPool(p, 2n ** 96n, 0n, 0);
  const planner = new V4PositionPlanner();
  planner.addDecrease(tokenId.toString(), liquidity.toString(), min0.toString(), min1.toString(), '0x');
  if (burn) planner.addBurn(tokenId.toString(), 0, 0, '0x');
  planner.addTakePair(pool.currency0, pool.currency1, recipient);
  return planner.finalize() as Hex;
}

/** Approvals needed by PositionManager: ERC20 -> Permit2 (max), Permit2 -> PositionManager (amount, expiry). */
export async function approvalCalls(owner: Address, tokens: { address: Address; amount: bigint }[]): Promise<Call[]> {
  const c = readClient();
  const calls: Call[] = [];
  const now = Math.floor(Date.now() / 1000);
  for (const t of tokens) {
    const [erc20Allowance, p2] = await Promise.all([
      c.readContract({ address: t.address, abi: erc20Abi, functionName: 'allowance', args: [owner, PERIPHERY.permit2] }),
      c.readContract({ address: PERIPHERY.permit2, abi: permit2Abi, functionName: 'allowance', args: [owner, t.address, PERIPHERY.positionManager] }),
    ]);
    if (erc20Allowance < t.amount) calls.push({ target: t.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [PERIPHERY.permit2, maxUint256] }) });
    if (p2[0] < t.amount || p2[1] < now + 600) {
      calls.push({ target: PERIPHERY.permit2, data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [t.address, PERIPHERY.positionManager, maxUint160, now + 30 * 24 * 3600] }) });
    }
  }
  return calls;
}

export const modifyLiquiditiesCall = (unlockData: Hex, deadline: bigint): Call => ({
  target: PERIPHERY.positionManager, data: encodeFunctionData({ abi: positionManagerAbi, functionName: 'modifyLiquidities', args: [unlockData, deadline] }),
});

export interface PositionInfo { tokenId: bigint; pool: PoolConfig; tickLower: number; tickUpper: number; liquidity: bigint }

const int24 = (x: bigint) => { const v = Number(x & 0xffffffn); return v >= 0x800000 ? v - 0x1000000 : v; };

/** Positions currently owned by `owner` in this app's pools (from PositionManager Transfer events + ownerOf). */
export async function positionsOf(owner: Address, fromBlock: bigint): Promise<PositionInfo[]> {
  const c = readClient();
  const logs = await getLogsChunked({ address: PERIPHERY.positionManager, abi: positionManagerAbi, eventName: 'Transfer', args: { to: owner }, fromBlock });
  const ids = [...new Set(logs.map((l) => l.args.id as bigint))];
  const out: PositionInfo[] = [];
  for (const id of ids) {
    const o = await c.readContract({ address: PERIPHERY.positionManager, abi: positionManagerAbi, functionName: 'ownerOf', args: [id] }).catch(() => null);
    if (!o || o.toLowerCase() !== owner.toLowerCase()) continue;
    const [[key, info], liquidity] = await Promise.all([
      c.readContract({ address: PERIPHERY.positionManager, abi: positionManagerAbi, functionName: 'getPoolAndPositionInfo', args: [id] }),
      c.readContract({ address: PERIPHERY.positionManager, abi: positionManagerAbi, functionName: 'getPositionLiquidity', args: [id] }),
    ]);
    const p = POOLS.find((x) => x.hook.toLowerCase() === key.hooks.toLowerCase());
    if (!p) continue;
    out.push({ tokenId: id, pool: p, tickLower: int24(info >> 8n), tickUpper: int24(info >> 32n), liquidity });
  }
  return out;
}
