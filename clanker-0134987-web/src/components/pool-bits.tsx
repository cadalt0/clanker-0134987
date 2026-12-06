'use client';
import Link from 'next/link';
import type { PoolState } from '@/lib/chain/pools';
import { token, POOL_SUBTITLE, type PoolConfig } from '@/config';
import { fmtNum } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { MockBadge, TokenGlyph } from '@/components/common';

export function poolPrice(s: PoolState) {
  const t0 = token(s.pool.currency0), t1 = token(s.pool.currency1);
  const usdish = /USD/.test(t0.symbol);
  return usdish ? { text: `1 ${t1.symbol} = ${fmtNum(1 / s.price1in0, 2)} ${t0.symbol}`, value: 1 / s.price1in0 } : { text: `1 ${t0.symbol} = ${fmtNum(s.price1in0, 6)} ${t1.symbol}`, value: s.price1in0 };
}

export function PoolName({ pool, link = true }: { pool: PoolConfig; link?: boolean }) {
  const t0 = token(pool.currency0), t1 = token(pool.currency1);
  const inner = (
    <span className="flex items-center gap-3">
      <span className="flex -space-x-1"><TokenGlyph symbol={t0.symbol} className="ring-2 ring-surface" /><TokenGlyph symbol={t1.symbol} className="ring-2 ring-surface" /></span>
      <span>
        <span className="block font-medium">{t0.symbol} / {t1.symbol}</span>
        <span className="block text-[12px] text-subtle">{POOL_SUBTITLE[pool.id]}</span>
      </span>
    </span>
  );
  return link ? <Link href={`/pools/${pool.id}`} className="hover:opacity-90">{inner}</Link> : inner;
}

export function ProtectionBadges({ pool }: { pool: PoolConfig }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge tone="ok">ML-DSA fee control</Badge>
      {pool.kind === 'swap-guard' ? <Badge tone="ok">&gt;$10k swaps need ML-DSA</Badge> : <Badge tone="neutral">no large-swap guard</Badge>}
      {pool.mockTokens ? <MockBadge /> : <Badge tone="info">real testnet assets</Badge>}
    </span>
  );
}
