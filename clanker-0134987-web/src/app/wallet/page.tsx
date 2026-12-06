'use client';
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, KeyRound, Lock, Plus, Trash2, Upload } from 'lucide-react';
import { useSelectedWallet, useWalletChainState, useWalletUnlocked } from '@/hooks/use-wallet';
import { useKeySession, useMounted } from '@/hooks/use-store';
import { keySession } from '@/lib/crypto/session';
import { walletStore } from '@/lib/store/local';
import { walletActivity, enrich } from '@/lib/chain/history';
import { TOKENS, D } from '@/config';
import { fingerprint, fmtToken } from '@/lib/format';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/misc';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { AddressLink, HexValue, MockBadge, Notice, PageHeader, Provenance, Row, Stat, TokenGlyph } from '@/components/common';
import { ActivityTable } from '@/components/activity-table';
import { CreateWallet, downloadJson } from '@/components/wallet/create-wallet';
import { ImportWallet } from '@/components/wallet/import-wallet';
import { DeployCard } from '@/components/wallet/deploy-card';
import { WalletActions } from '@/components/wallet/actions';
import { PasswordUnlock } from '@/components/key-unlock';
import type { Address } from 'viem';

export default function WalletPage() {
  const mounted = useMounted();
  const { wallets, wallet } = useSelectedWallet();
  const [mode, setMode] = React.useState<'view' | 'create' | 'import'>('view');
  if (!mounted) return <Skeleton className="h-96 w-full" />;
  if (mode === 'create') return <><PageHeader title="Smart Wallet" /><CreateWallet onDone={() => setMode('view')} onCancel={() => setMode('view')} /></>;
  if (mode === 'import') return <><PageHeader title="Smart Wallet" /><ImportWallet onDone={() => setMode('view')} onCancel={() => setMode('view')} /></>;
  if (!wallet) return <Onboarding onCreate={() => setMode('create')} onImport={() => setMode('import')} />;
  return <Dashboard key={wallet.id} onCreate={() => setMode('create')} onImport={() => setMode('import')} walletsCount={wallets.length} />;
}

function Onboarding({ onCreate, onImport }: { onCreate: () => void; onImport: () => void }) {
  return (
    <>
      <PageHeader title="Smart Wallet" description="An ERC-4337 account whose only signer is an ML-DSA-44 key held in this browser. Your connected EOA is not converted or used as a signer; it can pay gas for deployment and send ETH." />
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="transition-colors hover:border-border-strong"><CardBody className="space-y-3 pt-5">
          <Plus className="h-5 w-5 text-muted" /><div className="text-[15px] font-medium">Create a new wallet</div>
          <p className="text-[13px] text-muted">Generate an ML-DSA-44 key locally, download an encrypted backup, then deploy the account through the MLDSAAccountFactory.</p>
          <Button onClick={onCreate}>Create wallet</Button>
        </CardBody></Card>
        <Card className="transition-colors hover:border-border-strong"><CardBody className="space-y-3 pt-5">
          <Upload className="h-5 w-5 text-muted" /><div className="text-[15px] font-medium">Import an encrypted backup</div>
          <p className="text-[13px] text-muted">Restore from a backup made here or by the clanker-0134987 CLI signer. The key is validated against the deployed account’s on-chain public-key hash.</p>
          <Button variant="secondary" onClick={onImport}>Import backup</Button>
        </CardBody></Card>
      </div>
      <Notice tone="bad" className="mt-6" title="No recovery, no rotation">If the key or its backup password is lost, the wallet and its funds are lost permanently. Nobody, including this app, can recover them.</Notice>
    </>
  );
}

function Dashboard({ onCreate, onImport, walletsCount }: { onCreate: () => void; onImport: () => void; walletsCount: number }) {
  const { wallets, wallet } = useSelectedWallet();
  const w = wallet!;
  const unlocked = useWalletUnlocked(w);
  const ks = useKeySession();
  const st = useWalletChainState(w.account, w.publicKeyHash);
  const s = st.data;
  const hist = useQuery({ queryKey: ['wallet-activity', w.account], enabled: !!w.account && !!s?.deployed, refetchInterval: 20_000, queryFn: async () => enrich(await walletActivity(w.account as Address, BigInt(D.core.accountFactoryBlock)), 60) });
  const [unlockOpen, setUnlockOpen] = React.useState(false);
  const otherKeyUnlocked = ks.unlocked && !unlocked;

  return (
    <>
      <PageHeader title="Smart Wallet"
        description={<span>ML-DSA-44 ERC-4337 account · <span className="font-mono">{fingerprint(w.publicKeyHash)}</span></span>}
        actions={<>
          {walletsCount > 1 && (
            <select aria-label="Select wallet" className="h-9 rounded-lg border border-border bg-surface-2 px-2 text-[13px]" value={w.id} onChange={(e) => { keySession.lock(); walletStore.select(e.target.value); }}>
              {wallets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          )}
          <Button variant="ghost" size="sm" onClick={onImport}><Upload className="h-4 w-4" />Import</Button>
          <Button variant="ghost" size="sm" onClick={onCreate}><Plus className="h-4 w-4" />New</Button>
          {unlocked
            ? <Button variant="secondary" size="sm" onClick={() => { keySession.lock(); toast.success('Locked. Key material wiped from memory.'); }}><Lock className="h-4 w-4" />Lock</Button>
            : <Button size="sm" onClick={() => setUnlockOpen(true)}><KeyRound className="h-4 w-4" />Unlock</Button>}
        </>}
      />
      {otherKeyUnlocked && <Notice tone="warn" className="mb-4">A different ML-DSA key (for example a pool operator key) is unlocked in this tab. Unlock this wallet to replace it.</Notice>}

      <Card className="mb-6">
        <CardBody className="grid grid-cols-2 gap-6 pt-5 lg:grid-cols-5">
          <Stat label="Address" value={<span className="text-[15px]"><AddressLink address={w.account} /></span>} sub={w.account ? 'counterfactual · factory.getAddress' : ''} provenance="chain" />
          <Stat label="Deployment" value={!s ? <Skeleton className="h-7 w-20" /> : s.deployed ? (s.keyMatches && s.isFactoryAccount ? <Badge tone="ok">deployed · key verified</Badge> : <Badge tone="bad">key mismatch</Badge>) : <Badge tone="warn">not deployed</Badge>} provenance="chain" />
          <Stat label="ETH balance" value={s ? fmtToken(s.eth, 18, 5) : <Skeleton className="h-7 w-20" />} sub={s ? `EntryPoint deposit ${fmtToken(s.deposit, 18, 6)}` : ' '} provenance="chain" />
          <Stat label="EntryPoint nonce" value={s ? s.nonce.toString() : <Skeleton className="h-7 w-8" />} sub="key 0 · sequential" provenance="chain" />
          <Stat label="Signing key" value={unlocked ? <Badge tone="ok">unlocked (memory)</Badge> : <Badge tone="neutral">locked</Badge>} sub="auto-locks after 10 min idle" provenance="frontend" />
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {s && (!s.deployed || s.eth + s.deposit === 0n) && <DeployCard wallet={w} funded={s.eth + s.deposit > 0n} />}
          <Card>
            <CardHeader><CardTitle>Actions</CardTitle></CardHeader>
            <CardBody>{w.account && <WalletActions account={w.account} state={s} unlocked={unlocked} />}</CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>UserOperations</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody className="px-0 pb-1"><ActivityTable rows={hist.data} loading={hist.isLoading && !!s?.deployed} showPool={false} empty={s?.deployed ? 'No UserOperations yet.' : 'Deploy the wallet to start.'} /></CardBody>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Balances</CardTitle><Provenance kind="chain" /></CardHeader>
            <CardBody className="pt-2">
              <div className="flex items-center justify-between border-b border-border py-2.5 text-[13px]"><span className="flex items-center gap-2"><TokenGlyph symbol="ETH" />ETH</span><span className="num">{s ? fmtToken(s.eth, 18, 6) : '…'}</span></div>
              {TOKENS.map((t) => (
                <div key={t.address} className="flex items-center justify-between border-b border-border py-2.5 text-[13px] last:border-0">
                  <span className="flex items-center gap-2"><TokenGlyph symbol={t.symbol} />{t.symbol}{t.mock && <MockBadge />}</span>
                  <span className="num">{s ? fmtToken(s.tokens.find((x) => x.address === t.address)?.balance, t.decimals, 4) : '…'}</span>
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Key and account</CardTitle></CardHeader>
            <CardBody>
              <Row k="Key hash" provenance="frontend"><HexValue value={w.publicKeyHash} className="max-w-[170px]" /></Row>
              <Row k="On-chain key hash" provenance="chain"><HexValue value={s?.onchainPublicKeyHash ?? null} className="max-w-[170px]" /></Row>
              <Row k="Key blob"><AddressLink address={w.pkBlob} /></Row>
              <Row k="Factory account" provenance="chain">{s ? (s.isFactoryAccount ? 'yes' : 'no') : '…'}</Row>
              <Row k="Created">{new Date(w.createdAt).toLocaleDateString()}</Row>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => downloadJson(`clanker-0134987-mldsa-wallet-${(w.account ?? '').slice(2, 10)}.encrypted.json`, w.record)}><Download className="h-4 w-4" />Export encrypted backup</Button>
                <RemoveWallet id={w.id} />
              </div>
              <p className="mt-3 text-[12px] text-subtle">The export is the same encrypted file that is stored in this browser. It never contains a plaintext key.</p>
            </CardBody>
          </Card>
        </div>
      </div>

      <Dialog open={unlockOpen} onOpenChange={setUnlockOpen}>
        <DialogContent title="Unlock wallet key" description="Decrypts the encrypted backup stored in this browser. The key stays in this tab’s memory and is wiped when you lock, close the tab or stay idle for 10 minutes.">
          <PasswordUnlock record={w.record} onUnlocked={() => setUnlockOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function RemoveWallet({ id }: { id: string }) {
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  return (
    <>
      <Button size="sm" variant="ghost" className="text-bad" onClick={() => setOpen(true)}><Trash2 className="h-4 w-4" />Remove from browser</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Remove wallet from this browser?" description="Only the local encrypted copy is deleted. Without your exported backup file the wallet is lost forever.">
          <p className="mb-2 text-[13px] text-muted">Type <b className="text-fg">REMOVE</b> to confirm.</p>
          <input aria-label="Type REMOVE to confirm" className="mb-3 h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Button variant="danger" className="w-full" disabled={typed !== 'REMOVE'} onClick={() => { keySession.lock(); walletStore.remove(id); setOpen(false); toast.success('Removed from this browser'); }}>Remove</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
