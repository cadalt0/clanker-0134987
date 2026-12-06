'use client';
import { Check, Loader2, X } from 'lucide-react';
import type { Stage, OpReceipt } from '@/lib/chain/userop';
import { STAGES, STAGE_LABEL } from '@/hooks/use-userop';
import { TxLink, HexValue } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export function OpProgress({ stage, error, receipt }: { stage: Stage | null; error: Error | null; receipt: OpReceipt | null }) {
  if (!stage && !error && !receipt) return null;
  const idx = stage ? STAGES.indexOf(stage) : receipt ? STAGES.length : -1;
  return (
    <div className="rounded-xl border border-border bg-bg p-4" aria-live="polite">
      <ol className="space-y-2">
        {STAGES.slice(0, 5).map((s, i) => {
          const done = idx > i || !!receipt;
          const active = idx === i && !error && !receipt;
          return (
            <li key={s} className={cn('flex items-center gap-2.5 text-[13px]', done ? 'text-fg' : active ? 'text-fg' : 'text-subtle')}>
              <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', done ? 'border-ok/40 bg-ok/10' : active ? 'border-border-strong' : 'border-border')}>
                {done ? <Check className="h-3 w-3 text-ok" /> : active ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              </span>
              {STAGE_LABEL[s]}
            </li>
          );
        })}
      </ol>
      {error && <div className="mt-3 flex items-start gap-2 text-[13px] text-bad" role="alert"><X className="mt-0.5 h-4 w-4 shrink-0" /><span className="break-words">{error.message}</span></div>}
      {receipt && (
        <div className="mt-3 space-y-1 border-t border-border pt-3 text-[12.5px]">
          <div className="flex items-center justify-between"><span className="text-muted">Result</span>{receipt.success ? <Badge tone="ok">executed</Badge> : <Badge tone="bad">execution reverted</Badge>}</div>
          {receipt.revertReason && <div className="text-bad">{receipt.revertReason}</div>}
          <div className="flex items-center justify-between"><span className="text-muted">Transaction</span><TxLink hash={receipt.txHash} /></div>
          <div className="flex items-center justify-between gap-3"><span className="shrink-0 text-muted">UserOp hash</span><HexValue value={receipt.userOpHash} className="max-w-[220px]" /></div>
          <div className="flex items-center justify-between"><span className="text-muted">Gas used</span><span className="num">{receipt.actualGasUsed.toLocaleString('en-US')}</span></div>
        </div>
      )}
    </div>
  );
}
