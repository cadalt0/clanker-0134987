'use client';
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { parseEther, type Address } from 'viem';
import { Check } from 'lucide-react';
import type { StoredWallet } from '@/lib/store/local';
import { deriveBlob, accountStatus, blobDeployTx, createAccountTx } from '@/lib/chain/smart-account';
import { fromHex } from '@/lib/crypto/bytes';
import { useEoa } from '@/hooks/use-eoa';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { Notice, AddressLink } from '@/components/common';
import { cn } from '@/lib/utils';

function StepRow({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-b border-border py-4 last:border-0">
      <span className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[12px]', done ? 'border-ok/40 bg-ok/10 text-ok' : 'border-border text-muted')}>{done ? <Check className="h-3.5 w-3.5" /> : n}</span>
      <div className="min-w-0 flex-1"><div className="text-[13.5px] font-medium">{title}</div><div className="mt-1 text-[13px] text-muted">{children}</div></div>
    </div>
  );
}

export function DeployCard({ wallet, funded }: { wallet: StoredWallet; funded: boolean }) {
  const qc = useQueryClient();
  const eoa = useEoa();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [fund, setFund] = React.useState('0.003');
  const dv = React.useMemo(() => deriveBlob(fromHex(wallet.record.publicKey)), [wallet.record.publicKey]);
  const blobAddr = (wallet.pkBlob ?? dv.blobAddress) as Address;
  const st = useQuery({ queryKey: ['deploy-status', wallet.id], queryFn: () => accountStatus(dv.publicKey, blobAddr, blobAddr.toLowerCase() === dv.blobAddress.toLowerCase() ? dv.blobCodehash : null), refetchInterval: 10_000 });
  const s = st.data;
  const step = async (name: string, fn: () => Promise<unknown>) => { setBusy(name); try { await fn(); } catch { /* toast shown */ } finally { setBusy(null); qc.invalidateQueries(); } };

  return (
    <Card>
      <CardHeader><CardTitle>Deploy on Base Sepolia</CardTitle></CardHeader>
      <CardBody className="pt-1">
        {!s ? <Skeleton className="h-40 w-full" /> : (
          <>
            <StepRow n={1} title="Publish the public-key blob" done={s.blobDeployed && s.blobMatches}>
              20,545 bytes of public data (prepare.py layout, built in-browser) that the verifier reads. Deterministic CREATE2 address <AddressLink address={blobAddr} />.
              {!s.blobDeployed && <div className="mt-2"><Button size="sm" disabled={!eoa.isConnected} loading={busy === 'blob'} onClick={() => step('blob', () => eoa.send({ ...blobDeployTx(dv), gas: 5_500_000n, label: 'Deploy ML-DSA key blob' }))}>Deploy blob (EOA pays gas)</Button></div>}
              {s.blobDeployed && !s.blobMatches && <div className="mt-2 text-bad">Code at this address does not match the expected blob.</div>}
            </StepRow>
            <StepRow n={2} title="Create the account via MLDSAAccountFactory" done={s.accountDeployed && s.keyMatches}>
              The factory validates the key and blob on-chain and deploys at <AddressLink address={s.account} />. If an account already exists it is returned and no duplicate is deployed.
              {s.blobDeployed && !s.accountDeployed && <div className="mt-2"><Button size="sm" disabled={!eoa.isConnected} loading={busy === 'acct'} onClick={() => step('acct', () => eoa.send({ ...createAccountTx(dv.publicKey, blobAddr), gas: 3_000_000n, label: 'Create ML-DSA smart wallet' }))}>Create account (EOA pays gas)</Button></div>}
            </StepRow>
            <StepRow n={3} title="Fund with testnet ETH for gas" done={funded}>
              The account pays its own UserOperation gas (about 1.4M gas per operation, mostly ML-DSA verification).
              <div className="mt-2 flex items-end gap-2">
                <div className="w-32"><Label htmlFor="fund" className="sr-only">ETH amount</Label><Input id="fund" value={fund} onChange={(e) => setFund(e.target.value)} inputMode="decimal" /></div>
                <Button size="sm" variant="secondary" disabled={!eoa.isConnected || !s.accountDeployed || !/^\d*\.?\d+$/.test(fund)} loading={busy === 'fund'} onClick={() => step('fund', () => eoa.send({ to: s.account, value: parseEther(fund), label: `Fund smart wallet ${fund} ETH` }))}>Send ETH from EOA</Button>
              </div>
            </StepRow>
            {!eoa.isConnected && <Notice className="mt-2">Connect an EOA to pay for deployment. It pays gas only. It does not become an owner and cannot sign for the wallet.</Notice>}
          </>
        )}
      </CardBody>
    </Card>
  );
}
