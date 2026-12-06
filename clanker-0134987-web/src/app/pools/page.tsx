'use client';
import Link from 'next/link';
import { useAllPoolStates } from '@/hooks/use-pools';
import { PageHeader, ErrorState, Notice, Stat } from '@/components/common';
import { Card, CardBody } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { PoolName, ProtectionBadges, poolPrice } from '@/components/pool-bits';
import { POOLS } from '@/config';
import { fmtFee } from '@/lib/format';

export default function PoolsPage() {
  const q = useAllPoolStates();
  return (
    <>
      <PageHeader title="Pools" description="Each pool has its own immutable hook instance. Fault-injection test pools exist on-chain but are never offered here." />
      {q.error && <ErrorState error={q.error} retry={() => q.refetch()} />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(q.data ?? POOLS.map(() => null)).map((s, i) => (
          <Link key={s?.pool.id ?? i} href={s ? `/pools/${s.pool.id}` : '#'} className="block">
            <Card className="h-full transition-colors hover:border-border-strong">
              <CardBody className="space-y-5 pt-5">
                {s ? <PoolName pool={s.pool} link={false} /> : <Skeleton className="h-9 w-48" />}
                <div className="grid grid-cols-2 gap-4">
                  <Stat label="Price" value={s ? <span className="text-[15px]">{poolPrice(s).text}</span> : <Skeleton className="h-6 w-28" />} />
                  <Stat label="LP fee" value={s ? fmtFee(s.currentFee) : <Skeleton className="h-6 w-14" />} sub={s ? `range ${fmtFee(s.minFee)}–${fmtFee(s.maxFee)}` : ' '} />
                </div>
                {s && <ProtectionBadges pool={s.pool} />}
              </CardBody>
            </Card>
          </Link>
        ))}
      </div>
      <Notice className="mt-6" title="Pool choice and limitations">
        The <b>qUSD/qETH</b> pool uses worthless mock tokens priced by the genuine Chainlink USDC/USD and ETH/USD feeds. That makes it possible to test the $10,000 threshold. The <b>USDC/WETH</b> pool uses real testnet assets but holds only a few dollars of liquidity. The <b>original</b> pool predates the large-swap guard and only has ML-DSA fee control.
      </Notice>
    </>
  );
}
