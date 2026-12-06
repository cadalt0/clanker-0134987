// Browser persistence for NON-SECRET data and ENCRYPTED key backups only.
// Plaintext seeds / secret keys are never passed to these functions (see lib/crypto/session.ts).
import type { KeyRecord } from '@/lib/crypto/keystore';
import type { Address, Hex } from 'viem';

const ls = () => (typeof window === 'undefined' ? null : window.localStorage);
function read<T>(k: string, fallback: T): T {
  try { const v = ls()?.getItem(k); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function write(k: string, v: unknown) { ls()?.setItem(k, JSON.stringify(v)); window.dispatchEvent(new CustomEvent('clanker-store', { detail: k })); }

export interface StoredWallet {
  id: string; label: string; createdAt: string;
  publicKeyHash: Hex; account: Address | null; pkBlob: Address | null;
  /** encrypted backup (scrypt + AES-256-GCM) — refuses records without encryptedSeed */
  record: KeyRecord;
}
const WALLETS = 'clanker.wallets.v1', SELECTED = 'clanker.wallet.selected.v1';

export const walletStore = {
  list: (): StoredWallet[] => read<StoredWallet[]>(WALLETS, []),
  selectedId: (): string | null => read<string | null>(SELECTED, null),
  select: (id: string | null) => write(SELECTED, id),
  upsert(w: StoredWallet) {
    if (!w.record.encryptedSeed || w.record.unencrypted || w.record.seed) throw new Error('refusing to store an unencrypted key record');
    const all = walletStore.list().filter((x) => x.id !== w.id);
    write(WALLETS, [...all, w]);
  },
  remove(id: string) {
    write(WALLETS, walletStore.list().filter((x) => x.id !== id));
    if (walletStore.selectedId() === id) write(SELECTED, null);
  },
};

export type LocalTxKind = 'eoa-tx' | 'mldsa-userop' | 'mldsa-fee-update-relay';
export interface LocalTx { hash: Hex; label: string; kind: LocalTxKind; from: Address; at: number; status: 'pending' | 'success' | 'failed'; userOpHash?: Hex; gasUsed?: string }
const TXS = 'clanker.local-txs.v1';
export const txLog = {
  list: (): LocalTx[] => read<LocalTx[]>(TXS, []),
  add(t: LocalTx) { write(TXS, [t, ...txLog.list().filter((x) => x.hash !== t.hash)].slice(0, 300)); },
  update(hash: Hex, patch: Partial<LocalTx>) { write(TXS, txLog.list().map((x) => (x.hash === hash ? { ...x, ...patch } : x))); },
};

/** Failed attempts that never reached the chain (signature / bundler / validation rejections) — frontend-only record. */
export interface Attempt { at: number; kind: string; wallet?: Address; error: string }
const ATTEMPTS = 'clanker.failed-attempts.v1';
export const attemptLog = {
  list: (): Attempt[] => read<Attempt[]>(ATTEMPTS, []),
  add(a: Attempt) { write(ATTEMPTS, [a, ...attemptLog.list()].slice(0, 200)); },
  clear() { write(ATTEMPTS, []); },
};

