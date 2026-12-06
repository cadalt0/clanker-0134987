'use client';
import * as React from 'react';
import { toast } from 'sonner';
import type { Address } from 'viem';
import type { KeyRecord } from '@/lib/crypto/keystore';
import { keySession } from '@/lib/crypto/session';
import { deriveBlob, findAccountsByKey, validateAccountForKey, accountStatus, type AccountRecord } from '@/lib/chain/smart-account';
import { walletStore } from '@/lib/store/local';
import { fingerprint } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/misc';
import { AddressLink, Notice, Row } from '@/components/common';
import { BackupFileInput, PasswordUnlock, PlaintextImport } from '@/components/key-unlock';

interface Candidate { account: Address; pkBlob: Address; deployed: boolean; source: string; valid: boolean; reason?: string }

export function ImportWallet({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [rec, setRec] = React.useState<KeyRecord | null>(null);
  const [encRec, setEncRec] = React.useState<KeyRecord | null>(null);
  const [cands, setCands] = React.useState<Candidate[] | null>(null);
  const [checking, setChecking] = React.useState(false);

  async function discover(r: KeyRecord) {
    setChecking(true);
    try {
      const pk = r.publicKey;
      const list: Candidate[] = [];
      if (r.wallet?.account) {
        const v = await validateAccountForKey(r.wallet.account, pk);
        list.push({ account: r.wallet.account, pkBlob: (v.ok ? v.pkBlob : r.wallet.pkBlob) as Address, deployed: v.ok || !/no contract/.test(v.ok ? '' : v.reason), source: 'backup file', valid: v.ok, reason: v.ok ? undefined : v.reason });
      }
      const found: AccountRecord[] = await findAccountsByKey(r.publicKeyHash);
      for (const f of found) if (!list.some((c) => c.account.toLowerCase() === f.account.toLowerCase())) {
        const v = await validateAccountForKey(f.account, pk);
        list.push({ account: f.account, pkBlob: f.pkBlob, deployed: true, source: 'factory AccountCreated event', valid: v.ok, reason: v.ok ? undefined : v.reason });
      }
      if (!list.length || list.every((c) => !c.valid)) {
        const { fromHex } = await import('@/lib/crypto/bytes');
        const dv = deriveBlob(fromHex(pk));
        const st = await accountStatus(dv.publicKey, dv.blobAddress, dv.blobCodehash);
        list.push({ account: st.account, pkBlob: st.blobAddress, deployed: st.accountDeployed, source: 'predicted (not yet deployed)', valid: !st.accountDeployed || st.keyMatches });
      }
      setCands(list);
    } catch (e) { toast.error((e as Error).message); } finally { setChecking(false); }
  }

  function choose(c: Candidate) {
    const r = encRec ?? rec!;
    if (!r.encryptedSeed) { toast.error('internal: refusing to store an unencrypted record'); return; }
    const id = `w-${r.publicKeyHash.slice(2, 14)}`;
    walletStore.upsert({ id, label: `Wallet ${c.account.slice(0, 6)}`, createdAt: r.createdAt, publicKeyHash: r.publicKeyHash, account: c.account, pkBlob: c.pkBlob, record: r });
    walletStore.select(id);
    toast.success(c.deployed ? 'Wallet imported and validated against the deployed account' : 'Key imported; the wallet is not deployed yet');
    onDone();
  }

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader><CardTitle>Import an encrypted backup</CardTitle></CardHeader>
      <CardBody className="space-y-4">
        {!rec && <BackupFileInput onRecord={setRec} />}
        {rec && !keySession.isUnlocked() && !cands && (
          <>
            <Row k="Key fingerprint"><span className="font-mono text-[12.5px]">{fingerprint(rec.publicKeyHash)}</span></Row>
            {rec.encryptedSeed
              ? <PasswordUnlock record={rec} cta="Decrypt and validate" onUnlocked={() => discover(rec)} />
              : <PlaintextImport record={rec} onEncrypted={(e) => { setEncRec(e); discover(e); }} />}
          </>
        )}
        {rec && keySession.isUnlocked() && !cands && !checking && <Button onClick={() => discover(rec)}>Find the wallet for this key</Button>}
        {checking && <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><p className="text-[12px] text-subtle">Checking the factory and the account’s on-chain publicKeyHash…</p></div>}
        {cands && (
          <div className="space-y-3">
            <p className="text-[13px] text-muted">Seed decrypted and re-derived to the stored public key. Candidate accounts:</p>
            {cands.map((c) => (
              <div key={c.account} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <div className="min-w-0">
                  <AddressLink address={c.account} />
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11.5px]">
                    <Badge tone="neutral">{c.source}</Badge>
                    {c.deployed ? (c.valid ? <Badge tone="ok">deployed · on-chain key matches</Badge> : <Badge tone="bad">{c.reason}</Badge>) : <Badge tone="warn">not deployed</Badge>}
                  </div>
                </div>
                <Button size="sm" disabled={!c.valid} onClick={() => choose(c)}>Use</Button>
              </div>
            ))}
          </div>
        )}
        {encRec && <Notice tone="info">An encrypted copy of the imported plaintext key will be stored. Download it from the wallet page and keep it offline.</Notice>}
        <div className="flex justify-start"><Button variant="ghost" onClick={() => { if (!cands) keySession.lock(); onCancel(); }}>Cancel</Button></div>
      </CardBody>
    </Card>
  );
}
