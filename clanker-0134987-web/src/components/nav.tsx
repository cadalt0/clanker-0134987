'use client';
import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount, useBalance, useDisconnect, useSwitchChain, useReadContracts } from 'wagmi';
import { ChevronDown, Copy, ExternalLink, KeyRound, Lock, LogOut, Menu as MenuIcon, X } from 'lucide-react';
import { toast } from 'sonner';
import { formatEther, type Address } from 'viem';
import { cn } from '@/lib/utils';
import { NETWORKS, isSupportedChain, DEFAULT_CHAIN_ID } from '@/config/networks';
import { TOKENS, explorerAddr } from '@/config';
import { erc20Abi } from '@/lib/chain/abis';
import { short, fmtToken } from '@/lib/format';
import { useKeySession, useMounted } from '@/hooks/use-store';
import { keySession } from '@/lib/crypto/session';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/misc';
import { Dot } from '@/components/ui/badge';

const LINKS = [
  { href: '/', label: 'Overview' },
  { href: '/pools', label: 'Pools' },
  { href: '/swap', label: 'Swap' },
  { href: '/liquidity', label: 'Liquidity' },
  { href: '/wallet', label: 'Smart Wallet' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/security', label: 'Security' },
];

function Logo() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="clanker-0134987 home">
      <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden>
        <rect x="4" y="4" width="56" height="56" rx="14" fill="none" stroke="#e8e8ec" strokeWidth="5" />
        <path d="M18 17 C19 35 29 45 46 46" fill="none" stroke="#e8e8ec" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="26.5" cy="38" r="9" fill="#09090b" />
        <circle cx="26.5" cy="38" r="6.5" fill="#5b8def" />
      </svg>
      <span className="whitespace-nowrap font-mono text-[13.5px] font-medium tracking-tight">clanker-0134987</span>
    </Link>
  );
}

function NetworkMenu() {
  const { chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const mounted = useMounted();
  const wrong = mounted && isConnected && !isSupportedChain(chainId);
  const current = NETWORKS[(isConnected ? chainId : undefined) ?? DEFAULT_CHAIN_ID];
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className={cn('inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px]', wrong ? 'border-bad/40 bg-bad/10 text-bad' : 'border-border bg-surface-2 text-fg hover:border-border-strong')} aria-label="Select network">
          <Dot tone={wrong ? 'bad' : 'ok'} />
          {wrong ? 'Wrong network' : current?.chain.name ?? 'Base Sepolia'}
          <ChevronDown className="h-3.5 w-3.5 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Networks</MenuLabel>
        {Object.values(NETWORKS).map((n) => (
          <MenuItem key={n.chain.id} disabled={isPending} onSelect={() => (isConnected ? switchChain({ chainId: n.chain.id }, { onError: (e) => toast.error(e.message.split('\n')[0]) }) : toast.info('Connect a wallet to switch its network. The app always reads Base Sepolia.'))}>
            <Dot tone={chainId === n.chain.id ? 'ok' : 'neutral'} />
            <span className="flex-1">{n.chain.name}</span>
            <span className="font-mono text-[11px] text-subtle">{n.chain.id}</span>
          </MenuItem>
        ))}
        <MenuSeparator />
        <div className="px-2.5 py-1.5 text-[11.5px] leading-relaxed text-subtle">Testnet only. Mainnet is intentionally not configured.</div>
      </MenuContent>
    </Menu>
  );
}

function AccountMenu({ address }: { address: Address }) {
  const { disconnect } = useDisconnect();
  const { chainId } = useAccount();
  const eth = useBalance({ address, chainId: DEFAULT_CHAIN_ID, query: { refetchInterval: 15_000 } });
  const toks = useReadContracts({ contracts: TOKENS.map((t) => ({ address: t.address, abi: erc20Abi, functionName: 'balanceOf' as const, args: [address] as const, chainId: DEFAULT_CHAIN_ID })), query: { refetchInterval: 20_000 } });
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 text-[13px] hover:border-border-strong" aria-label="EOA account menu">
          <span className="num text-muted">{eth.data ? `${Number(formatEther(eth.data.value)).toFixed(4)} ETH` : '…'}</span>
          <span className="h-4 w-px bg-border" />
          <span className="font-mono">{short(address)}</span>
          <ChevronDown className="h-3.5 w-3.5 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent className="w-72">
        <MenuLabel>Connected EOA (ECDSA)</MenuLabel>
        <div className="px-2.5 pb-2 font-mono text-[12px] text-fg break-all">{address}</div>
        <div className="mx-2.5 mb-2 rounded-lg border border-border bg-bg px-3 py-2 text-[11.5px] leading-relaxed text-muted">
          This wallet only pays gas and relays. It is never used to authorize ML-DSA wallet operations, trades or fee updates.
        </div>
        <MenuLabel>Balances · Base Sepolia</MenuLabel>
        <div className="space-y-1 px-2.5 pb-2 text-[12.5px]">
          <div className="flex justify-between"><span className="text-muted">ETH</span><span className="num">{eth.data ? fmtToken(eth.data.value, 18) : '…'}</span></div>
          {TOKENS.map((t, i) => (
            <div key={t.address} className="flex justify-between"><span className="text-muted">{t.symbol}{t.mock ? ' (mock)' : ''}</span><span className="num">{toks.data?.[i]?.result !== undefined ? fmtToken(toks.data[i].result as bigint, t.decimals, 4) : '…'}</span></div>
          ))}
        </div>
        <MenuSeparator />
        <MenuItem onSelect={() => { navigator.clipboard.writeText(address).then(() => toast.success('Address copied')); }}><Copy className="h-4 w-4 text-muted" />Copy address</MenuItem>
        <MenuItem asChild><a href={explorerAddr(address)} target="_blank" rel="noreferrer noopener"><ExternalLink className="h-4 w-4 text-muted" />View on BaseScan</a></MenuItem>
        <MenuItem onSelect={() => disconnect()} className="text-bad"><LogOut className="h-4 w-4" />Disconnect</MenuItem>
        {chainId !== DEFAULT_CHAIN_ID && <div className="px-2.5 py-1.5 text-[11.5px] text-warn">Wallet is on chain {chainId}. Switch to Base Sepolia to send transactions.</div>}
      </MenuContent>
    </Menu>
  );
}

function EoaButton() {
  return (
    <ConnectButton.Custom>
      {({ account, openConnectModal, mounted }) => {
        if (!mounted) return <div className="h-9 w-32 rounded-lg bg-surface-2" aria-hidden />;
        if (!account) return <Button size="sm" className="h-9" onClick={openConnectModal}>Connect wallet</Button>;
        return <AccountMenu address={account.address as Address} />;
      }}
    </ConnectButton.Custom>
  );
}

function KeyPill() {
  const { unlocked } = useKeySession();
  const mounted = useMounted();
  if (!mounted) return null;
  return unlocked ? (
    <div title="ML-DSA key unlocked (memory only)" className="inline-flex h-9 items-center overflow-hidden rounded-lg border border-ok/30 bg-ok/10 text-[13px] text-ok">
      <Link href="/wallet" className="flex items-center gap-2 px-3"><KeyRound className="h-3.5 w-3.5" />ML-DSA<span className="sr-only"> key unlocked</span></Link>
      <button onClick={() => { keySession.lock(); toast.success('Key locked and wiped from memory'); }} className="flex h-full items-center border-l border-ok/30 px-2.5 hover:bg-ok/15" aria-label="Lock ML-DSA key"><Lock className="h-3.5 w-3.5" /></button>
    </div>
  ) : (
    <Link href="/wallet" className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 text-[13px] text-muted hover:text-fg"><Lock className="h-3.5 w-3.5" />ML-DSA<span className="sr-only"> locked</span></Link>
  );
}

export function Nav() {
  const path = usePathname();
  const [open, setOpen] = React.useState(false);
  const active = (h: string) => (h === '/' ? path === '/' : path.startsWith(h));
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-6 px-4 sm:px-6">
        <Logo />
        <nav className="hidden items-center gap-0.5 xl:flex" aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={active(l.href) ? 'page' : undefined}
              className={cn('whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] transition-colors', active(l.href) ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg')}>{l.label}</Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
          <div className="hidden md:block"><KeyPill /></div>
          <NetworkMenu />
          <EoaButton />
          <button className="rounded-md p-2 text-muted hover:text-fg xl:hidden" onClick={() => setOpen((o) => !o)} aria-label="Toggle menu" aria-expanded={open}>{open ? <X className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}</button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-border px-4 py-2 xl:hidden" aria-label="Mobile">
          {LINKS.map((l) => <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className={cn('block rounded-md px-3 py-2 text-sm', active(l.href) ? 'bg-surface-2 text-fg' : 'text-muted')}>{l.label}</Link>)}
          <div className="py-2"><KeyPill /></div>
        </nav>
      )}
    </header>
  );
}

export function WrongNetworkBanner() {
  const { chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const mounted = useMounted();
  if (!mounted || !isConnected || isSupportedChain(chainId)) return null;
  return (
    <div role="alert" className="border-b border-bad/30 bg-bad/10">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-2 text-[13px] sm:px-6">
        <span className="text-bad">Your wallet is connected to chain {chainId}. clanker-0134987 runs on Base Sepolia (84532) only — transactions are disabled.</span>
        <Button size="sm" variant="danger" loading={isPending} onClick={() => switchChain({ chainId: DEFAULT_CHAIN_ID }, { onError: (e) => toast.error(e.message.split('\n')[0]) })}>Switch to Base Sepolia</Button>
      </div>
    </div>
  );
}
