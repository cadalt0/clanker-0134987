'use client';
// Fee management — visible to everyone read-only; controls exist only when the unlocked ML-DSA key's hash equals the
// hook's immutable publicKeyHash (read on-chain). Signing is local; the connected EOA only relays and pays gas.
import * as React from 'react';
import { toast } from 'sonner';
import { keccak256, type Hex } from 'viem';
import { useQueryClient } from '@tanstack/react-query';
import type { PoolState } from '@/lib/chain/pools';
import { checkFeeUpdate, feeMessageFor, onchainFeeMessage, updateFeeTx } from '@/lib/chain/fee';
import { keySession } from '@/lib/crypto/session';
import { verifyPure } from '@/lib/crypto/mldsa';
import { toHex } from '@/lib/crypto/bytes';
import { fingerprint, fmtFee, fmtTime } from '@/lib/format';
import { attemptLog } from '@/lib/store/local';
import { useKeySession } from '@/hooks/use-store';
import { useEoa } from '@/hooks/use-eoa';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Notice, Row, Provenance, HexValue, TxLink } from '@/components/common';
import { BackupFileInput, PasswordUnlock } from '@/components/key-unlock';
import type { KeyRecord } from '@/lib/crypto/keystore';
import { PlaintextImport } from '@/components/key-unlock';

interface Signed { fee: number; nonce: bigint; deadline: bigint; message: Uint8Array; signature: Uint8Array; matchesHook: boolean; verifiedLocally: boolean }

export function FeeManagement({ state }: { state: PoolState }) {
  const { unlocked, publicKeyHash } = useKeySession();
  const isOperator = unlocked && publicKeyHash?.toLowerCase() === state.publicKeyHash.toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const nextAllowed = state.lastFeeUpdate + state.minUpdateInterval;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Fee authorization</CardTitle>
        {isOperator ? <Badge tone="ok">Operator key unlocked</Badge> : <Badge tone="neutral">Read-only</Badge>}
      </CardHeader>
      <CardBody>
        <Row k="Current fee" provenance="chain"><span className="num">{fmtFee(state.currentFee)}</span> <span className="text-subtle">({state.currentFee} pips)</span></Row>
        <Row k="Allowed range" provenance="chain"><span className="num">{fmtFee(state.minFee)} – {fmtFee(state.maxFee)}</span></Row>
        <Row k="Max step per update" provenance="chain"><span className="num">{fmtFee(state.maxFeeStep)}</span></Row>
        <Row k="Min interval" provenance="chain"><span className="num">{state.minUpdateInterval}s</span> {state.lastFeeUpdate > 0 && <span className="text-subtle">· next ≥ {fmtTime(nextAllowed)}{now < nextAllowed ? '' : ' (now)'}</span>}</Row>
        <Row k="Fee nonce" provenance="chain"><span className="num">{state.feeNonce.toString()}</span></Row>
        <Row k="Operator key fingerprint" provenance="chain"><span className="font-mono text-[12px]">{fingerprint(state.publicKeyHash)}</span></Row>
        <Row k="Key blob integrity" provenance="chain">{state.pkBlobCodehashLive === state.pkBlobCodehash ? <Badge tone="ok">matches pinned hash</Badge> : <Badge tone="bad">blob changed — verification disabled</Badge>}</Row>
        <div className="mt-4">{isOperator ? <OperatorPanel state={state} /> : <NonOperator state={state} unlocked={unlocked} />}</div>
      </CardBody>
    </Card>
  );
}

function NonOperator({ state, unlocked }: { state: PoolState; unlocked: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [rec, setRec] = React.useState<KeyRecord | null>(null);
  return (
    <>
      <Notice title="Only the pool’s ML-DSA operator can change the fee">
        {unlocked ? 'The unlocked key is not this hook’s operator key, so no controls are shown.' : 'Fee updates need a signature from the operator key whose hash is pinned in the hook.'} A connected EOA alone cannot authorize anything.
        <button className="ml-1 text-fg underline" onClick={() => setOpen(true)}>I am the operator</button>
      </Notice>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setRec(null); }}>
        <DialogContent title="Unlock operator key" description="The key is decrypted in this tab’s memory only. Controls appear only if its hash matches the hook’s on-chain publicKeyHash.">
          {!rec && <BackupFileInput onRecord={setRec} />}
          {rec && (rec.publicKeyHash.toLowerCase() !== state.publicKeyHash.toLowerCase()
            ? <Notice tone="bad" title="Not this pool’s operator key">Fingerprint {fingerprint(rec.publicKeyHash)} does not match the hook’s {fingerprint(state.publicKeyHash)}.</Notice>
            : rec.encryptedSeed ? <PasswordUnlock record={rec} onUnlocked={() => setOpen(false)} /> : <PlaintextImport record={rec} onEncrypted={(enc) => {
              const blob = new Blob([JSON.stringify(enc, null, 2)], { type: 'application/json' });
              const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `operator-key-${enc.publicKeyHash.slice(2, 10)}.encrypted.json`; a.click(); URL.revokeObjectURL(a.href);
              toast.success('Encrypted copy downloaded. Key unlocked in memory.'); setOpen(false);
            }} />)}
        </DialogContent>
      </Dialog>
    </>
  );
}

function OperatorPanel({ state }: { state: PoolState }) {
  const qc = useQueryClient();
  const eoa = useEoa();
  const [feeText, setFeeText] = React.useState(String(state.currentFee));
  const [ttl, setTtl] = React.useState('10');
  const [signed, setSigned] = React.useState<Signed | null>(null);
  const [busy, setBusy] = React.useState<'sign' | 'send' | null>(null);
  const [lastTx, setLastTx] = React.useState<Hex | null>(null);
  const fee = Number(feeText);
  const check = checkFeeUpdate(state, fee, Math.floor(Date.now() / 1000));
  const stale = signed && (signed.fee !== fee || signed.nonce !== state.feeNonce || BigInt(Math.floor(Date.now() / 1000)) > signed.deadline);

  async function sign() {
    setBusy('sign');
    try {
      const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.max(1, Math.min(60, Number(ttl) || 10)) * 60);
      const message = feeMessageFor(state.pool, state, fee, deadline);
      const onchain = await onchainFeeMessage(state.pool, fee, state.feeNonce, deadline);
      const matchesHook = onchain.toLowerCase() === toHex(message);
      if (!matchesHook) throw new Error('local message differs from hook.feeUpdateMessage — refusing to sign');
      const signature = keySession.sign(message);
      const verifiedLocally = verifyPure(signature, message, keySession.publicKey()!);
      setSigned({ fee, nonce: state.feeNonce, deadline, message, signature, matchesHook, verifiedLocally });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  }

  async function submit() {
    if (!signed) return;
    setBusy('send');
    try {
      const { hash } = await eoa.send({ ...updateFeeTx(state.pool, signed.fee, signed.nonce, signed.deadline, signed.signature), gas: 2_500_000n, label: `Relay ML-DSA fee update → ${fmtFee(signed.fee)}`, kind: 'mldsa-fee-update-relay' });
      setLastTx(hash); setSigned(null);
      await qc.invalidateQueries({ queryKey: ['pool-state', state.pool.id] });
      qc.invalidateQueries({ queryKey: ['fee-history', state.pool.id] });
    } catch (e) {
      attemptLog.add({ at: Math.floor(Date.now() / 1000), kind: 'fee-update', error: (e as Error).message.slice(0, 300) });
    } finally { setBusy(null); }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-bg p-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="new-fee">Proposed fee (pips)</Label>
          <Input id="new-fee" inputMode="numeric" value={feeText} onChange={(e) => { setFeeText(e.target.value.replace(/[^\d]/g, '')); setSigned(null); }} aria-invalid={!check.ok} />
          <div className="mt-1 text-[12px] text-subtle">= {Number.isFinite(fee) ? fmtFee(fee) : '—'}</div>
        </div>
        <div>
          <Label htmlFor="ttl">Deadline (minutes)</Label>
          <Input id="ttl" inputMode="numeric" value={ttl} onChange={(e) => { setTtl(e.target.value.replace(/[^\d]/g, '')); setSigned(null); }} />
          <div className="mt-1 text-[12px] text-subtle">1–60 min; signature is useless after it</div>
        </div>
      </div>
      {!check.ok && <FieldError>{check.problems.join(' · ')}</FieldError>}
      <Button className="w-full" variant="secondary" disabled={!check.ok} loading={busy === 'sign'} onClick={sign}>Sign with ML-DSA-44 (local)</Button>
      {signed && (
        <div className="space-y-1 rounded-lg border border-border p-3 text-[12.5px]">
          <Row k="Signed fee / nonce"><span className="num">{signed.fee} · nonce {signed.nonce.toString()}</span></Row>
          <Row k="Deadline"><span className="num">{fmtTime(Number(signed.deadline))}</span></Row>
          <Row k="Message (288 B)" provenance="chain">{signed.matchesHook ? <Badge tone="ok">= hook.feeUpdateMessage</Badge> : <Badge tone="bad">mismatch</Badge>}</Row>
          <Row k="keccak256(message)"><HexValue value={keccak256(signed.message)} className="max-w-[220px]" /></Row>
          <Row k="Signature (2420 B)" provenance="frontend">{signed.verifiedLocally ? <Badge tone="ok">verifies locally</Badge> : <Badge tone="bad">does not verify</Badge>}</Row>
          {stale && <FieldError>Inputs changed or the deadline passed — sign again.</FieldError>}
        </div>
      )}
      <Button className="w-full" disabled={!signed || !!stale || !eoa.isConnected} loading={busy === 'send'} onClick={submit}>
        {eoa.isConnected ? 'Submit via connected EOA (pays gas only)' : 'Connect an EOA to relay'}
      </Button>
      {lastTx && <div className="text-[12.5px] text-muted">Last update: <TxLink hash={lastTx} /></div>}
      <p className="text-[12px] leading-relaxed text-subtle">The hook verifies the ML-DSA signature on-chain (~1.4M gas). The relaying EOA cannot change the fee, nonce or deadline. A changed byte invalidates the signature.</p>
    </div>
  );
}
export { Provenance };
