import { createPublicClient, http, type PublicClient } from 'viem';
import { network, DEFAULT_CHAIN_ID } from '@/config/networks';

const cache = new Map<string, PublicClient>();
function make(url: string, chainId: number): PublicClient {
  const k = `${chainId}:${url}`;
  let c = cache.get(k);
  if (!c) {
    c = createPublicClient({
      chain: network(chainId).chain,
      transport: http(url, { batch: { batchSize: 20, wait: 16 }, retryCount: 3, retryDelay: 400, timeout: 30_000 }),
      batch: { multicall: { wait: 16 } },
    }) as PublicClient;
    cache.set(k, c);
  }
  return c;
}
/** Read client (state, calls, receipts). */
export const readClient = (chainId = DEFAULT_CHAIN_ID) => make(network(chainId).rpcUrl, chainId);
/** Client used only for eth_getLogs (address-filtered, bounded ranges). */
export const logsClient = (chainId = DEFAULT_CHAIN_ID) => make(network(chainId).logsRpcUrl, chainId);
