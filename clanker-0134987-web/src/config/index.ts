import type { Address, Hex } from 'viem';
import { DEPLOYMENTS } from './deployments.generated';

export { DEPLOYMENTS };
export const D = DEPLOYMENTS;
export const CHAIN_ID = DEPLOYMENTS.chainId;

/** Official Uniswap v4 periphery on Base Sepolia (verified on-chain: poolManager() == D.official.poolManager). */
export const PERIPHERY = {
  positionManager: '0x4b2c77d209d3405f41a037ec6c77f7f5b8e2ca80' as Address,
  v4Quoter: '0x4a6513c898fe1b2d0e78d3b0e0a4a151589b1cba' as Address,
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3' as Address,
} as const;

export type PoolKeyId = keyof typeof DEPLOYMENTS.pools;
export interface PoolConfig {
  id: PoolKeyId;
  kind: 'swap-guard' | 'fee-guard';
  poolId: Hex;
  hook: Address;
  valuer: Address | null;
  currency0: Address;
  currency1: Address;
  tickSpacing: number;
  deployBlock: number;
  oracleKind: string;
  usdFeed: Address | null;
  ethFeed: Address | null;
  staleUsd: number | null;
  staleEth: number | null;
  publicKeyHash: Hex;
  mockTokens: boolean;
}
export const POOLS = Object.values(DEPLOYMENTS.pools) as unknown as PoolConfig[];
export const pool = (id: string) => {
  const p = POOLS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown pool ${id}`);
  return p;
};
export const DYNAMIC_FEE_FLAG = 0x800000;
export const poolKeyOf = (p: PoolConfig) => ({ currency0: p.currency0, currency1: p.currency1, fee: DYNAMIC_FEE_FLAG, tickSpacing: p.tickSpacing, hooks: p.hook });

export interface TokenInfo { address: Address; symbol: string; name: string; decimals: number; mock: boolean }
export const TOKENS: TokenInfo[] = Object.entries(DEPLOYMENTS.tokens).map(([address, t]) => ({ address: address as Address, ...t }));
export const token = (a: string): TokenInfo => {
  const t = TOKENS.find((x) => x.address.toLowerCase() === a.toLowerCase());
  if (!t) throw new Error(`unknown token ${a}`);
  return t;
};
export const TRADE_AUTH_THRESHOLD_USD = 10_000n * 10n ** 18n;
export const POOL_LABEL: Record<PoolKeyId, string> = {
  chainlink: 'qUSD / qETH · Chainlink-valued',
  real: 'USDC / WETH · real testnet assets',
  original: 'QGTB / QGTA · original fee-guard',
  'chainlink-2': 'qUSD / qETH · Chainlink-valued (pool 2)',
};
export const POOL_SUBTITLE: Record<PoolKeyId, string> = {
  chainlink: 'Chainlink-valued · mock tokens',
  real: 'Chainlink-valued · real testnet assets',
  original: 'Original hook · fee control only',
  'chainlink-2': 'Chainlink-valued · mock tokens · pool 2',
};
export const explorerTx = (h: string) => `${DEPLOYMENTS.explorer}/tx/${h}`;
export const explorerAddr = (a: string) => `${DEPLOYMENTS.explorer}/address/${a}`;
