'use client';
import { useQuery } from '@tanstack/react-query';
import { POOLS, pool as poolById } from '@/config';
import { readPoolState } from '@/lib/chain/pools';
import { poolActivity, feeHistory, enrich, allPoolActivity } from '@/lib/chain/history';

export const usePoolState = (id: string) =>
  useQuery({ queryKey: ['pool-state', id], queryFn: () => readPoolState(poolById(id)), refetchInterval: 15_000, staleTime: 10_000 });

export const useAllPoolStates = () =>
  useQuery({ queryKey: ['pool-states'], queryFn: () => Promise.all(POOLS.map((p) => readPoolState(p))), refetchInterval: 20_000, staleTime: 10_000 });

export const usePoolActivity = (id: string, limit = 60) =>
  useQuery({ queryKey: ['pool-activity', id, limit], queryFn: async () => enrich(await poolActivity(poolById(id)), limit), refetchInterval: 30_000, staleTime: 20_000 });

export const useAllActivity = (limit = 120) =>
  useQuery({ queryKey: ['all-activity', limit], queryFn: async () => enrich(await allPoolActivity(), limit), refetchInterval: 30_000, staleTime: 20_000 });

export const useFeeHistory = (id: string) =>
  useQuery({
    queryKey: ['fee-history', id],
    queryFn: async () => {
      const pts = await feeHistory(poolById(id));
      const { readClient } = await import('@/lib/chain/clients');
      const c = readClient();
      const withTs = await Promise.all(pts.map(async (p) => ({ ...p, timestamp: Number((await c.getBlock({ blockNumber: p.blockNumber })).timestamp) })));
      return withTs;
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
