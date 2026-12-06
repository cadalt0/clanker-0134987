'use client';
import * as React from 'react';
import Link from 'next/link';
import type { Activity } from '@/lib/chain/history';
import { KIND_LABEL } from '@/lib/chain/history';
import { POOL_LABEL, type PoolKeyId } from '@/config';
import { fmtAgo, fmtTime } from '@/lib/format';
import { AddressLink, TxLink } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/misc';
import { Tip } from '@/components/ui/misc';

export function AuthBadge({ auth }: { auth: string }) {
  const mldsa = auth.startsWith('ML-DSA');
  return <Badge tone={mldsa ? 'ok' : 'neutral'} className="text-[11.5px]">{auth}</Badge>;
}

export function ActivityTable({ rows, loading, showPool = true, empty = 'No activity yet.', compact }: { rows?: Activity[]; loading?: boolean; showPool?: boolean; empty?: string; compact?: boolean }) {
  if (loading) return <div className="space-y-2 p-5">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>;
  if (!rows?.length) return <div className="px-5 py-10 text-center text-[13px] text-subtle">{empty}</div>;
  if (compact) return (
    <ul>
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-4 border-b border-border/70 px-5 py-3 text-[13px] last:border-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{KIND_LABEL[r.kind]}</span><AuthBadge auth={r.auth} /></div>
            <div className="num mt-0.5 truncate text-[12.5px] text-muted">{r.amountText}{r.poolId ? ` · ${POOL_LABEL[r.poolId as PoolKeyId]}` : ''}</div>
          </div>
          <div className="shrink-0 text-right text-[12px] text-subtle"><div><TxLink hash={r.txHash} chars={4} /></div><div className="mt-0.5">{fmtAgo(r.timestamp)}</div></div>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-border text-[11.5px] uppercase tracking-wider text-subtle">
            <th className="px-5 py-2.5 font-medium">Type</th>
            {showPool && <th className="px-3 py-2.5 font-medium">Pool / wallet</th>}
            <th className="px-3 py-2.5 font-medium">Pair · amount</th>
            <th className="px-3 py-2.5 font-medium">Authorization</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium text-right">Gas</th>
            <th className="px-3 py-2.5 font-medium">Time</th>
            <th className="px-5 py-2.5 font-medium">Tx</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/70 last:border-0 hover:bg-surface-2/60">
              <td className="px-5 py-2.5">
                <div className="font-medium">{KIND_LABEL[r.kind]}</div>
                {r.actor && <div className="mt-0.5 text-[12px] text-subtle"><AddressLink address={r.actor} /></div>}
              </td>
              {showPool && (
                <td className="px-3 py-2.5 text-muted">
                  {r.poolId ? <Link className="hover:text-fg hover:underline" href={`/pools/${r.poolId}`}>{POOL_LABEL[r.poolId as PoolKeyId] ?? r.poolId}</Link> : r.wallet ? <AddressLink address={r.wallet} /> : '—'}
                </td>
              )}
              <td className="num px-3 py-2.5">{r.amountText ?? '—'}{r.detail && <div className="truncate text-[11.5px] text-subtle max-w-[260px]" title={r.detail}>{r.detail}</div>}</td>
              <td className="px-3 py-2.5"><AuthBadge auth={r.auth} />{r.tradeAuthorized && <div className="mt-1 text-[11.5px] text-subtle">trade nonce {r.tradeAuthorized.nonce.toString()}</div>}</td>
              <td className="px-3 py-2.5"><Badge tone={r.status === 'success' ? 'ok' : 'bad'}>{r.status}</Badge></td>
              <td className="num px-3 py-2.5 text-right text-muted">{r.gasUsed ? r.gasUsed.toLocaleString('en-US') : '—'}</td>
              <td className="px-3 py-2.5 text-muted"><Tip content={fmtTime(r.timestamp)}><span>{fmtAgo(r.timestamp)}</span></Tip></td>
              <td className="px-5 py-2.5"><TxLink hash={r.txHash} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
