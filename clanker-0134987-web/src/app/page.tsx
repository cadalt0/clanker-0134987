'use client';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { POOLS, D } from '@/config';
import { useAllPoolStates, useAllActivity } from '@/hooks/use-pools';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { Badge } from '@/components/ui/badge';
import { ErrorState, PageHeader, Stat, Provenance, AddressLink } from '@/components/common';
import { PoolName, ProtectionBadges, poolPrice } from '@/components/pool-bits';
import { ActivityTable } from '@/components/activity-table';
import { fmtFee, fmtCompact } from '@/lib/format';
import { Button } from '@/components/ui/button';

export default function Overview() {
  const pools = useAllPoolStates();
  const act = useAllActivity(40);
  const rows = act.data ?? [];
  const mldsaSwaps = rows.filter((r) => r.kind === 'mldsa-wallet-swap').length;
  const authorized = rows.filter((r) => r.tradeAuthorized).length;
  const eoaSwaps = rows.filter((r) => r.kind.startsWith('eoa')).length;
  const feeUpdates = rows.filter((r) => r.kind === 'mldsa-fee-update').length;
  const eth = pools.data?.find((p) => p.pool.id === 'chainlink')?.feeds.find((f) => /ETH/.test(f.description));

  return (
    <>
      <PageHeader
        title="Overview"
        description="Uniswap v4 pools whose fee changes and large swaps are authorized by ML-DSA-44 (FIPS 204) signatures, verified on-chain. Every number on this page is read from Base Sepolia."
        actions={<><Button variant="secondary" asChild><Link href="/wallet">Smart wallet</Link></Button><Button asChild><Link href="/swap">Swap <ArrowRight className="h-4 w-4" /></Link></Button></>}
      />

      <Card className="mb-6">
        <CardBody className="grid grid-cols-2 gap-6 pt-5 md:grid-cols-5">
          <Stat label="Protected pools" value={POOLS.length} sub="official v4 PoolManager" provenance="chain" />
          <Stat label="ETH / USD (Chainlink)" value={eth ? `$${(Number(eth.answer) / 10 ** eth.decimals).toFixed(2)}` : <Skeleton className="h-7 w-24" />} sub={eth ? `updated ${Math.round(eth.ageSeconds / 60)} min ago${eth.stale ? ' · STALE' : ''}` : ' '} provenance="chain" />
          <Stat label="ML-DSA wallet swaps" value={act.isLoading ? <Skeleton className="h-7 w-12" /> : mldsaSwaps} sub={`${authorized} with trade authorization`} provenance="chain" />
          <Stat label="EOA swaps" value={act.isLoading ? <Skeleton className="h-7 w-12" /> : eoaSwaps} sub="ECDSA-signed, not ML-DSA" provenance="chain" />
          <Stat label="ML-DSA fee updates" value={act.isLoading ? <Skeleton className="h-7 w-12" /> : feeUpdates} sub="in the latest activity" provenance="chain" />
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader><CardTitle>Pools</CardTitle><Provenance kind="chain" /></CardHeader>
        <CardBody className="px-0 pb-1">
          {pools.error && <div className="px-5"><ErrorState error={pools.error} retry={() => pools.refetch()} /></div>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <thead><tr className="border-b border-border text-[11.5px] uppercase tracking-wider text-subtle">
                <th className="px-5 py-2.5 font-medium">Pool</th><th className="px-3 py-2.5 font-medium">Price</th><th className="px-3 py-2.5 font-medium">LP fee</th>
                <th className="px-3 py-2.5 font-medium">Active liquidity (L)</th><th className="px-3 py-2.5 font-medium">Protection</th><th className="px-5 py-2.5" />
              </tr></thead>
              <tbody>
                {(pools.data ?? POOLS.map(() => null)).map((s, i) => (
                  <tr key={s?.pool.id ?? i} className="border-b border-border/70 last:border-0 hover:bg-surface-2/60">
                    <td className="px-5 py-3">{s ? <PoolName pool={s.pool} /> : <Skeleton className="h-8 w-48" />}</td>
                    <td className="num px-3 py-3">{s ? poolPrice(s).text : <Skeleton className="h-4 w-32" />}</td>
                    <td className="num px-3 py-3">{s ? fmtFee(s.currentFee) : <Skeleton className="h-4 w-12" />}</td>
                    <td className="num px-3 py-3 text-muted">{s ? fmtCompact(s.liquidity) : <Skeleton className="h-4 w-28" />}</td>
                    <td className="px-3 py-3">{s ? <ProtectionBadges pool={s.pool} /> : <Skeleton className="h-5 w-40" />}</td>
                    <td className="px-5 py-3 text-right">{s && <Link href={`/pools/${s.pool.id}`} className="text-muted hover:text-fg"><ArrowRight className="ml-auto h-4 w-4" /></Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Recent pool activity</CardTitle><Link href="/transactions" className="text-[12.5px] text-muted hover:text-fg">All transactions →</Link></CardHeader>
          <CardBody className="px-0 pb-1">{act.error ? <div className="px-5"><ErrorState error={act.error} retry={() => act.refetch()} /></div> : <ActivityTable rows={rows.slice(0, 8)} loading={act.isLoading} compact />}</CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>How authorization works</CardTitle></CardHeader>
          <CardBody className="space-y-4 text-[13px] leading-relaxed text-muted">
            <p><span className="text-fg">Fee changes</span> require an ML-DSA-44 signature from each hook’s immutable operator key. Any EOA may relay it; the EOA cannot alter it.</p>
            <p><span className="text-fg">Swaps above $10,000</span> (valued by Chainlink) must come from an ML-DSA smart wallet through the QuantumSwapRouter with a signed trade authorization. If the oracle is stale or failing, every swap through the guarded pools needs one (fail-closed).</p>
            <p><span className="text-fg">Smart wallets</span> are ERC-4337 accounts whose only signer is an ML-DSA-44 key. There is no ECDSA fallback, recovery or rotation.</p>
            <div className="flex flex-wrap gap-2 pt-1"><Badge tone="strong">EntryPoint v0.7</Badge><Badge tone="strong">FIPS 204</Badge><Badge tone="strong">Uniswap v4</Badge></div>
            <div className="text-[12px]">Factory <AddressLink address={D.core.accountFactory} /> · Router <AddressLink address={D.core.quantumSwapRouter} /></div>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
