'use client';
// Plain EOA (ECDSA) transactions from the connected wallet: simulate -> send -> wait -> log.
// Used ONLY for: paying gas for public deployments (key blob, account), funding the smart wallet, relaying an already
// ML-DSA-signed fee update, and the user's own EOA swaps/liquidity. Never for ML-DSA wallet authorization.
import { useAccount, useWalletClient, useSwitchChain } from 'wagmi';
import { toast } from 'sonner';
import type { Address, Hex } from 'viem';
import { readClient } from '@/lib/chain/clients';
import { errorMessage } from '@/lib/chain/errors';
import { txLog, type LocalTxKind } from '@/lib/store/local';
import { DEFAULT_CHAIN_ID } from '@/config/networks';

export interface EoaTx { to: Address; data?: Hex; value?: bigint; gas?: bigint; label: string; kind?: LocalTxKind }

export function useEoa() {
  const { address, chainId, isConnected } = useAccount();
  const { data: walletClient } = useWalletClient();
  const { switchChainAsync } = useSwitchChain();
  const ready = isConnected && !!walletClient && chainId === DEFAULT_CHAIN_ID;

  async function send(tx: EoaTx) {
    if (!isConnected || !address) throw new Error('connect an EOA wallet first');
    if (chainId !== DEFAULT_CHAIN_ID) await switchChainAsync({ chainId: DEFAULT_CHAIN_ID });
    if (!walletClient) throw new Error('wallet client unavailable — reconnect your wallet');
    const c = readClient();
    // simulate first so reverts are explained before the user signs anything
    try {
      await c.call({ account: address, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas });
    } catch (e) {
      throw new Error(`transaction would revert: ${errorMessage(e)}`);
    }
    const id = toast.loading(`${tx.label}: confirm in your wallet…`);
    try {
      const hash = await walletClient.sendTransaction({ account: address, to: tx.to, data: tx.data, value: tx.value, gas: tx.gas, chain: walletClient.chain });
      txLog.add({ hash, label: tx.label, kind: tx.kind ?? 'eoa-tx', from: address, at: Math.floor(Date.now() / 1000), status: 'pending' });
      toast.loading(`${tx.label}: pending…`, { id });
      const r = await c.waitForTransactionReceipt({ hash, timeout: 180_000 });
      txLog.update(hash, { status: r.status === 'success' ? 'success' : 'failed', gasUsed: r.gasUsed.toString() });
      if (r.status !== 'success') throw new Error(`${tx.label} reverted on-chain (${hash})`);
      toast.success(`${tx.label}: confirmed`, { id });
      return { hash, receipt: r };
    } catch (e) {
      toast.error(`${tx.label}: ${errorMessage(e)}`, { id });
      throw e;
    }
  }
  return { address, isConnected, ready, chainId, send };
}
