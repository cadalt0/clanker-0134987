'use client';
import * as React from 'react';
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownUp, ShieldCheck } from 'lucide-react';
import { encodeFunctionData, type Address } from 'viem';
import { POOLS, POOL_LABEL, D, token, type PoolKeyId } from '@/config';
import { usePoolState } from '@/hooks/use-pools';
import { useSelectedWallet, useWalletChainState, useWalletUnlocked } from '@/hooks/use-wallet';
import { useUserOp } from '@/hooks/use-userop';
import { useEoa } from '@/hooks/use-eoa';
import { valuation } from '@/lib/chain/pools';
import { quoteExactIn, swapCalls, swapCallData, tradeFields, buildTradeAuthorization, onchainTradeMessage, tradeNonce, currencyIn, currencyOut } from '@/lib/chain/swap';
import { erc20Abi } from '@/lib/chain/abis';
import { readClient } from '@/lib/chain/clients';
import { ORACLE_STATUS } from '@/lib/chain/errors';
import { keySession } from '@/lib/crypto/session';
import { toHex } from '@/lib/crypto/bytes';
import { parseAmount, fmtToken, fmtUsd18, fmtFee } from '@/lib/format';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton, TabsList, TabsRoot, TabsTrigger } from '@/components/ui/misc';
import { MockBadge, Notice, PageHeader, Provenance, Row, TokenGlyph } from '@/components/common';
import { OpProgress } from '@/components/op-progress';
import { poolPrice } from '@/components/pool-bits';
import { toast } from 'sonner';

function useDebounced<T>(v: T, ms = 350) {
  const [d, setD] = React.useState(v);
  React.useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

function SwapInner() {
  const sp = useSearchParams();
  const initial = (POOLS.find((p) => p.id === sp.get('pool'))?.id ?? 'chainlink') as PoolKeyId;
  const [poolId, setPoolId] = React.useState<PoolKeyId>(initial);
  const pool = POOLS.find((p) => p.id === poolId)!;
  const [zeroForOne, setZ] = React.useState(true);
  const [amt, setAmt] = React.useState('');
  const [slip, setSlip] = React.useState('0.5');
  const [mode, setMode] = React.useState<'wallet' | 'eoa'>('wallet');
  const st = usePoolState(poolId);
  const { wallet } = useSelectedWallet();
  const ws = useWalletChainState(wallet?.account, wallet?.publicKeyHash);
  const unlocked = useWalletUnlocked(wallet);
  const op = useUserOp(wallet?.account);
  const eoa = useEoa();
  const [eoaBusy, setEoaBusy] = React.useState(false);

  const tin = token(currencyIn(pool, zeroForOne)), tout = token(currencyOut(pool, zeroForOne));
  const amountIn = parseAmount(amt, tin.decimals);
  const dAmount = useDebounced(amountIn);
  const executor = mode === 'wallet' ? (wallet?.account ?? null) : (eoa.address ?? null);

  const bal = useQuery({
    queryKey: ['bal', executor, tin.address], enabled: !!executor, refetchInterval: 15_000,
    queryFn: () => readClient().readContract({ address: tin.address, abi: erc20Abi, functionName: 'balanceOf', args: [executor as Address] }),
  });
  const quote = useQuery({
    queryKey: ['quote', poolId, zeroForOne, dAmount?.toString()], enabled: !!dAmount && dAmount > 0n && !!st.data, staleTime: 10_000,
    queryFn: () => quoteExactIn(pool, zeroForOne, dAmount!, st.data!),
  });
  const val = useQuery({
    queryKey: ['valuation', poolId, tin.address, dAmount?.toString()], enabled: !!dAmount && dAmount > 0n, refetchInterval: 20_000,
    queryFn: () => valuation(pool, tin.address, dAmount!),
  });
  const slipBps = Math.round(Number(slip) * 100);
  const slipOk = Number.isFinite(slipBps) && slipBps >= 1 && slipBps <= 5000;
  const minOut = quote.data ? (quote.data.amountOut * BigInt(10_000 - (slipOk ? slipBps : 50))) / 10_000n : null;
  const required = val.data?.applicable ? val.data.required : false;
  const oracleBad = val.data?.applicable && val.data.status !== 0;
  const amtErr = amt && amountIn === null ? `invalid amount (max ${tin.decimals} decimals)` : amountIn !== null && bal.data !== undefined && amountIn > bal.data ? 'exceeds balance' : null;

  async function swapWallet() {
    if (!wallet?.account || !amountIn || !minOut) return;
    const account = wallet.account;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
    await op.run(`Swap ${amt} ${tin.symbol} → ${tout.symbol}${required ? ' (ML-DSA trade authorization)' : ''}`, async () => {
      const params = { pool, zeroForOne, amountIn, minOut, recipient: account, deadline };
      // the contract decides: re-read the valuation right before building the operation
      const v = await valuation(pool, tin.address, amountIn);
      if (v.applicable && v.required) {
        const nonce = await tradeNonce(pool, account);
        const f = tradeFields({ ...params, account, nonce, authDeadline: deadline });
        const { message, authorization } = buildTradeAuthorization((m) => keySession.sign(m), f);
        const onchain = await onchainTradeMessage(f);
        if (onchain.toLowerCase() !== toHex(message)) throw new Error('trade message differs from hook.tradeAuthorizationMessage — refusing');
        return swapCalls({ ...params, tradeAuthorization: authorization });
      }
      return swapCalls(params);
    });
  }

  async function swapEoa() {
    if (!eoa.address || !amountIn || !minOut) return;
    setEoaBusy(true);
    try {
      const allowance = await readClient().readContract({ address: tin.address, abi: erc20Abi, functionName: 'allowance', args: [eoa.address, D.core.quantumSwapRouter as Address] });
      if (allowance < amountIn) await eoa.send({ to: tin.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [D.core.quantumSwapRouter as Address, amountIn] }), label: `EOA approve ${amt} ${tin.symbol}` });
      await eoa.send({ to: D.core.quantumSwapRouter as Address, data: swapCallData({ pool, zeroForOne, amountIn, minOut, recipient: eoa.address, deadline: BigInt(Math.floor(Date.now() / 1000) + 900) }), gas: 1_500_000n, label: `EOA swap ${amt} ${tin.symbol} → ${tout.symbol}` });
    } catch { /* toasts shown */ } finally { setEoaBusy(false); }
  }

  const canWallet = mode === 'wallet' && !!wallet?.account && unlocked && !!ws.data?.deployed;
  const blockedEoa = mode === 'eoa' && required;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,460px)_1fr]">
      <Card>
        <CardHeader><CardTitle>Protected swap</CardTitle><Badge tone="strong">QuantumSwapRouter</Badge></CardHeader>
        <CardBody className="space-y-4">
          <TabsRoot value={mode} onValueChange={(v) => setMode(v as 'wallet' | 'eoa')}>
            <TabsList className="w-full"><TabsTrigger value="wallet" className="flex-1">ML-DSA smart wallet</TabsTrigger><TabsTrigger value="eoa" className="flex-1">Connected EOA</TabsTrigger></TabsList>
          </TabsRoot>
          <div>
            <Label htmlFor="pool-sel">Pool</Label>
            <select id="pool-sel" className="h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm" value={poolId} onChange={(e) => { setPoolId(e.target.value as PoolKeyId); setZ(true); }}>
              {POOLS.map((p) => <option key={p.id} value={p.id}>{POOL_LABEL[p.id]}</option>)}
            </select>
          </div>
          <div className="rounded-xl border border-border bg-bg p-3">
            <div className="flex items-center justify-between text-[12px] text-muted"><span>You pay</span><span>Balance {bal.data !== undefined ? fmtToken(bal.data, tin.decimals, 4) : '—'}</span></div>
            <div className="mt-2 flex items-center gap-3">
              <Input aria-label="Amount in" inputMode="decimal" placeholder="0.0" value={amt} onChange={(e) => setAmt(e.target.value)} className="h-12 border-0 bg-transparent px-0 text-[24px] font-semibold focus:border-0" aria-invalid={!!amtErr} />
              <span className="flex shrink-0 items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm font-medium"><TokenGlyph symbol={tin.symbol} className="h-5 w-5" />{tin.symbol}{tin.mock && <MockBadge />}</span>
            </div>
            <div className="mt-1 flex justify-between text-[12px] text-subtle">
              <span>{val.data?.applicable ? `≈ ${fmtUsd18(val.data.usd)} (Chainlink, on-chain)` : ' '}</span>
              {bal.data !== undefined && <button className="hover:text-fg" onClick={() => setAmt(fmtToken(bal.data!, tin.decimals, tin.decimals).replace(/,/g, ''))}>Max</button>}
            </div>
          </div>
          <FieldError>{amtErr}</FieldError>
          <div className="flex justify-center -my-2"><button aria-label="Switch direction" onClick={() => setZ((z) => !z)} className="rounded-lg border border-border bg-surface-2 p-2 text-muted hover:text-fg"><ArrowDownUp className="h-4 w-4" /></button></div>
          <div className="rounded-xl border border-border bg-bg p-3">
            <div className="text-[12px] text-muted">You receive (min after slippage)</div>
            <div className="mt-2 flex items-center gap-3">
              <div className="num h-12 flex-1 truncate text-[24px] font-semibold leading-[48px]">{quote.isFetching ? <Skeleton className="mt-2 h-8 w-40" /> : quote.data ? fmtToken(quote.data.amountOut, tout.decimals, 6) : <span className="text-subtle">0.0</span>}</div>
              <span className="flex shrink-0 items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm font-medium"><TokenGlyph symbol={tout.symbol} className="h-5 w-5" />{tout.symbol}{tout.mock && <MockBadge />}</span>
            </div>
            <div className="mt-1 text-[12px] text-subtle">{minOut !== null ? `min ${fmtToken(minOut, tout.decimals, 6)} ${tout.symbol}` : ' '}{quote.data && <> · {quote.data.source === 'v4-quoter' ? 'V4Quoter (on-chain simulation)' : 'estimate'}</>}</div>
          </div>
          <div className="flex items-center gap-3">
            <Label htmlFor="slip" className="mb-0 shrink-0">Slippage %</Label>
            <Input id="slip" value={slip} onChange={(e) => setSlip(e.target.value)} inputMode="decimal" className="h-8 w-20" aria-invalid={!slipOk} />
            {[0.5, 1, 3].map((x) => <button key={x} onClick={() => setSlip(String(x))} className="rounded-md border border-border px-2 py-1 text-[12px] text-muted hover:text-fg">{x}%</button>)}
          </div>
          {quote.data?.source === 'estimate' && <Notice tone="warn">{quote.data.note} Use a wider slippage. The signed minimum output is enforced on-chain.</Notice>}

          {required && (
            <div className="rounded-xl border border-info/25 bg-info/[0.06] p-3 text-[13px]">
              <div className="flex items-center gap-2 font-medium text-fg"><ShieldCheck className="h-4 w-4 text-info" />ML-DSA trade authorization required</div>
              <p className="mt-1 text-muted">{oracleBad ? `The oracle status is ${val.data?.applicable && val.data.statusName}, so the hook fails closed and every swap needs an authorization.` : 'The contract values this swap above $10,000.'} {mode === 'wallet' ? 'Your wallet signs the exact trade (480-byte message, checked against the hook’s own encoding) together with the UserOperation.' : ''}</p>
            </div>
          )}
          {blockedEoa && <Notice tone="bad" title="An EOA cannot authorize this swap">Swaps above the threshold need an ML-DSA trade signature from a factory-created smart wallet. Switch to “ML-DSA smart wallet”.</Notice>}

          {mode === 'wallet' ? (
            !wallet ? <Button asChild className="w-full" size="lg"><Link href="/wallet">Create or import a smart wallet</Link></Button>
              : !ws.data?.deployed ? <Button asChild className="w-full" size="lg" variant="secondary"><Link href="/wallet">Deploy your smart wallet first</Link></Button>
                : !unlocked ? <Button asChild className="w-full" size="lg" variant="secondary"><Link href="/wallet">Unlock ML-DSA key</Link></Button>
                  : <Button className="w-full" size="lg" disabled={!canWallet || !amountIn || !minOut || !!amtErr || !slipOk || op.busy} loading={op.busy} onClick={swapWallet}>{required ? 'Sign trade + UserOperation and swap' : 'Sign UserOperation and swap'}</Button>
          ) : (
            !eoa.isConnected ? <Button className="w-full" size="lg" variant="secondary" onClick={() => toast.info('Use “Connect wallet” in the top bar')}>Connect an EOA</Button>
              : <Button className="w-full" size="lg" disabled={blockedEoa || !amountIn || !minOut || !!amtErr || !slipOk} loading={eoaBusy} onClick={swapEoa}>Swap from EOA (ECDSA transaction)</Button>
          )}
          {mode === 'eoa' && <p className="text-[12px] text-subtle">EOA swaps are ordinary ECDSA-signed transactions and are labeled as such everywhere. They are allowed only below the threshold.</p>}
          {mode === 'wallet' && <OpProgress stage={op.stage} error={op.error} receipt={op.receipt} />}
        </CardBody>
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader><CardTitle>Authorization check</CardTitle><Provenance kind="chain" /></CardHeader>
          <CardBody>
            {pool.kind !== 'swap-guard' ? <Notice>This original pool has no large-swap guard. Swaps of any size are unrestricted. Its fees are still ML-DSA controlled.</Notice> : (
              <>
                <Row k="Valuation (valuer.usdValue)" provenance="chain">{val.data?.applicable ? fmtUsd18(val.data.usd) : '—'}</Row>
                <Row k="Oracle status" provenance="chain">{val.data?.applicable ? <Badge tone={val.data.status === 0 ? 'ok' : 'bad'}>{ORACLE_STATUS[val.data.status]}</Badge> : '—'}</Row>
                <Row k="Threshold">$10,000.00 per swap (strictly greater requires authorization)</Row>
                <Row k="Trade authorization">{!val.data ? '—' : required ? <Badge tone="info">required</Badge> : <Badge tone="neutral">not required</Badge>}</Row>
                <Row k="Pool fee" provenance="chain">{st.data ? fmtFee(st.data.currentFee) : '…'}</Row>
                <Row k="Pool price" provenance="chain">{st.data ? poolPrice(st.data).text : '…'}</Row>
              </>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>What is and isn’t protected</CardTitle></CardHeader>
          <CardBody className="space-y-3 text-[13px] leading-relaxed text-muted">
            <p><span className="text-fg">The contract decides.</span> This page reads the same <code>usdValue</code> the hook evaluates after the swap, using the actual input amount. If the two ever disagree, the hook wins and the swap reverts.</p>
            <p><span className="text-fg">Oracle failure.</span> If a Chainlink feed is stale, unavailable, non-positive or otherwise invalid, the valuation is not OK and the hook requires an ML-DSA authorization for <em>every</em> swap (fail-closed). EOAs can then not trade at all, and wallets must sign each trade.</p>
            <p><span className="text-fg">Per-swap only.</span> The threshold applies to each swap on its own. Splitting a large trade into several sub-$10,000 swaps is <b>not</b> prevented.</p>
            <p><span className="text-fg">Exact input only.</span> This UI submits exact-input swaps with a signed minimum output.</p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export default function SwapPage() {
  return (
    <>
      <PageHeader title="Swap" description="Swaps go through the QuantumSwapRouter, the hook's trusted router. Above $10,000 the hook requires an ML-DSA-44 trade authorization from a smart wallet." />
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}><SwapInner /></Suspense>
    </>
  );
}
