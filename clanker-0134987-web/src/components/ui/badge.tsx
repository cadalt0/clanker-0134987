import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badge = cva('inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px] font-medium leading-5 whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'border-border bg-surface-2 text-muted',
      ok: 'border-ok/25 bg-ok/10 text-ok',
      warn: 'border-warn/25 bg-warn/10 text-warn',
      bad: 'border-bad/25 bg-bad/10 text-bad',
      info: 'border-info/25 bg-info/10 text-info',
      strong: 'border-border-strong bg-elevated text-fg',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export const Badge = ({ className, tone, ...p }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) => (
  <span className={cn(badge({ tone }), className)} {...p} />
);
export const Dot = ({ tone = 'neutral' }: { tone?: 'ok' | 'warn' | 'bad' | 'neutral' | 'info' }) => (
  <span aria-hidden className={cn('inline-block h-1.5 w-1.5 rounded-full', { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', neutral: 'bg-subtle', info: 'bg-info' }[tone])} />
);
