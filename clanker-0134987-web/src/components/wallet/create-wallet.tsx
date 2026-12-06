'use client';
import * as React from 'react';
import { toast } from 'sonner';
import { keccak256, type Address } from 'viem';
import { AnimatePresence, motion } from 'framer-motion';
import { randomSeed, keygenFromSeed, validatePublicKey, MIN_LARGE_T1_COEFFS } from '@/lib/crypto/mldsa';
import { encryptSeed, MIN_PASSWORD_LENGTH } from '@/lib/crypto/keystore';
import { keySession } from '@/lib/crypto/session';
import { toHex, wipe } from '@/lib/crypto/bytes';
import { deriveBlob, predictAccount, findAccountsByKey } from '@/lib/chain/smart-account';
import { walletStore } from '@/lib/store/local';
import { D } from '@/config';
import { fingerprint } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { Progress } from '@/components/ui/misc';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Notice, Row, AddressLink, HexValue, Provenance } from '@/components/common';

export function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

type Step = 'intro' | 'key' | 'backup';

export function CreateWallet({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [step, setStep] = React.useState<Step>('intro');
  const [acks, setAcks] = React.useState([false, false, false]);
  const seedRef = React.useRef<Uint8Array | null>(null);
  const [pub, setPub] = React.useState<{ pk: Uint8Array; hash: `0x${string}`; large: number; blob: Address; blobCodehash: `0x${string}`; account?: Address; existing?: number } | null>(null);
  const [pw, setPw] = React.useState(''); const [pw2, setPw2] = React.useState('');
  const [busy, setBusy] = React.useState(false); const [progress, setProgress] = React.useState(0);
  const [rec, setRec] = React.useState<Awaited<ReturnType<typeof encryptSeed>> | null>(null);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => () => { wipe(seedRef.current); seedRef.current = null; }, []);

  async function generate() {
    setBusy(true);
    try {
      wipe(seedRef.current);
      const seed = randomSeed(); // crypto.getRandomValues — throws rather than falling back
      const { publicKey, secretKey } = keygenFromSeed(seed);
      wipe(secretKey);
      const v = validatePublicKey(publicKey, seed);
      if (!v.ok) throw new Error(`generated key failed validation: ${v.problems.join('; ')}`);
      seedRef.current = seed;
      const dv = deriveBlob(publicKey);
      setPub({ pk: publicKey, hash: keccak256(publicKey), large: v.largeT1Coeffs!, blob: dv.blobAddress, blobCodehash: dv.blobCodehash });
      setStep('key');
      const [account, existing] = await Promise.all([predictAccount(dv.publicKey, dv.blobAddress), findAccountsByKey(dv.publicKeyHash)]);
      setPub((p) => p && { ...p, account, existing: existing.length });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }

  const pwProblem = pw && pw.length < MIN_PASSWORD_LENGTH ? `use at least ${MIN_PASSWORD_LENGTH} characters` : pw2 && pw !== pw2 ? 'passwords do not match' : null;

  async function encrypt() {
    if (!seedRef.current || !pub?.account) return;
    setBusy(true);
    try {
      const r = await encryptSeed(seedRef.current.slice(), pw, { onProgress: (f) => setProgress(f * 100), wallet: { chainId: D.chainId, account: pub.account, pkBlob: pub.blob, factory: D.core.accountFactory as `0x${string}` } });
      setRec(r); setPw(''); setPw2('');
      downloadJson(`clanker-0134987-mldsa-wallet-${pub.account.slice(2, 10)}.encrypted.json`, r);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); setProgress(0); }
  }

  function finish() {
    if (!rec || !pub?.account || !seedRef.current) return;
    const id = `w-${pub.hash.slice(2, 14)}`;
    walletStore.upsert({ id, label: `Wallet ${pub.account.slice(0, 6)}`, createdAt: rec.createdAt, publicKeyHash: pub.hash, account: pub.account, pkBlob: pub.blob, record: rec });
    walletStore.select(id);
    keySession.unlock(seedRef.current); // ownership moves to the session (wiped on lock)
    seedRef.current = null;
    toast.success('Wallet created. Next: deploy it on Base Sepolia.');
    onDone();
  }

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader><CardTitle>Create an ML-DSA-44 smart wallet</CardTitle><Badge tone="neutral">Step {step === 'intro' ? 1 : step === 'key' ? 2 : 3} of 3</Badge></CardHeader>
      <CardBody>
        <AnimatePresence mode="wait">
          <motion.div key={step} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }} className="space-y-4">
            {step === 'intro' && (
              <>
                <Notice tone="bad" title="Permanent key — no recovery, no rotation">
                  The wallet has exactly one signer: the ML-DSA-44 key generated in this browser. There is no seed-phrase recovery, no guardian, no ECDSA fallback, and the key can never be rotated. If you lose the encrypted backup or its password, the funds are lost permanently.
                </Notice>
                {[
                  'I understand there is no recovery and no key rotation.',
                  'I will keep the encrypted backup file and its password safe and offline.',
                  'I understand this is a Base Sepolia testnet application. I will not send real funds.',
                ].map((t, i) => (
                  <label key={i} className="flex items-start gap-2.5 text-[13.5px]">
                    <input type="checkbox" className="mt-1" checked={acks[i]} onChange={(e) => setAcks((a) => a.map((x, j) => (j === i ? e.target.checked : x)))} /> {t}
                  </label>
                ))}
                <div className="flex justify-between pt-2"><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button disabled={!acks.every(Boolean)} loading={busy} onClick={generate}>Generate key locally</Button></div>
              </>
            )}
            {step === 'key' && pub && (
              <>
                <p className="text-[13px] text-muted">Generated from 32 bytes of <code className="text-fg">crypto.getRandomValues</code> (FIPS 204 KeyGen, @noble/post-quantum 0.7.1). The secret never leaves this tab.</p>
                <div>
                  <Row k="Algorithm">ML-DSA-44 · pure · empty context</Row>
                  <Row k="Public key" provenance="derived"><span className="text-subtle">1,312 bytes</span></Row>
                  <Row k="Key hash (keccak256)" provenance="derived"><HexValue value={pub.hash} className="max-w-[300px]" /></Row>
                  <Row k="Fingerprint"><span className="font-mono text-[12.5px]">{fingerprint(pub.hash)}</span></Row>
                  <Row k="Degenerate-key check"><Badge tone="ok">{pub.large} ≥ {MIN_LARGE_T1_COEFFS} large t1 coefficients</Badge></Row>
                  <Row k="Key blob (CREATE2)" provenance="derived"><AddressLink address={pub.blob} /></Row>
                  <Row k="Smart wallet address" provenance="chain">{pub.account ? <AddressLink address={pub.account} /> : <span className="text-subtle">asking factory.getAddress…</span>}</Row>
                  <Row k="Existing accounts for this key" provenance="chain">{pub.existing === undefined ? '…' : pub.existing}</Row>
                </div>
                <div className="flex justify-between pt-2"><Button variant="ghost" onClick={generate} loading={busy}>Regenerate</Button><Button disabled={!pub.account} onClick={() => setStep('backup')}>Continue to backup</Button></div>
              </>
            )}
            {step === 'backup' && pub && (
              <>
                <p className="text-[13px] text-muted">Choose a password. The backup stores only the 32-byte seed, encrypted with scrypt (N=2¹⁷, r=8, p=1) and AES-256-GCM. The format is compatible with the clanker-0134987 CLI signer.</p>
                {!rec ? (
                  <>
                    <div><Label htmlFor="cw-pw">Password</Label><Input id="cw-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
                    <div><Label htmlFor="cw-pw2">Confirm password</Label><Input id="cw-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /><FieldError>{pwProblem}</FieldError></div>
                    {busy && <Progress value={progress} label="Encrypting backup" />}
                    <div className="flex justify-between pt-2"><Button variant="ghost" onClick={() => setStep('key')}>Back</Button><Button disabled={!pw || pw !== pw2 || !!pwProblem} loading={busy} onClick={encrypt}>Encrypt and download backup</Button></div>
                  </>
                ) : (
                  <>
                    <Notice tone="ok" title="Encrypted backup downloaded">File: clanker-0134987-mldsa-wallet-{pub.account?.slice(2, 10)}.encrypted.json. Keep it offline. An encrypted copy is also kept in this browser’s storage so you can unlock with your password.</Notice>
                    <Button variant="secondary" onClick={() => downloadJson(`clanker-0134987-mldsa-wallet-${pub.account?.slice(2, 10)}.encrypted.json`, rec)}>Download again</Button>
                    <label className="flex items-start gap-2.5 text-[13.5px]"><input type="checkbox" className="mt-1" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I stored the backup somewhere other than this browser.</label>
                    <div className="flex justify-end pt-2"><Button disabled={!saved} onClick={finish}>Finish</Button></div>
                  </>
                )}
              </>
            )}
          </motion.div>
        </AnimatePresence>
        <p className="mt-6 flex items-center gap-2 text-[12px] text-subtle"><Provenance kind="frontend" /> The key, password and plaintext seed never leave this page. No backend, logging or analytics.</p>
      </CardBody>
    </Card>
  );
}
export { toHex };
