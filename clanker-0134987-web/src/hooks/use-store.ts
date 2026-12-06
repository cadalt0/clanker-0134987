'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { keySession } from '@/lib/crypto/session';

/** Re-render when the local (non-secret) store changes, in this tab or another. */
export function useStoreVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const f = () => setV((x) => x + 1);
    window.addEventListener('clanker-store', f);
    window.addEventListener('storage', f);
    return () => { window.removeEventListener('clanker-store', f); window.removeEventListener('storage', f); };
  }, []);
  return v;
}

/** Public view of the in-memory key session (never exposes secret material). */
export function useKeySession() {
  const unlocked = useSyncExternalStore(keySession.subscribe, keySession.isUnlocked, () => false);
  const publicKeyHash = useSyncExternalStore(keySession.subscribe, keySession.publicKeyHash, () => null);
  return { unlocked, publicKeyHash };
}

export function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}
