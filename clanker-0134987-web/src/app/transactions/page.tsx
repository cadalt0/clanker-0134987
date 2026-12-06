'use client';
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { Address } from 'viem';
import { useAllActivity } from '@/hooks/use-pools';
import { useSelectedWallet } from '@/hooks/use-wallet';
import { useStoreVersion, useMounted } from '@/hooks/use-store';
import { walletActivity, enrich, type Activity } from '@/lib/chain/history';
import { txLog } from '@/lib/store/local';
import { readClient } from '@/lib/chain/clients';
import { D } from '@/config';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { TabsList, TabsRoot, TabsTrigger } from '@/components/ui/misc';
import { ErrorState, PageHeader, Provenance, Notice } from '@/components/common';
import { ActivityTable } from '@/components/activity-table';
import { fmtAgo, fmtTime } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { TxLink } from '@/components/common';

type Filter = 'all' | 'mldsa-op' | 'trade-auth' | 'fee' | 'eoa';
const FILTERS: { v: Filter; label: string }[] = [
  { v: 'all', label: 'All' }, { v: 'mldsa-op', label: 'ML-DSA wallet ops' }, { v: 'trade-auth', label: 'ML-DSA trade authorizations' },
  { v: 'fee', label: 'ML-DSA fee updates' }, { v: 'eoa', label: 'EOA transactions' },
];
const match = (f: Filter, a: Activity) =>
  f === 'all' ? true : f === 'mldsa-op' ? a.kind === 'mldsa-wallet-op' || a.kind === 'mldsa-wallet-swap' : f === 'trade-auth' ? !!a.tradeAuthorized : f === 'fee' ? a.kind === 'mldsa-fee-update' : a.auth === 'ECDSA (EOA transaction)';

export default function TransactionsPage() {
  const mounted = useMounted();
  const pools = useAllActivity(150);
  const { wallets } = useSelectedWallet();
  const accounts = wallets.map((w) => w.account).filter(Boolean) as Address[];
  const ops = useQuery({
    queryKey: ['wallets-activity', accounts], enabled: accounts.length > 0, refetchInterval: 30_000,
    queryFn: async () => enrich((await Promise.all(accounts.map((a) => walletActivity(a, BigInt(D.core.accountFactoryBlock))))).flat(), 100),
  });
  const [f, setF] = React.useState<Filter>('all');
  const [q, setQ] = React.useState('');
  const rows = React.useMemo(() => {
    const all = [...(pools.data ?? []), ...(ops.data ?? [])];
    const seen = new Set<string>();
    return all.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
      .filter((r) => match(f, r))
      .filter((r) => !q || [r.txHash, r.actor, r.wallet, r.pair, r.amountText].some((x) => x?.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1));
  }, [pools.data, ops.data, f, q]);

  return (
    <>
      <PageHeader title="Transactions" description="Rebuilt from Base Sepolia logs. A row is labeled ML-DSA only when the contracts prove it: an EntryPoint UserOperation from a factory-created ML-DSA account, a TradeAuthorized event, or a DynamicFeeUpdated event. Everything else is an EOA (ECDSA) transaction." />
      <Card className="mb-6">
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center">
          <TabsRoot value={f} onValueChange={(v) => setF(v as Filter)}>
            <TabsList className="h-auto flex-wrap">{FILTERS.map((x) => <TabsTrigger key={x.v} value={x.v}>{x.label}</TabsTrigger>)}</TabsList>
          </TabsRoot>
          <div className="relative w-full sm:w-72"><Search className="absolute left-3 top-3 h-4 w-4 text-subtle" /><Input aria-label="Search transactions" placeholder="Hash, address, token…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </CardHeader>
        <CardBody className="px-0 pb-1">
          {pools.error ? <div className="px-5"><ErrorState error={pools.error} retry={() => pools.refetch()} /></div> : <ActivityTable rows={rows} loading={pools.isLoading} empty="No transactions match this filter." />}
        </CardBody>
      </Card>
      {mounted && <LocalTxs />}
    </>
  );
}

function LocalTxs() {
  useStoreVersion();
  const list = txLog.list();
  const statuses = useQuery({
    queryKey: ['local-tx-status', list.map((x) => x.hash).join()], enabled: list.length > 0,
    queryFn: async () => Object.fromEntries(await Promise.all(list.slice(0, 40).map(async (t) => {
      const r = await readClient().getTransactionReceipt({ hash: t.hash }).catch(() => null);
      return [t.hash, r ? { status: r.status, gas: r.gasUsed } : null] as const;
    }))),
  });
  if (!list.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Submitted from this browser</CardTitle><Provenance kind="frontend" /></CardHeader>
      <CardBody className="px-0 pb-1">
        <Notice className="mx-5 mb-3">This list is kept only in this browser. Its status and gas are re-read from chain receipts.</Notice>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-[13px]">
          <thead><tr className="border-b border-border text-[11.5px] uppercase tracking-wider text-subtle"><th className="px-5 py-2.5 font-medium">Action</th><th className="px-3 py-2.5 font-medium">Authorization</th><th className="px-3 py-2.5 font-medium">Status (receipt)</th><th className="px-3 py-2.5 text-right font-medium">Gas</th><th className="px-3 py-2.5 font-medium">Time</th><th className="px-5 py-2.5 font-medium">Tx</th></tr></thead>
          <tbody>{list.slice(0, 40).map((t) => {
            const s = statuses.data?.[t.hash];
            return (
              <tr key={t.hash} className="border-b border-border/70 last:border-0">
                <td className="px-5 py-2.5">{t.label}</td>
                <td className="px-3 py-2.5"><Badge tone={t.kind === 'eoa-tx' ? 'neutral' : 'ok'}>{t.kind === 'eoa-tx' ? 'ECDSA (EOA transaction)' : t.kind === 'mldsa-userop' ? 'ML-DSA-44 UserOperation' : 'ML-DSA-44 fee authorization (EOA-relayed)'}</Badge></td>
                <td className="px-3 py-2.5">{s ? <Badge tone={s.status === 'success' ? 'ok' : 'bad'}>{s.status}</Badge> : <Badge tone="neutral">{t.status}</Badge>}</td>
                <td className="num px-3 py-2.5 text-right text-muted">{s?.gas ? s.gas.toLocaleString('en-US') : t.gasUsed ?? '—'}</td>
                <td className="px-3 py-2.5 text-muted" title={fmtTime(t.at)}>{fmtAgo(t.at)}</td>
                <td className="px-5 py-2.5"><TxLink hash={t.hash} /></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </CardBody>
    </Card>
  );
}
