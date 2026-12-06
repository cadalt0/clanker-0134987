'use client';
import * as React from 'react';
import Link from 'next/link';
import { encodeFunctionData, isAddress, parseAbiItem, parseEther, getAddress, type Address, type Hex, type AbiFunction } from 'viem';
import { erc20Abi } from '@/lib/chain/abis';
import { TOKENS, D } from '@/config';
import { parseAmount, fmtToken } from '@/lib/format';
import { useUserOp } from '@/hooks/use-userop';
import { useEoa } from '@/hooks/use-eoa';
import type { WalletChainState } from '@/hooks/use-wallet';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError, Textarea } from '@/components/ui/input';
import { TabsRoot, TabsList, TabsTrigger, TabsContent } from '@/components/ui/misc';
import { OpProgress } from '@/components/op-progress';
import { CopyButton, Notice } from '@/components/common';
import { TokenSelect } from '@/components/token-select';

const ETH = { address: '0x0000000000000000000000000000000000000000' as Address, symbol: 'ETH', decimals: 18, name: 'Base Sepolia ETH', mock: false };

export function WalletActions({ account, state, unlocked }: { account: Address; state?: WalletChainState; unlocked: boolean }) {
  const op = useUserOp(account);
  const disabled = !unlocked || !state?.deployed || op.busy;
  return (
    <div>
      <TabsRoot defaultValue="send">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="send">Send</TabsTrigger>
          <TabsTrigger value="receive">Receive</TabsTrigger>
          <TabsTrigger value="approve">Approve</TabsTrigger>
          <TabsTrigger value="call">Contract call</TabsTrigger>
          <TabsTrigger value="tokens">Test tokens</TabsTrigger>
        </TabsList>
        <TabsContent value="send"><Send account={account} state={state} op={op} disabled={disabled} /></TabsContent>
        <TabsContent value="receive"><Receive account={account} /></TabsContent>
        <TabsContent value="approve"><Approve op={op} disabled={disabled} /></TabsContent>
        <TabsContent value="call"><ContractCall op={op} disabled={disabled} /></TabsContent>
        <TabsContent value="tokens"><TestTokens account={account} op={op} disabled={disabled} /></TabsContent>
      </TabsRoot>
      {!unlocked && <Notice className="mt-4">Unlock the wallet key to sign operations. Signing happens locally with ML-DSA-44. Only the signed UserOperation is sent to the bundler.</Notice>}
      {unlocked && state && !state.deployed && <Notice className="mt-4">Deploy the wallet before sending operations.</Notice>}
      <div className="mt-4"><OpProgress stage={op.stage} error={op.error} receipt={op.receipt} /></div>
      <p className="mt-3 text-[12px] text-subtle">To swap from this wallet, use <Link href="/swap" className="text-muted underline">Swap</Link> and choose “ML-DSA smart wallet”.</p>
    </div>
  );
}

type Op = ReturnType<typeof useUserOp>;

function Send({ account, state, op, disabled }: { account: Address; state?: WalletChainState; op: Op; disabled: boolean }) {
  const [tok, setTok] = React.useState<Address>(ETH.address);
  const [to, setTo] = React.useState(''); const [amt, setAmt] = React.useState('');
  const t = tok === ETH.address ? ETH : TOKENS.find((x) => x.address === tok)!;
  const amount = parseAmount(amt, t.decimals);
  const bal = tok === ETH.address ? state?.eth : state?.tokens.find((x) => x.address === tok)?.balance;
  const toErr = to && !isAddress(to) ? 'not a valid address' : to && to.toLowerCase() === account.toLowerCase() ? 'that is this wallet' : null;
  const amtErr = amt && amount === null ? `invalid amount (max ${t.decimals} decimals)` : amount !== null && bal !== undefined && amount > bal ? 'exceeds balance' : amount === 0n ? 'amount must be > 0' : null;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <div><Label>Asset</Label><TokenSelect value={tok} onChange={setTok} includeEth /></div>
        <div><Label htmlFor="send-amt">Amount</Label><Input id="send-amt" inputMode="decimal" placeholder="0.0" value={amt} onChange={(e) => setAmt(e.target.value)} aria-invalid={!!amtErr} />
          <div className="mt-1 flex justify-between text-[12px] text-subtle"><span>Balance {fmtToken(bal, t.decimals)}</span>{bal !== undefined && <button className="hover:text-fg" onClick={() => setAmt(fmtToken(bal, t.decimals, t.decimals).replace(/,/g, ''))}>Max</button>}</div>
          <FieldError>{amtErr}</FieldError></div>
      </div>
      <div><Label htmlFor="send-to">Recipient</Label><Input id="send-to" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value.trim())} aria-invalid={!!toErr} className="font-mono" /><FieldError>{toErr}</FieldError></div>
      <Button disabled={disabled || !amount || !!amtErr || !to || !!toErr} loading={op.busy} onClick={() => {
        const recipient = getAddress(to);
        op.run(`Send ${amt} ${t.symbol}`, tok === ETH.address ? [{ target: recipient, value: amount! }] : [{ target: tok, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, amount!] }) }]);
      }}>Sign and send</Button>
    </div>
  );
}

function Receive({ account }: { account: Address }) {
  const eoa = useEoa();
  const [amt, setAmt] = React.useState('0.002');
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-bg p-4">
        <div className="text-[12px] text-muted">Smart wallet address (Base Sepolia only)</div>
        <div className="mt-1 flex items-center gap-2 break-all font-mono text-[13px]">{account}<CopyButton value={account} /></div>
      </div>
      <Notice tone="warn">Send only Base Sepolia testnet assets. Assets sent on another chain to this address cannot be recovered.</Notice>
      <div className="flex items-end gap-2">
        <div className="w-36"><Label htmlFor="rcv-amt">Top up from EOA</Label><Input id="rcv-amt" value={amt} inputMode="decimal" onChange={(e) => setAmt(e.target.value)} /></div>
        <Button variant="secondary" disabled={!eoa.isConnected || parseAmount(amt, 18) === null} onClick={() => eoa.send({ to: account, value: parseEther(amt), label: `Fund smart wallet ${amt} ETH` }).catch(() => {})}>Send ETH</Button>
      </div>
    </div>
  );
}

function Approve({ op, disabled }: { op: Op; disabled: boolean }) {
  const [tok, setTok] = React.useState<Address>(TOKENS[0].address);
  const [spender, setSpender] = React.useState(''); const [amt, setAmt] = React.useState('');
  const t = TOKENS.find((x) => x.address === tok)!;
  const amount = parseAmount(amt, t.decimals);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <div><Label>Token</Label><TokenSelect value={tok} onChange={setTok} /></div>
        <div><Label htmlFor="ap-amt">Allowance</Label><Input id="ap-amt" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="0 revokes" /></div>
      </div>
      <div><Label htmlFor="ap-sp">Spender</Label><Input id="ap-sp" className="font-mono" placeholder="0x…" value={spender} onChange={(e) => setSpender(e.target.value.trim())} />
        <div className="mt-1 flex gap-3 text-[12px] text-subtle"><button className="hover:text-fg" onClick={() => setSpender(D.core.quantumSwapRouter)}>QuantumSwapRouter</button></div>
        <FieldError>{spender && !isAddress(spender) ? 'not a valid address' : null}</FieldError></div>
      <Button disabled={disabled || amount === null || !isAddress(spender)} loading={op.busy} onClick={() => op.run(`Approve ${amt} ${t.symbol}`, [{ target: tok, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [getAddress(spender), amount!] }) }])}>Sign approval</Button>
      <p className="text-[12px] text-subtle">Exact allowances only. Swaps from this wallet approve exactly the input amount atomically, in the same operation.</p>
    </div>
  );
}

function ContractCall({ op, disabled }: { op: Op; disabled: boolean }) {
  const [target, setTarget] = React.useState(''); const [value, setValue] = React.useState('0');
  const [sig, setSig] = React.useState(''); const [args, setArgs] = React.useState(''); const [raw, setRaw] = React.useState('');
  let data: Hex | null = null; let err: string | null = null;
  try {
    if (raw.trim()) { if (!/^0x([0-9a-fA-F]{2})*$/.test(raw.trim())) throw new Error('calldata must be 0x-prefixed hex'); data = raw.trim() as Hex; }
    else if (sig.trim()) {
      const item = parseAbiItem(`function ${sig.trim().replace(/^function\s+/, '')}`) as AbiFunction;
      const parsed = args.trim() ? JSON.parse(`[${args}]`) : [];
      data = encodeFunctionData({ abi: [item], functionName: item.name, args: parsed });
    } else data = '0x';
  } catch (e) { err = (e as Error).message.split('\n')[0]; }
  const v = parseAmount(value || '0', 18);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <div><Label htmlFor="cc-t">Target contract</Label><Input id="cc-t" className="font-mono" placeholder="0x…" value={target} onChange={(e) => setTarget(e.target.value.trim())} /></div>
        <div><Label htmlFor="cc-v">ETH value</Label><Input id="cc-v" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></div>
      </div>
      <div><Label htmlFor="cc-s">Function signature</Label><Input id="cc-s" className="font-mono" placeholder="transfer(address to, uint256 amount)" value={sig} onChange={(e) => setSig(e.target.value)} /></div>
      <div><Label htmlFor="cc-a">Arguments (JSON, comma separated)</Label><Input id="cc-a" className="font-mono" placeholder={'"0xabc…", "1000000"'} value={args} onChange={(e) => setArgs(e.target.value)} /></div>
      <div><Label htmlFor="cc-r">…or raw calldata</Label><Textarea id="cc-r" rows={2} placeholder="0x…" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
      {data && !err && <div className="break-all rounded-lg border border-border bg-bg p-2 font-mono text-[11.5px] text-muted">calldata {data.length > 140 ? `${data.slice(0, 140)}…` : data}</div>}
      <FieldError>{err}</FieldError>
      <Button disabled={disabled || !isAddress(target) || !!err || v === null} loading={op.busy} onClick={() => op.run('Contract call', [{ target: getAddress(target), value: v!, data: data! }])}>Sign and execute</Button>
      <p className="text-[12px] text-subtle">The bundler simulates the call first. A call that would revert is refused before anything is signed for submission.</p>
    </div>
  );
}

function TestTokens({ account, op, disabled }: { account: Address; op: Op; disabled: boolean }) {
  const mocks = TOKENS.filter((t) => t.mock && /^q/.test(t.symbol));
  return (
    <div className="space-y-3">
      <Notice tone="warn" title="Mock tokens">qUSD and qETH are worthless test tokens with a public mint function. Minting them is an ordinary contract call from your smart wallet, signed with ML-DSA.</Notice>
      <Button disabled={disabled} loading={op.busy} onClick={() => op.run('Mint test tokens (20,000 qUSD + 5 qETH)', [
        { target: mocks.find((m) => m.symbol === 'qUSD')!.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'mint', args: [account, 20_000n * 10n ** 6n] }) },
        { target: mocks.find((m) => m.symbol === 'qETH')!.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'mint', args: [account, 5n * 10n ** 18n] }) },
      ])}>Mint 20,000 qUSD + 5 qETH</Button>
    </div>
  );
}
