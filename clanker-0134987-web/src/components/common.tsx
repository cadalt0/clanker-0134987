'use client';
import * as React from 'react';
import { Check, Copy, ExternalLink, ShieldCheck, Monitor, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { explorerAddr, explorerTx } from '@/config';
import { short } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Tip } from '@/components/ui/misc';

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      aria-label={`${label}: ${value}`}
      className={cn('inline-flex h-6 w-6 items-center justify-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg', className)}
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); toast.success('Copied to clipboard'); setTimeout(() => setDone(false), 1200); }
        catch { toast.error('Clipboard unavailable'); }
      }}
    >
      {done ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

export function AddressLink({ address, chars = 4, full, className }: { address?: string | null; chars?: number; full?: boolean; className?: string }) {
  if (!address) return <span className="text-subtle">—</span>;
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap font-mono text-[12.5px]', className)}>
      <a href={explorerAddr(address)} target="_blank" rel="noreferrer noopener" className="text-fg hover:underline" title={address}>{full ? address : short(address, chars)}</a>
      <CopyButton value={address} label="Copy address" />
    </span>
  );
}

export function TxLink({ hash, chars = 6 }: { hash?: string | null; chars?: number }) {
  if (!hash) return <span className="text-subtle">—</span>;
  return (
    <a href={explorerTx(hash)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-mono text-[12.5px] text-fg hover:underline" title={hash}>
      {short(hash, chars)} <ExternalLink className="h-3 w-3 text-subtle" aria-hidden />
    </a>
  );
}

export function HexValue({ value, className }: { value?: string | null; className?: string }) {
  if (!value) return <span className="text-subtle">—</span>;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1', className)}>
      <span className="truncate font-mono text-[12.5px]" title={value}>{value}</span>
      <CopyButton value={value} />
    </span>
  );
}

/** Where a fact comes from. "On-chain" = read from contracts/logs now; "Frontend" = computed or remembered locally. */
export function Provenance({ kind }: { kind: 'chain' | 'frontend' | 'derived' }) {
  if (kind === 'chain') return <Tip content="Read from Base Sepolia contracts or logs in this session."><Badge tone="ok" className="px-1.5 text-[11px]"><ShieldCheck className="h-3 w-3" />On-chain</Badge></Tip>;
  if (kind === 'derived') return <Tip content="Computed locally from public on-chain inputs; not itself stored on-chain."><Badge tone="info" className="px-1.5 text-[11px]">Derived</Badge></Tip>;
  return <Tip content="Known only to this browser (local state or user input). Not verified on-chain."><Badge tone="neutral" className="px-1.5 text-[11px]"><Monitor className="h-3 w-3" />Frontend-only</Badge></Tip>;
}

export const MockBadge = () => <Tip content="Worthless test token deployed for this project. Not a real asset."><Badge tone="warn" className="px-1.5 text-[11px]">MOCK</Badge></Tip>;

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, provenance }: { label: string; value: React.ReactNode; sub?: React.ReactNode; provenance?: 'chain' | 'frontend' | 'derived' }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 text-[12px] text-muted">{label}{provenance && <Provenance kind={provenance} />}</div>
      <div className="num mt-1.5 truncate text-[20px] font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[12px] text-subtle">{sub}</div>}
    </div>
  );
}

export function Row({ k, children, provenance }: { k: React.ReactNode; children: React.ReactNode; provenance?: 'chain' | 'frontend' | 'derived' }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border py-2.5 last:border-0">
      <div className="flex shrink-0 items-center gap-2 text-[13px] text-muted">{k}{provenance && <Provenance kind={provenance} />}</div>
      <div className="min-w-0 text-right text-[13px]">{children}</div>
    </div>
  );
}

export function Notice({ tone = 'neutral', title, children, className }: { tone?: 'neutral' | 'warn' | 'bad' | 'ok' | 'info'; title?: string; children?: React.ReactNode; className?: string }) {
  const c = { neutral: 'border-border bg-surface-2', warn: 'border-warn/25 bg-warn/[0.06]', bad: 'border-bad/30 bg-bad/[0.06]', ok: 'border-ok/25 bg-ok/[0.06]', info: 'border-info/25 bg-info/[0.06]' }[tone];
  const ic = { neutral: 'text-muted', warn: 'text-warn', bad: 'text-bad', ok: 'text-ok', info: 'text-info' }[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : undefined} className={cn('flex gap-3 rounded-xl border px-4 py-3 text-[13px] leading-relaxed', c, className)}>
      <AlertTriangle className={cn('mt-0.5 h-4 w-4 shrink-0', ic)} aria-hidden />
      <div className="min-w-0">{title && <div className="font-medium text-fg">{title}</div>}<div className="text-muted">{children}</div></div>
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <Notice tone="bad" title="Could not load on-chain data">
      <span className="break-words">{/fetch|network|HTTP|timeout/i.test(msg) ? 'The RPC endpoint did not respond. ' : ''}{msg.slice(0, 220)}</span>
      {retry && <button className="ml-2 text-fg underline" onClick={retry}>Retry</button>}
    </Notice>
  );
}

export function TokenGlyph({ symbol, className }: { symbol: string; className?: string }) {
  const hue = [...symbol].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <span aria-hidden className={cn('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold', className)} style={{ background: `hsl(${hue} 30% 22%)`, color: `hsl(${hue} 60% 80%)` }}>
      {symbol.replace(/^q/, '').slice(0, 2).toUpperCase()}
    </span>
  );
}
