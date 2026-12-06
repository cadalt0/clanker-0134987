// Revert / bundler error decoding into user-facing, honest messages.
import { decodeErrorResult, type Hex, BaseError } from 'viem';
import { allErrorsAbi } from './abis';

export const ORACLE_STATUS = ['OK', 'UNSUPPORTED_CURRENCY', 'FEED_CALL_FAILED', 'NON_POSITIVE_PRICE', 'PRICE_TOO_LARGE', 'INCOMPLETE_ROUND', 'STALE_PRICE', 'FUTURE_TIMESTAMP'] as const;

export interface DecodedRevert { name: string; args: readonly unknown[]; wrapped?: boolean; text: string }

const fmt = (v: unknown) => (typeof v === 'bigint' ? v.toString() : String(v));

export function decodeRevert(data: Hex | undefined | null): DecodedRevert {
  if (!data || data === '0x') return { name: 'EmptyRevert', args: [], text: 'reverted without a reason' };
  try {
    const d = decodeErrorResult({ abi: allErrorsAbi, data });
    if (d.errorName === 'WrappedError') {
      const inner = decodeRevert((d.args as readonly unknown[])[2] as Hex);
      return { ...inner, wrapped: true, text: `hook: ${inner.text}` };
    }
    if (d.errorName === 'UnexpectedRevertBytes') return decodeRevert((d.args as readonly unknown[])[0] as Hex); // V4Quoter wrapper
    if (d.errorName === 'FailedOpWithRevert') {
      const [, reason, inner] = d.args as readonly [bigint, string, Hex];
      const i = decodeRevert(inner);
      return { name: 'FailedOpWithRevert', args: d.args as readonly unknown[], text: `${reason}: ${i.text}` };
    }
    const args = (d.args ?? []) as readonly unknown[];
    return { name: d.errorName, args, text: humanize(d.errorName, args) };
  } catch {
    // MLDSAAccount / BaseAccount require() strings are Error(string) and handled above; anything else is unknown
    return { name: 'Unknown', args: [], text: `unrecognised revert ${data.slice(0, 10)}` };
  }
}

export function humanize(name: string, a: readonly unknown[]): string {
  switch (name) {
    case 'TradeAuthorizationRequired': return `this swap is above $10,000 (or the oracle is not OK: ${ORACLE_STATUS[Number(a[3])] ?? a[3]}) and needs an ML-DSA trade authorization`;
    case 'LargeSwapRequiresTrustedRouter': return `swaps above $10,000 (or with oracle status ${ORACLE_STATUS[Number(a[3])] ?? a[3]}) must go through the QuantumSwapRouter`;
    case 'UnknownAccount': return `${fmt(a[0])} is not an ML-DSA account created by the factory; large swaps need an ML-DSA smart wallet`;
    case 'TradeAuthorizationExpired': return 'the trade authorization deadline has passed';
    case 'InvalidTradeNonce': return `trade nonce mismatch (expected ${fmt(a[0])}, got ${fmt(a[1])})`;
    case 'InvalidTradeSignature': return 'the ML-DSA trade signature is invalid';
    case 'TradeLimitViolated': return 'the executed amounts violate the signed limit';
    case 'InvalidSignature': return 'the ML-DSA signature is invalid for this message';
    case 'InvalidNonce': return 'the fee-update nonce is not the current nonce';
    case 'SignatureExpired': return 'the signed deadline has passed';
    case 'FeeOutOfBounds': return 'the fee is outside the hook’s [minFee, maxFee] range';
    case 'FeeStepTooLarge': return 'the fee change exceeds maxFeeStep';
    case 'UpdateTooSoon': return 'minUpdateInterval has not elapsed since the last fee update';
    case 'PkBlobTampered': return 'the key blob code hash changed (verification disabled)';
    case 'SlippageExceeded': return `slippage limit exceeded (in ${fmt(a[0])}, out ${fmt(a[1])}, limit ${fmt(a[2])})`;
    case 'DeadlineExpired': return 'the swap deadline has passed';
    case 'FailedOp': return explainAA(String(a[1]));
    case 'Error': return String(a[0]);
    default: return `${name}(${a.map(fmt).join(', ')})`;
  }
}

const AA: Record<string, string> = {
  AA10: 'account already deployed (initCode must be empty)',
  AA13: 'account creation (initCode) failed',
  AA20: 'smart account is not deployed',
  AA21: 'smart account has not enough ETH to prefund gas — send Base Sepolia ETH to the wallet',
  AA22: 'signature expired or not yet valid',
  AA23: 'account validation reverted',
  AA24: 'ML-DSA signature rejected by the account',
  AA25: 'invalid account nonce',
  AA26: 'verificationGasLimit too low',
  AA31: 'paymaster deposit too low', AA33: 'paymaster validation reverted', AA34: 'paymaster signature error',
  AA40: 'verification used more gas than verificationGasLimit',
  AA41: 'too little verification gas',
  AA51: 'prefund below actual gas cost',
  AA95: 'out of gas (transaction gas too low for the operation)',
};
export const explainAA = (reason: string) => {
  const m = reason.match(/AA\d\d/);
  return m ? `${m[0]}: ${AA[m[0]] ?? reason}` : reason;
};

export type UserOpErrorKind = 'invalid-signature' | 'nonce' | 'expired' | 'gas' | 'insufficient-funds' | 'execution' | 'bundler' | 'network' | 'locked' | 'not-deployed' | 'unknown';
export class UserOpError extends Error {
  constructor(public kind: UserOpErrorKind, message: string, public detail?: unknown) { super(message); this.name = 'UserOpError'; }
}

/** Classify an error string/body from a bundler or EntryPoint. */
export function classifyBundlerError(e: { code?: number; message?: string; data?: unknown }): UserOpError {
  const msg = e.message ?? 'bundler error';
  const aa = msg.match(/AA\d\d/)?.[0];
  if (aa === 'AA24' || /signature/i.test(msg)) return new UserOpError('invalid-signature', explainAA(msg), e);
  if (aa === 'AA25' || /nonce/i.test(msg)) return new UserOpError('nonce', explainAA(msg), e);
  if (aa === 'AA22' || /expired|not due/i.test(msg)) return new UserOpError('expired', explainAA(msg), e);
  if (aa === 'AA21' || /prefund|insufficient funds|didn.t pay/i.test(msg)) return new UserOpError('insufficient-funds', explainAA(msg), e);
  if (aa === 'AA20') return new UserOpError('not-deployed', explainAA(msg), e);
  if (aa && ['AA26', 'AA40', 'AA41', 'AA51', 'AA95'].includes(aa)) return new UserOpError('gas', explainAA(msg), e);
  if (/execution reverted|reverted during simulation|-32521/i.test(msg) || e.code === -32521) {
    const data = typeof e.data === 'string' ? e.data : (e.data as { revertData?: string })?.revertData;
    const d = data && data.startsWith('0x') ? decodeRevert(data as Hex).text : null;
    return new UserOpError('execution', d ? `the call would revert: ${d}` : msg, e);
  }
  return new UserOpError('bundler', aa ? explainAA(msg) : msg, e);
}

/** Pull revert data out of a viem error (eth_call / estimateGas / writeContract). */
export function revertDataOf(err: unknown): Hex | undefined {
  if (err instanceof BaseError) {
    const found = err.walk((x) => typeof (x as { data?: unknown })?.data === 'string' && String((x as { data: string }).data).startsWith('0x'));
    const d = (found as { data?: Hex } | null)?.data;
    if (d) return d;
    const raw = err.walk((x) => typeof (x as { raw?: unknown })?.raw === 'string');
    return (raw as { raw?: Hex } | null)?.raw;
  }
  const d = (err as { data?: unknown })?.data;
  return typeof d === 'string' ? (d as Hex) : undefined;
}

/** Best-effort one-line message for any error shown in a toast. */
export function errorMessage(err: unknown): string {
  if (err instanceof UserOpError) return err.message;
  const data = revertDataOf(err);
  if (data && data !== '0x' && data.length >= 10) {
    const d = decodeRevert(data);
    if (d.name !== 'Unknown') return d.text;
  }
  if (err instanceof BaseError) {
    if (/User rejected|denied/i.test(err.message)) return 'request rejected in the wallet';
    if (/fetch failed|Failed to fetch|NetworkError|timed out|HTTP request failed/i.test(err.message)) return 'network error: the RPC endpoint did not respond — check your connection and retry';
    return err.shortMessage || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
