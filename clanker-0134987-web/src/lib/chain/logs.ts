// Bounded, chunked eth_getLogs against the logs RPC (Base Sepolia public RPCs cap the block range per request).
import { type Abi, type Address, type ContractEventName, type GetContractEventsReturnType } from 'viem';
import { logsClient } from './clients';
import { network, DEFAULT_CHAIN_ID } from '@/config/networks';

const memo = new Map<string, { at: number; value: unknown }>();
const TTL = 15_000;

export async function getLogsChunked<const abi extends Abi, eventName extends ContractEventName<abi>>(p: {
  chainId?: number; address: Address | Address[]; abi: abi; eventName: eventName; args?: Record<string, unknown>; fromBlock: bigint; toBlock?: bigint;
}): Promise<GetContractEventsReturnType<abi, eventName>> {
  const chainId = p.chainId ?? DEFAULT_CHAIN_ID;
  const client = logsClient(chainId);
  const span = network(chainId).logsBlockSpan;
  const to = p.toBlock ?? (await client.getBlockNumber());
  const key = JSON.stringify([chainId, p.address, p.eventName, p.args ?? null, String(p.fromBlock), String(to / 5n)]);
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as GetContractEventsReturnType<abi, eventName>;
  const ranges: [bigint, bigint][] = [];
  for (let a = p.fromBlock; a <= to; a += span) ranges.push([a, a + span - 1n > to ? to : a + span - 1n]);
  const out: unknown[] = [];
  // limited parallelism to stay polite with public RPCs
  for (let i = 0; i < ranges.length; i += 4) {
    const batch = await Promise.all(ranges.slice(i, i + 4).map(([fromBlock, toBlock]) =>
      client.getContractEvents({ address: p.address, abi: p.abi, eventName: p.eventName, args: p.args as never, fromBlock, toBlock, strict: true } as never)));
    for (const b of batch) out.push(...(b as unknown[]));
  }
  memo.set(key, { at: Date.now(), value: out });
  return out as GetContractEventsReturnType<abi, eventName>;
}
