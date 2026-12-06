// Modular network registry. Only Base Sepolia (84532) is enabled; adding a network means adding an entry with its
// own generated deployments — nothing else in the app hard-codes a chain.
import { baseSepolia } from 'viem/chains';
import type { Chain } from 'viem';
import { DEPLOYMENTS } from './deployments.generated';

export interface NetworkConfig {
  key: string;
  chain: Chain;
  testnet: boolean;
  rpcUrl: string;
  /** RPC used for eth_getLogs (must support address-filtered ranges). */
  logsRpcUrl: string;
  /** Max block span per eth_getLogs request on logsRpcUrl. */
  logsBlockSpan: bigint;
  bundlerUrl: string;
  explorer: string;
  deployments: typeof DEPLOYMENTS;
}

const env = (k: string, fallback: string) => {
  const v = (typeof process !== 'undefined' ? process.env[k] : undefined) ?? '';
  return v.trim() || fallback;
};

export const NETWORKS: Record<number, NetworkConfig> = {
  [baseSepolia.id]: {
    key: 'base-sepolia',
    chain: baseSepolia,
    testnet: true,
    rpcUrl: env('NEXT_PUBLIC_RPC_URL', 'https://sepolia.base.org'),
    logsRpcUrl: env('NEXT_PUBLIC_LOGS_RPC_URL', 'https://base-sepolia-rpc.publicnode.com'),
    logsBlockSpan: 45_000n,
    bundlerUrl: env('NEXT_PUBLIC_BUNDLER_URL', 'https://public.pimlico.io/v2/84532/rpc'),
    explorer: DEPLOYMENTS.explorer,
    deployments: DEPLOYMENTS,
  },
};

export const SUPPORTED_CHAIN_IDS = Object.keys(NETWORKS).map(Number);
export const DEFAULT_CHAIN_ID: number = baseSepolia.id;
export const network = (chainId: number = DEFAULT_CHAIN_ID): NetworkConfig => {
  const n = NETWORKS[chainId];
  if (!n) throw new Error(`unsupported network ${chainId}`);
  return n;
};
export const isSupportedChain = (id: number | undefined) => id !== undefined && id in NETWORKS;
