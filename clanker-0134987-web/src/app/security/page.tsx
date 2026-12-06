'use client';
import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, XCircle, Download, Lock, ExternalLink } from 'lucide-react';
import type { Address } from 'viem';
import { D, POOLS, explorerAddr } from '@/config';
import { useSelectedWallet, useWalletChainState, useWalletUnlocked } from '@/hooks/use-wallet';
import { useKeySession, useStoreVersion, useMounted } from '@/hooks/use-store';
import { integrityChecks } from '@/lib/chain/integrity';
import { walletActivity } from '@/lib/chain/history';
import { getLogsChunked } from '@/lib/chain/logs';
import { swapGuardAbi } from '@/lib/chain/abis';
import { keySession } from '@/lib/crypto/session';
import { attemptLog } from '@/lib/store/local';
import { fingerprint, fmtAgo, fmtUsd18 } from '@/lib/format';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { AddressLink, ErrorState, HexValue, Notice, PageHeader, Provenance, Row, TxLink } from '@/components/common';
import { downloadJson } from '@/components/wallet/create-wallet';

export default function SecurityPage() {
  const mounted = useMounted();
  useStoreVersion();
  const { wallet } = useSelectedWallet();
  const st = useWalletChainState(wallet?.account, wallet?.publicKeyHash);
  const unlocked = useWalletUnlocked(wallet);
  const ks = useKeySession();
  const checks = useQuery({ queryKey: ['integrity'], queryFn: integrityChecks, staleTime: 60_000 });
  const acct = wallet?.account as Address | undefined;
  const auths = useQuery({
    queryKey: ['trade-auths', acct], enabled: !!acct,
    queryFn: async () => (await Promise.all(POOLS.filter((p) => p.kind === 'swap-guard').map(async (p) =>
      (await getLogsChunked({ address: p.hook, abi: swapGuardAbi, eventName: 'TradeAuthorized', args: { account: acct }, fromBlock: BigInt(p.deployBlock) })).map((l) => ({ pool: p.id, ...l }))))).flat(),
  });
  const ops = useQuery({ queryKey: ['wallet-activity-sec', acct], enabled: !!acct && !!st.data?.deployed, queryFn: () => walletActivity(acct!, BigInt(D.core.accountFactoryBlock)) });
  const failedOnchain = (ops.data ?? []).filter((o) => o.status === 'failed');
  const attempts = mounted ? attemptLog.list() : [];

  return (
    <>
      <PageHeader title="Security Center" description="What is enforced on-chain, what is only known to this browser, and how to check it. Connecting a wallet does not make anything secure, and this page never says so." />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Signature scheme</CardTitle></CardHeader>
            <CardBody>
              <Row k="Algorithm">ML-DSA-44 (Module-Lattice Digital Signature Algorithm)</Row>
              <Row k="Standard"><a className="inline-flex items-center gap-1 hover:underline" href="https://csrc.nist.gov/pubs/fips/204/final" target="_blank" rel="noreferrer noopener">NIST FIPS 204 (Aug 2024) <ExternalLink className="h-3 w-3" /></a> · security category 2</Row>
              <Row k="Mode">Pure ML-DSA, empty context string (HashML-DSA and contexts are rejected on-chain)</Row>
              <Row k="Sizes">public key 1,312 B · signature 2,420 B · seed 32 B</Row>
              <Row k="On-chain verifier" provenance="chain"><span className="inline-flex items-center gap-1">MLDSA44Verifier <AddressLink address={D.core.verifier} /></span></Row>
              <Row k="Browser signer" provenance="frontend">@noble/post-quantum 0.7.1 (same as the tested CLI signer)</Row>
              <Row k="ECDSA fallback">None. Wallet operations, trade authorizations and fee updates accept ML-DSA-44 only.</Row>
              <Row k="Recovery / rotation">None by design. Keys are permanent.</Row>
            </CardBody>
          </Card>

          <Card>
            <CardHeader><CardTitle>On-chain integrity checks</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody>
              {checks.error ? <ErrorState error={checks.error} retry={() => checks.refetch()} /> : !checks.data ? <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div> : checks.data.map((c) => (
                <div key={c.name} className="flex items-start gap-3 border-b border-border py-2.5 last:border-0">
                  {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="pass" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-label="fail" />}
                  <div className="min-w-0"><div className="text-[13px]">{c.name}</div><div className="truncate font-mono text-[11.5px] text-subtle">{c.detail}</div></div>
                </div>
              ))}
            </CardBody>
          </Card>

          <Card>
            <CardHeader><CardTitle>Contract source verification</CardTitle><Provenance kind="frontend" /></CardHeader>
            <CardBody className="px-0 pb-1">
              <p className="px-5 pb-3 text-[12.5px] text-muted">Reported by the deployment registry (<code>deployments/base-sepolia-wallet.json</code>), not re-checked live. Open the explorer link to confirm.</p>
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[13px]">
                <thead><tr className="border-b border-border text-[11.5px] uppercase tracking-wider text-subtle"><th className="px-5 py-2 font-medium">Contract</th><th className="px-3 py-2 font-medium">Address</th><th className="px-3 py-2 font-medium">Blockscout source</th><th className="px-5 py-2 font-medium">Runtime bytecode</th></tr></thead>
                <tbody>{Object.entries(D.contractVerification).filter(([n]) => !/fault|FaultInjectable/i.test(n)).map(([name, v]) => (
                  <tr key={name} className="border-b border-border/70 last:border-0">
                    <td className="px-5 py-2">{name.replace(/_/g, ' ')}</td>
                    <td className="px-3 py-2"><AddressLink address={v.address} /></td>
                    <td className="px-3 py-2">{v.blockscout ? <Badge tone={/VERIFIED/.test(v.blockscout) ? 'ok' : 'warn'}>{v.blockscout.replace(/_/g, ' ').toLowerCase()}</Badge> : <span className="text-subtle">—</span>}</td>
                    <td className="px-5 py-2">{v.runtimeBytecode ? <span className="text-[12px] text-muted">{v.runtimeBytecode.replace(/_/g, ' ').toLowerCase()}</span> : '—'}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Your smart wallet</CardTitle></CardHeader>
            <CardBody>
              {!mounted ? <Skeleton className="h-40 w-full" /> : !wallet ? <p className="text-[13px] text-muted">No wallet in this browser. <Link className="text-fg underline" href="/wallet">Create or import one</Link>.</p> : (
                <>
                  <Row k="Address"><AddressLink address={wallet.account} /></Row>
                  <Row k="Fingerprint" provenance="frontend"><span className="font-mono text-[12px]">{fingerprint(wallet.publicKeyHash)}</span></Row>
                  <Row k="Deployed" provenance="chain">{st.data ? (st.data.deployed ? 'yes' : 'no') : '…'}</Row>
                  <Row k="Factory-created" provenance="chain">{st.data ? (st.data.isFactoryAccount ? 'yes' : 'no') : '…'}</Row>
                  <Row k="On-chain key = local key" provenance="chain">{st.data ? (st.data.deployed ? (st.data.keyMatches ? <Badge tone="ok">match</Badge> : <Badge tone="bad">mismatch</Badge>) : 'not deployed') : '…'}</Row>
                  <Row k="EntryPoint nonce" provenance="chain">{st.data?.nonce.toString() ?? '…'}</Row>
                  <Row k="Key in memory" provenance="frontend">{unlocked ? <Badge tone="ok">unlocked</Badge> : <Badge tone="neutral">locked</Badge>}</Row>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => downloadJson(`clanker-0134987-mldsa-wallet-${(wallet.account ?? '').slice(2, 10)}.encrypted.json`, wallet.record)}><Download className="h-4 w-4" />Export encrypted backup</Button>
                    <Button size="sm" variant="ghost" asChild><Link href="/wallet">Import</Link></Button>
                    {ks.unlocked && <Button size="sm" variant="danger" onClick={() => keySession.lock()}><Lock className="h-4 w-4" />Lock now</Button>}
                  </div>
                </>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader><CardTitle>Trade authorizations</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody>
              {!acct ? <p className="text-[13px] text-subtle">No wallet selected.</p> : auths.isLoading ? <Skeleton className="h-16 w-full" /> : !auths.data?.length ? <p className="text-[13px] text-subtle">No TradeAuthorized events for this wallet.</p> : auths.data.map((a) => (
                <div key={a.transactionHash + a.logIndex} className="flex items-center justify-between border-b border-border py-2 text-[13px] last:border-0">
                  <span>nonce {String(a.args.nonce)} · {fmtUsd18(a.args.usdValue as bigint)} · {a.pool}</span><TxLink hash={a.transactionHash} />
                </div>
              ))}
            </CardBody>
          </Card>

          <Card>
            <CardHeader><CardTitle>Failed attempts</CardTitle></CardHeader>
            <CardBody className="space-y-4">
              <div>
                <div className="mb-1 flex items-center gap-2 text-[12.5px] text-muted">Reverted UserOperations <Provenance kind="chain" /></div>
                {!failedOnchain.length ? <p className="text-[13px] text-subtle">None.</p> : failedOnchain.map((f) => <div key={f.id} className="flex justify-between text-[13px]"><span>{f.amountText}</span><TxLink hash={f.txHash} /></div>)}
              </div>
              <div>
                <div className="mb-1 flex items-center gap-2 text-[12.5px] text-muted">Rejected before reaching the chain <Provenance kind="frontend" /></div>
                <p className="mb-2 text-[12px] text-subtle">Invalid signatures, expired windows and simulation failures are refused by the bundler or the RPC and leave no on-chain trace. Only this browser’s attempts are listed.</p>
                {!attempts.length ? <p className="text-[13px] text-subtle">None recorded in this browser.</p> : (
                  <>
                    {attempts.slice(0, 8).map((a, i) => <div key={i} className="border-b border-border py-1.5 text-[12.5px] last:border-0"><span className="text-muted">{fmtAgo(a.at)} · {a.kind}</span><div className="break-words text-fg">{a.error}</div></div>)}
                    <Button size="sm" variant="ghost" className="mt-2" onClick={() => attemptLog.clear()}>Clear local log</Button>
                  </>
                )}
              </div>
            </CardBody>
          </Card>

          <Notice tone="warn" title="Threat model notes">
            The key exists in plaintext in this tab’s memory while unlocked. A compromised browser, extension or device can steal it. JavaScript cannot guarantee that memory is wiped. Locking overwrites the buffers the app controls. Each check is labeled On-chain, Derived or Frontend-only. Only On-chain items are enforced by the contracts.
          </Notice>
          <div className="text-[12px] text-subtle">Explorer: <a className="underline" href={explorerAddr(D.core.accountFactory)} target="_blank" rel="noreferrer noopener">BaseScan</a> · <a className="underline" href={`${D.blockscout}/address/${D.core.accountFactory}`} target="_blank" rel="noreferrer noopener">Blockscout</a></div>
        </div>
      </div>
    </>
  );
}
