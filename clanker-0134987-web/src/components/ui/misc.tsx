'use client';
import * as React from 'react';
import * as T from '@radix-ui/react-tooltip';
import * as Tabs from '@radix-ui/react-tabs';
import * as DM from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/utils';

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-md bg-surface-2', className)} />;
export const Separator = ({ className }: { className?: string }) => <div role="separator" className={cn('h-px w-full bg-border', className)} />;

export function Progress({ value, className, label }: { value: number; className?: string; label?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-label={label} className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-2', className)}>
      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${v}%` }} />
    </div>
  );
}

export function Tip({ content, children }: { content: React.ReactNode; children: React.ReactNode }) {
  return (
    <T.Root delayDuration={150}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content sideOffset={6} className="z-50 max-w-xs rounded-lg border border-border bg-elevated px-3 py-2 text-[12px] leading-relaxed text-fg shadow-xl">{content}</T.Content>
      </T.Portal>
    </T.Root>
  );
}
export const TooltipProvider = T.Provider;

export const TabsRoot = Tabs.Root;
export const TabsList = ({ className, ...p }: React.ComponentProps<typeof Tabs.List>) => (
  <Tabs.List className={cn('inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-bg p-1', className)} {...p} />
);
export const TabsTrigger = ({ className, ...p }: React.ComponentProps<typeof Tabs.Trigger>) => (
  <Tabs.Trigger className={cn('h-7 rounded-md px-3 text-[13px] font-medium text-muted transition-colors hover:text-fg data-[state=active]:bg-elevated data-[state=active]:text-fg', className)} {...p} />
);
export const TabsContent = ({ className, ...p }: React.ComponentProps<typeof Tabs.Content>) => <Tabs.Content className={cn('mt-4 focus:outline-none', className)} {...p} />;

export const Menu = DM.Root;
export const MenuTrigger = DM.Trigger;
export const MenuContent = ({ className, ...p }: React.ComponentProps<typeof DM.Content>) => (
  <DM.Portal><DM.Content sideOffset={8} align="end" className={cn('z-50 min-w-[220px] rounded-xl border border-border bg-elevated p-1.5 shadow-2xl', className)} {...p} /></DM.Portal>
);
export const MenuItem = ({ className, ...p }: React.ComponentProps<typeof DM.Item>) => (
  <DM.Item className={cn('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-fg outline-none data-[highlighted]:bg-surface-2', className)} {...p} />
);
export const MenuLabel = ({ className, ...p }: React.ComponentProps<typeof DM.Label>) => <DM.Label className={cn('px-2.5 py-1.5 text-[11px] uppercase tracking-wider text-subtle', className)} {...p} />;
export const MenuSeparator = () => <DM.Separator className="my-1 h-px bg-border" />;
