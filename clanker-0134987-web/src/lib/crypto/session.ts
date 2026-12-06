// In-memory holder for the unlocked ML-DSA-44 key. The ONLY place a secret exists in the app.
//  - never written to localStorage / sessionStorage / IndexedDB / cookies, never sent over the network, never logged
//  - not stored in React state (avoids copies in devtools / fiber trees); components get the public data only
//  - lock() overwrites the seed and secret key bytes; auto-lock on idle timeout and on page hide is configurable
import { wipe, keccakHex, type Hex } from './bytes';
import { keygenFromSeed, signPure } from './mldsa';

type Listener = () => void;
let seed: Uint8Array | null = null;
let secretKey: Uint8Array | null = null;
let publicKey: Uint8Array | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let idleMs = 10 * 60 * 1000;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const keySession = {
  subscribe(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; },
  isUnlocked: () => secretKey !== null,
  publicKey: (): Uint8Array | null => (publicKey ? publicKey.slice() : null),
  publicKeyHash: (): Hex | null => (publicKey ? keccakHex(publicKey) : null),
  setIdleTimeout(ms: number) { idleMs = ms; touch(); },

  /** Takes ownership of `s` (it will be wiped on lock). */
  unlock(s: Uint8Array) {
    keySession.lock();
    const k = keygenFromSeed(s);
    seed = s; secretKey = k.secretKey; publicKey = k.publicKey;
    touch();
    emit();
  },

  /** Signs `message` locally (pure ML-DSA-44, empty context, hedged). */
  sign(message: Uint8Array): Uint8Array {
    if (!secretKey) throw new Error('wallet is locked');
    touch();
    return signPure(message, secretKey);
  },

  /** Returns a copy of the seed for encrypted export only; caller must wipe it. */
  exportSeedForEncryption(): Uint8Array {
    if (!seed) throw new Error('wallet is locked');
    return seed.slice();
  },

  lock() {
    wipe(seed, secretKey);
    seed = null; secretKey = null; publicKey = null;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    emit();
  },
};

function touch() {
  if (idleTimer) clearTimeout(idleTimer);
  if (secretKey && idleMs > 0) idleTimer = setTimeout(() => keySession.lock(), idleMs);
}
