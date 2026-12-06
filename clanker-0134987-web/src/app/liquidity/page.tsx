'use client';
import * as React from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import { POOLS, POOL_LABEL, D, PERIPHERY, token, type PoolKeyId } from '@/config';
import { usePoolState } from '@/hooks/use-pools';
import { useSelectedWallet, useWalletChainState, useWalletUnlocked } from '@/hooks/use-wallet';
import { useUserOp } from '@/hooks/use-userop';
import { useEoa } from '@/hooks/use-eoa';
import { planMint, mintUnlockData, approvalCalls, modifyLiquiditiesCall, positionsOf, decreaseUnlockData, fullRange, type PositionInfo } from '@/lib/chain/liquidity';
import type { Call } from '@/lib/chain/userop';
import { parseAmount, fmtToken } from '@/lib/format';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton, TabsList, TabsRoot, TabsTrigger } from '@/components/ui/misc';
import { AddressLink, MockBadge, Notice, PageHeader, Provenance, Row } from '@/components/common';
import { OpProgress } from '@/components/op-progress';

function LiquidityInner() {
  const sp = useSearchParams();
  const qc = useQueryClient();
  const [poolId, setPoolId] = React.useState<PoolKeyId>((POOLS.find((p) => p.id === sp.get('pool'))?.id ?? 'chainlink') as PoolKeyId);
  const pool = POOLS.find((p) => p.id === poolId)!;
  const t0 = token(pool.currency0), t1 = token(pool.currency1);
  const [mode, setMode] = React.useState<'wallet' | 'eoa'>('wallet');
  const [a0, setA0] = React.useState(''); const [a1, setA1] = React.useState('');
  const [slip, setSlip] = React.useState('1');
  const [eoaBusy, setEoaBusy] = React.useState(false);
  const st = usePoolState(poolId);
  const { wallet } = useSelectedWallet();
  const ws = useWalletChainState(wallet?.account, wallet?.publicKeyHash);
  const unlocked = useWalletUnlocked(wallet);
  const op = useUserOp(wallet?.account);
  const eoa = useEoa();
  const owner = (mode === 'wallet' ? wallet?.account : eoa.address) as Address | undefined;
  const v0 = parseAmount(a0, t0.decimals), v1 = parseAmount(a1, t1.decimals);
  const slipBps = Math.round(Number(slip) * 100);
  let plan: ReturnType<typeof planMint> | null = null; let planErr: string | null = null;
  try { if (st.data && v0 && v1) plan = planMint(pool, st.data, v0, v1, slipBps > 0 && slipBps <= 5000 ? slipBps : 100); } catch (e) { planErr = (e as Error).message; }
  const positions = useQuery({ queryKey: ['positions', owner], enabled: !!owner, refetchInterval: 30_000, queryFn: () => positionsOf(owner!, BigInt(D.core.accountFactoryBlock)) });

  async function execute(label: string, build: () => Promise<Call[]>) {
    if (mode === 'wallet') { await op.run(label, build); qc.invalidateQueries({ queryKey: ['positions'] }); return; }
    setEoaBusy(true);
    try {
      const calls = await build();
      for (const [i, c] of calls.entries()) await eoa.send({ to: c.target, data: c.data, value: c.value, label: `${label} (${i + 1}/${calls.length})`, gas: i === calls.length - 1 ? 1_500_000n : undefined });
      qc.invalidateQueries({ queryKey: ['positions'] });
    } catch { /* toasts shown */ } finally { setEoaBusy(false); }
  }

  const add = () => plan && owner && execute(`Add liquidity ${t0.symbol}/${t1.symbol}`, async () => {
    const fresh = st.data!;
    const approvals = await approvalCalls(owner, [{ address: t0.address, amount: plan!.amount0Max }, { address: t1.address, amount: plan!.amount1Max }]);
    return [...approvals, modifyLiquiditiesCall(mintUnlockData(pool, fresh, plan!, owner), BigInt(Math.floor(Date.now() / 1000) + 900))];
  });
  const remove = (p: PositionInfo) => owner && execute(`Remove position #${p.tokenId}`, async () => [
    modifyLiquiditiesCall(decreaseUnlockData(p.pool, p.tokenId, p.liquidity, 0n, 0n, owner, true), BigInt(Math.floor(Date.now() / 1000) + 900)),
  ]);

  const walletReady = mode === 'wallet' ? !!wallet?.account && unlocked && !!ws.data?.deployed : eoa.isConnected;
  const busy = mode === 'wallet' ? op.busy : eoaBusy;
  const range = fullRange(pool.tickSpacing);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,460px)_1fr]">
      <Card>
        <CardHeader><CardTitle>Add liquidity</CardTitle><Badge tone="strong">v4 PositionManager</Badge></CardHeader>
        <CardBody className="space-y-4">
          <TabsRoot value={mode} onValueChange={(v) => setMode(v as 'wallet' | 'eoa')}>
            <TabsList className="w-full"><TabsTrigger value="wallet" className="flex-1">ML-DSA smart wallet</TabsTrigger><TabsTrigger value="eoa" className="flex-1">Connected EOA</TabsTrigger></TabsList>
          </TabsRoot>
          <div><Label htmlFor="lp-pool">Pool</Label>
            <select id="lp-pool" className="h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm" value={poolId} onChange={(e) => setPoolId(e.target.value as PoolKeyId)}>
              {POOLS.map((p) => <option key={p.id} value={p.id}>{POOL_LABEL[p.id]}</option>)}
            </select></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="a0" className="flex items-center gap-1.5">{t0.symbol} max {t0.mock && <MockBadge />}</Label><Input id="a0" inputMode="decimal" value={a0} onChange={(e) => setA0(e.target.value)} placeholder="0.0" /></div>
            <div><Label htmlFor="a1" className="flex items-center gap-1.5">{t1.symbol} max {t1.mock && <MockBadge />}</Label><Input id="a1" inputMode="decimal" value={a1} onChange={(e) => setA1(e.target.value)} placeholder="0.0" /></div>
          </div>
          <div className="flex items-center gap-3"><Label htmlFor="lslip" className="mb-0">Slippage %</Label><Input id="lslip" className="h-8 w-20" value={slip} onChange={(e) => setSlip(e.target.value)} /></div>
          <div className="rounded-xl border border-border bg-bg p-3 text-[13px]">
            <Row k="Range">Full range (ticks {range.tickLower} … {range.tickUpper})</Row>
            <Row k="Liquidity (L)" provenance="derived">{plan ? plan.liquidity.toLocaleString('en-US') : '—'}</Row>
            <Row k={`Deposit ${t0.symbol}`}>{plan ? `${fmtToken(plan.amount0, t0.decimals)} (max ${fmtToken(plan.amount0Max, t0.decimals)})` : '—'}</Row>
            <Row k={`Deposit ${t1.symbol}`}>{plan ? `${fmtToken(plan.amount1, t1.decimals)} (max ${fmtToken(plan.amount1Max, t1.decimals)})` : '—'}</Row>
          </div>
          <FieldError>{planErr}</FieldError>
          {mode === 'wallet' && !wallet ? <Button asChild className="w-full"><Link href="/wallet">Create or import a smart wallet</Link></Button>
            : <Button className="w-full" size="lg" disabled={!walletReady || !plan || plan.liquidity === 0n || busy} loading={busy} onClick={add}>
              {!walletReady ? (mode === 'wallet' ? 'Unlock / deploy your smart wallet' : 'Connect an EOA') : mode === 'wallet' ? 'Sign UserOperation and add' : 'Add from EOA (several transactions)'}
            </Button>}
          <p className="text-[12px] text-subtle">The operation approves Permit2, sets a Permit2 allowance for the PositionManager, then runs MINT_POSITION + SETTLE_PAIR via <code>modifyLiquidities</code>. Smart wallets do this as one atomic batch.</p>
          {mode === 'wallet' && <OpProgress stage={op.stage} error={op.error} receipt={op.receipt} />}
        </CardBody>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader><CardTitle>Your positions</CardTitle><Provenance kind="chain" /></CardHeader>
          <CardBody>
            {!owner ? <p className="text-[13px] text-subtle">{mode === 'wallet' ? 'No smart wallet selected.' : 'Connect an EOA.'}</p>
              : positions.isLoading ? <Skeleton className="h-20 w-full" />
                : !positions.data?.length ? <p className="text-[13px] text-subtle">No open positions for <AddressLink address={owner} /> in clanker pools.</p>
                  : positions.data.map((p) => {
                    const a = token(p.pool.currency0), b = token(p.pool.currency1);
                    return (
                      <div key={p.tokenId.toString()} className="flex items-center justify-between gap-3 border-b border-border py-3 last:border-0">
                        <div>
                          <div className="text-[13.5px] font-medium">#{p.tokenId.toString()} · {a.symbol}/{b.symbol}</div>
                          <div className="text-[12px] text-subtle">L {p.liquidity.toLocaleString('en-US')} · ticks {p.tickLower} … {p.tickUpper}</div>
                        </div>
                        <Button size="sm" variant="secondary" disabled={!walletReady || busy} onClick={() => remove(p)}>Remove all</Button>
                      </div>
                    );
                  })}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Interfaces used</CardTitle></CardHeader>
          <CardBody>
            <Row k="PositionManager" provenance="chain"><AddressLink address={PERIPHERY.positionManager} /></Row>
            <Row k="Permit2"><AddressLink address={PERIPHERY.permit2} /></Row>
            <Row k="PoolManager"><AddressLink address={D.official.poolManager} /></Row>
            <Notice className="mt-3">Official Uniswap v4 periphery: <code>poolManager()</code> and <code>permit2()</code> were checked on-chain to point at the PoolManager above. PoolSwapTest and PoolModifyLiquidityTest are Uniswap test contracts and are never used by this app. Liquidity operations are not guarded by the hook. Only swaps and fee changes are.</Notice>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export default function LiquidityPage() {
  return (
    <>
      <PageHeader title="Liquidity" description="Provide liquidity through the official Uniswap v4 PositionManager, from your ML-DSA smart wallet (one atomic UserOperation) or from your EOA." />
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}><LiquidityInner /></Suspense>
    </>
  );
}
