'use client';
// Unlock an ML-DSA-44 key into the in-memory session: from a stored encrypted wallet, or from a backup file.
import * as React from 'react';
import { toast } from 'sonner';
import { Upload } from 'lucide-react';
import { parseRecord, decryptSeed, encryptSeed, type KeyRecord, MIN_PASSWORD_LENGTH } from '@/lib/crypto/keystore';
import { keySession } from '@/lib/crypto/session';
import { wipe } from '@/lib/crypto/bytes';
import { fingerprint } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { Progress } from '@/components/ui/misc';
import { Notice } from '@/components/common';

export function PasswordUnlock({ record, onUnlocked, cta = 'Unlock' }: { record: KeyRecord; onUnlocked?: () => void; cta?: string }) {
  const [pw, setPw] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        try {
          const seed = await decryptSeed(record, pw, (f) => setProgress(f * 100));
          keySession.unlock(seed); // session takes ownership and wipes on lock
          setPw('');
          toast.success('ML-DSA key unlocked (memory only)');
          onUnlocked?.();
        } catch (x) {
          setErr((x as Error).message);
        } finally { setBusy(false); setProgress(0); }
      }}
    >
      <div>
        <Label htmlFor="unlock-pw">Backup password</Label>
        <Input id="unlock-pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={!!err} autoFocus />
        <FieldError>{err}</FieldError>
      </div>
      {busy && <div className="space-y-1"><Progress value={progress} label="Deriving key (scrypt)" /><p className="text-[12px] text-subtle">Deriving the decryption key (scrypt, N=2¹⁷)…</p></div>}
      <Button type="submit" className="w-full" loading={busy} disabled={!pw}>{cta}</Button>
    </form>
  );
}

/** Load a backup file. Encrypted files go straight to password unlock; a plaintext CLI file needs explicit consent + re-encryption. */
export function BackupFileInput({ onRecord }: { onRecord: (r: KeyRecord) => void }) {
  const [err, setErr] = React.useState<string | null>(null);
  const [drag, setDrag] = React.useState(false);
  const read = async (f: File) => {
    setErr(null);
    if (f.size > 64 * 1024) { setErr('file too large to be a key backup'); return; }
    try { onRecord(parseRecord(await f.text())); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div>
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center text-[13px] ${drag ? 'border-border-strong bg-surface-2' : 'border-border'}`}
      >
        <Upload className="h-5 w-5 text-muted" aria-hidden />
        <span className="text-fg">Choose or drop an encrypted backup (.json)</span>
        <span className="text-[12px] text-subtle">Read locally. Nothing is uploaded.</span>
        <input type="file" accept="application/json,.json" className="sr-only" data-testid="backup-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} />
      </label>
      <FieldError>{err}</FieldError>
    </div>
  );
}

/** For plaintext CLI records: confirm, unlock, and produce an encrypted record (the plaintext is never stored). */
export function PlaintextImport({ record, onEncrypted }: { record: KeyRecord; onEncrypted: (r: KeyRecord) => void }) {
  const [ok, setOk] = React.useState(false);
  const [pw, setPw] = React.useState('');
  const [pw2, setPw2] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const problem = pw.length && pw.length < MIN_PASSWORD_LENGTH ? `at least ${MIN_PASSWORD_LENGTH} characters` : pw2 && pw !== pw2 ? 'passwords do not match' : null;
  return (
    <div className="space-y-3">
      <Notice tone="bad" title="This key file is NOT encrypted">
        Anyone who has read this file can control the key. It will be unlocked in memory, encrypted with a password you choose, and the plaintext is never stored. Treat the original file as compromised if it has been copied or shared.
      </Notice>
      <div className="text-[12px] text-muted">Key fingerprint <span className="font-mono text-fg">{fingerprint(record.publicKeyHash)}</span></div>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-0.5" /> I understand and want to import this plaintext key.</label>
      <div><Label htmlFor="pt-pw">New password</Label><Input id="pt-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
      <div><Label htmlFor="pt-pw2">Confirm password</Label><Input id="pt-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /><FieldError>{problem}</FieldError></div>
      {busy && <Progress value={progress} label="Encrypting" />}
      <Button className="w-full" disabled={!ok || !pw || pw !== pw2 || !!problem} loading={busy} onClick={async () => {
        setBusy(true);
        try {
          const seed = await decryptSeed(record, null);
          const enc = await encryptSeed(seed.slice(), pw, { onProgress: (f) => setProgress(f * 100), wallet: record.wallet });
          keySession.unlock(seed);
          setPw(''); setPw2('');
          onEncrypted(enc);
        } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
      }}>Import and encrypt</Button>
    </div>
  );
}

export function useWipeOnUnmount(buf: Uint8Array | null) {
  React.useEffect(() => () => wipe(buf), [buf]);
}
