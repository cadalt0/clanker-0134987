'use client';
// The selected ML-DSA smart wallet: stored (encrypted) record + live on-chain status.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Address, Hex } from 'viem';
import { walletStore, type StoredWallet } from '@/lib/store/local';
import { useKeySession, useStoreVersion } from './use-store';
import { readClient } from '@/lib/chain/clients';
import { accountAbi, entryPointAbi, erc20Abi, factoryAbi } from '@/lib/chain/abis';
import { D, TOKENS } from '@/config';

export function useSelectedWallet(): { wallets: StoredWallet[]; wallet: StoredWallet | null } {
  const v = useStoreVersion();
  return useMemo(() => {
    const wallets = walletStore.list();
    const id = walletStore.selectedId();
    return { wallets, wallet: wallets.find((w) => w.id === id) ?? wallets[0] ?? null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
}

export interface WalletChainState {
  deployed: boolean; isFactoryAccount: boolean; onchainPublicKeyHash: Hex | null; keyMatches: boolean;
  nonce: bigint; eth: bigint; deposit: bigint; tokens: { address: Address; balance: bigint }[];
}

export function useWalletChainState(account: Address | null | undefined, publicKeyHash?: Hex | null) {
  return useQuery({
    queryKey: ['wallet-state', account, publicKeyHash],
    enabled: !!account,
    refetchInterval: 12_000,
    queryFn: async (): Promise<WalletChainState> => {
      const c = readClient();
      const a = account as Address;
      const code = await c.getCode({ address: a });
      const deployed = !!code && code !== '0x';
      const [eth, deposit, nonce, isAcc, pkh, ...bals] = await Promise.all([
        c.getBalance({ address: a }),
        c.readContract({ address: D.official.entryPoint as Address, abi: entryPointAbi, functionName: 'balanceOf', args: [a] }),
        c.readContract({ address: D.official.entryPoint as Address, abi: entryPointAbi, functionName: 'getNonce', args: [a, 0n] }),
        c.readContract({ address: D.core.accountFactory as Address, abi: factoryAbi, functionName: 'isAccount', args: [a] }),
        deployed ? c.readContract({ address: a, abi: accountAbi, functionName: 'publicKeyHash' }) : Promise.resolve(null),
        ...TOKENS.map((t) => c.readContract({ address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [a] })),
      ]);
      return {
        deployed, isFactoryAccount: isAcc, onchainPublicKeyHash: pkh, keyMatches: !!pkh && !!publicKeyHash && pkh.toLowerCase() === publicKeyHash.toLowerCase(),
        nonce, eth, deposit, tokens: TOKENS.map((t, i) => ({ address: t.address, balance: bals[i] as bigint })),
      };
    },
  });
}

/** True only when the unlocked in-memory key is the selected wallet's key. */
export function useWalletUnlocked(wallet: StoredWallet | null) {
  const { unlocked, publicKeyHash } = useKeySession();
  return !!wallet && unlocked && publicKeyHash?.toLowerCase() === wallet.publicKeyHash.toLowerCase();
}
