'use client';
import { use } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { POOLS, D, token, poolKeyOf } from '@/config';
import { usePoolState, usePoolActivity, useFeeHistory } from '@/hooks/use-pools';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { Badge, Dot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AddressLink, ErrorState, HexValue, Notice, PageHeader, Provenance, Row, Stat } from '@/components/common';
import { PoolName, ProtectionBadges, poolPrice } from '@/components/pool-bits';
import { ActivityTable } from '@/components/activity-table';
import { FeeChart } from '@/components/charts/fee-chart';
import { FeeManagement } from '@/components/fee-management';
import { fmtFee, fmtCompact } from '@/lib/format';

export default function PoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const pool = POOLS.find((p) => p.id === id);
  if (!pool) notFound();
  const st = usePoolState(id);
  const act = usePoolActivity(id, 50);
  const fees = useFeeHistory(id);
  const s = st.data;
  const t0 = token(pool.currency0), t1 = token(pool.currency1);
  const rows = act.data ?? [];

  return (
    <>
      <Link href="/pools" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg"><ArrowLeft className="h-3.5 w-3.5" />Pools</Link>
      <PageHeader title={`${t0.symbol} / ${t1.symbol}`} description={<span className="flex flex-col gap-2"><PoolName pool={pool} link={false} /><ProtectionBadges pool={pool} /></span>}
        actions={<><Button variant="secondary" asChild><Link href={`/liquidity?pool=${id}`}>Add liquidity</Link></Button><Button asChild><Link href={`/swap?pool=${id}`}>Swap</Link></Button></>} />
      {st.error && <ErrorState error={st.error} retry={() => st.refetch()} />}

      <Card className="mb-6">
        <CardBody className="grid grid-cols-2 gap-6 pt-5 md:grid-cols-4">
          <Stat label="Pool price" value={s ? poolPrice(s).text : <Skeleton className="h-7 w-40" />} sub={s ? `tick ${s.tick}` : ' '} provenance="chain" />
          <Stat label="LP fee (dynamic)" value={s ? fmtFee(s.currentFee) : <Skeleton className="h-7 w-16" />} sub={s ? `${s.feeNonce} ML-DSA updates` : ' '} provenance="chain" />
          <Stat label="Active liquidity (L)" value={s ? fmtCompact(s.liquidity) : <Skeleton className="h-7 w-28" />} sub="in-range liquidity units" provenance="chain" />
          <Stat label="Swaps (recent window)" value={act.isLoading ? <Skeleton className="h-7 w-10" /> : rows.filter((r) => r.kind.includes('swap')).length} sub={`${rows.filter((r) => r.tradeAuthorized).length} ML-DSA trade-authorized`} provenance="chain" />
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Fee history</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody>
              {s && fees.data ? (
                <FeeChart points={fees.data} initialFee={3000} initialTs={fees.data[0]?.timestamp ? fees.data[0].timestamp - 3600 : s.blockTimestamp - 86400} currentFee={s.currentFee} nowTs={s.blockTimestamp} />
              ) : <Skeleton className="h-[220px] w-full" />}
              <p className="mt-2 text-[12px] text-subtle">From DynamicFeeUpdated events (each is emitted only after on-chain ML-DSA verification). The initial fee of 0.30% comes from the deployment configuration.</p>
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Swaps and fee updates</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody className="px-0 pb-1">{act.error ? <div className="px-5"><ErrorState error={act.error} retry={() => act.refetch()} /></div> : <ActivityTable rows={rows} loading={act.isLoading} showPool={false} empty="No swaps or fee updates found for this pool." />}</CardBody>
          </Card>
        </div>
        <div className="space-y-6">
          {s ? <FeeManagement state={s} /> : <Skeleton className="h-[420px] w-full rounded-2xl" />}
          <Card>
            <CardHeader><CardTitle>Swap authorization</CardTitle></CardHeader>
            <CardBody>
              {pool.kind === 'swap-guard' ? (
                <>
                  <Row k="Threshold" provenance="chain">{s?.thresholdUsd ? `$${(s.thresholdUsd / 10n ** 18n).toLocaleString('en-US')} per swap` : '…'}</Row>
                  <Row k="Trusted router" provenance="chain"><AddressLink address={s?.trustedRouter} /></Row>
                  <Row k="Account factory" provenance="chain"><AddressLink address={s?.accountFactory} /></Row>
                  <Row k="USD valuer" provenance="chain"><AddressLink address={s?.valuer} /></Row>
                  {s?.feeds.map((f) => (
                    <Row key={f.address} k={<span className="flex items-center gap-2"><Dot tone={f.stale ? 'bad' : 'ok'} />{f.description}</span>} provenance="chain">
                      <span className="num">${(Number(f.answer) / 10 ** f.decimals).toLocaleString('en-US', { maximumFractionDigits: 4 })}</span>
                      <div className="text-[11.5px] text-subtle">{Math.round(f.ageSeconds / 60)} min old · limit {Math.round((f.maxStaleness ?? 0) / 60)} min{f.stale ? ' · STALE' : ''}</div>
                    </Row>
                  ))}
                  <Notice className="mt-3" title="Per-swap threshold">Each swap is valued on its own. Several swaps below $10,000 are not aggregated. Splitting a trade is not prevented.</Notice>
                </>
              ) : <Notice title="No large-swap guard">This original hook only enforces ML-DSA fee authorization. Swaps of any size are unrestricted.</Notice>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Contracts</CardTitle></CardHeader>
            <CardBody>
              <Row k="Pool ID"><HexValue value={pool.poolId} className="max-w-[200px]" /></Row>
              <Row k="Hook"><AddressLink address={pool.hook} /></Row>
              <Row k="PoolManager"><AddressLink address={D.official.poolManager} /></Row>
              <Row k={t0.symbol}><span className="inline-flex items-center gap-1">{t0.mock && <Badge tone="warn" className="text-[10.5px]">MOCK</Badge>}<AddressLink address={t0.address} /></span></Row>
              <Row k={t1.symbol}><span className="inline-flex items-center gap-1">{t1.mock && <Badge tone="warn" className="text-[10.5px]">MOCK</Badge>}<AddressLink address={t1.address} /></span></Row>
              <Row k="Fee / tick spacing"><span className="font-mono text-[12px]">0x{poolKeyOf(pool).fee.toString(16)} (dynamic) · {pool.tickSpacing}</span></Row>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
