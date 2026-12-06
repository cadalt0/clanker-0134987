'use client';
// Token picker modal with search. Only tokens from the deployment registry are offered (plus ETH where relevant).
import * as React from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { Address } from 'viem';
import { TOKENS, type TokenInfo } from '@/config';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { TokenGlyph } from '@/components/common';
import { short } from '@/lib/format';

const ETH: TokenInfo = { address: '0x0000000000000000000000000000000000000000', symbol: 'ETH', name: 'Base Sepolia ETH', decimals: 18, mock: false };

export function TokenSelect({ value, onChange, includeEth, options }: { value: Address; onChange: (a: Address) => void; includeEth?: boolean; options?: TokenInfo[] }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const list = [...(includeEth ? [ETH] : []), ...(options ?? TOKENS)];
  const cur = list.find((t) => t.address.toLowerCase() === value.toLowerCase()) ?? list[0];
  const filtered = list.filter((t) => `${t.symbol} ${t.name} ${t.address}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-10 w-full items-center gap-2 rounded-lg border border-border bg-bg px-3 text-sm hover:border-border-strong" aria-haspopup="dialog" aria-label={`Token: ${cur.symbol}`}>
        <TokenGlyph symbol={cur.symbol} className="h-5 w-5" /><span className="font-medium">{cur.symbol}</span>{cur.mock && <Badge tone="warn" className="px-1 text-[10px]">MOCK</Badge>}<ChevronDown className="ml-auto h-4 w-4 text-subtle" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Select a token" description="Registry tokens on Base Sepolia only.">
          <div className="relative mb-3"><Search className="absolute left-3 top-3 h-4 w-4 text-subtle" /><Input autoFocus placeholder="Search name, symbol or address" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokens" /></div>
          <ul className="max-h-80 space-y-1 overflow-y-auto" role="listbox">
            {filtered.map((t) => (
              <li key={t.address}>
                <button role="option" aria-selected={t.address === cur.address} onClick={() => { onChange(t.address); setOpen(false); setQ(''); }} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-surface-2">
                  <TokenGlyph symbol={t.symbol} />
                  <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-[13.5px] font-medium">{t.symbol}{t.mock && <Badge tone="warn" className="px-1 text-[10px]">MOCK</Badge>}</span><span className="block truncate text-[12px] text-subtle">{t.name}</span></span>
                  <span className="font-mono text-[11px] text-subtle">{t.address === ETH.address ? 'native' : short(t.address)}</span>
                </button>
              </li>
            ))}
            {!filtered.length && <li className="py-6 text-center text-[13px] text-subtle">No matching token</li>}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
