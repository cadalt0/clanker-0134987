'use client';
// Runs an ML-DSA-signed UserOperation for the selected smart wallet with stage tracking, toasts and local logging.
import * as React from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import { sendUserOp, type Call, type OpReceipt, type Stage } from '@/lib/chain/userop';
import { UserOpError } from '@/lib/chain/errors';
import { keySession } from '@/lib/crypto/session';
import { txLog, attemptLog } from '@/lib/store/local';

export const STAGE_LABEL: Record<Stage, string> = {
  prepare: 'Preparing operation', estimate: 'Estimating gas with the bundler', sign: 'Signing locally with ML-DSA-44',
  submit: 'Submitting to the bundler', pending: 'Waiting for inclusion', done: 'Included',
};
export const STAGES: Stage[] = ['prepare', 'estimate', 'sign', 'submit', 'pending', 'done'];

export function useUserOp(account: Address | null | undefined) {
  const qc = useQueryClient();
  const [stage, setStage] = React.useState<Stage | null>(null);
  const [error, setError] = React.useState<UserOpError | Error | null>(null);
  const [receipt, setReceipt] = React.useState<OpReceipt | null>(null);

  async function run(label: string, calls: Call[] | (() => Promise<Call[]>)): Promise<OpReceipt | null> {
    if (!account) { toast.error('No smart wallet selected'); return null; }
    if (!keySession.isUnlocked()) { toast.error('Unlock the ML-DSA key first'); return null; }
    setError(null); setReceipt(null); setStage('prepare');
    const id = toast.loading(`${label}: preparing…`);
    try {
      const c = typeof calls === 'function' ? await calls() : calls;
      const r = await sendUserOp({
        sender: account, calls: c,
        signer: { sign: (m) => keySession.sign(m), publicKey: keySession.publicKey()! },
        onStage: (s) => { setStage(s); toast.loading(`${label}: ${STAGE_LABEL[s].toLowerCase()}…`, { id }); },
      });
      setReceipt(r);
      txLog.add({ hash: r.txHash, label, kind: 'mldsa-userop', from: account, at: Math.floor(Date.now() / 1000), status: r.success ? 'success' : 'failed', userOpHash: r.userOpHash, gasUsed: r.actualGasUsed.toString() });
      if (r.success) toast.success(`${label}: confirmed`, { id });
      else {
        toast.error(`${label}: included but execution reverted${r.revertReason ? ` — ${r.revertReason}` : ''}`, { id });
        attemptLog.add({ at: Math.floor(Date.now() / 1000), kind: 'userop-execution-reverted', wallet: account, error: r.revertReason ?? 'reverted' });
      }
      qc.invalidateQueries();
      return r;
    } catch (e) {
      const err = e as UserOpError | Error;
      setError(err); setStage(null);
      toast.error(`${label}: ${err.message}`, { id, duration: 9000 });
      attemptLog.add({ at: Math.floor(Date.now() / 1000), kind: `userop-${(err as UserOpError).kind ?? 'error'}`, wallet: account, error: err.message.slice(0, 300) });
      return null;
    }
  }
  return { run, stage, error, receipt, busy: stage !== null && stage !== 'done' && !error, reset: () => { setStage(null); setError(null); setReceipt(null); } };
}
