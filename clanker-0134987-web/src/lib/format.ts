import { formatUnits, parseUnits } from 'viem';

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : '—');

/** Group a hex hash into a human-checkable fingerprint, e.g. "f0d8 4d49 7397 53f9 · … · 2e2c". */
export const fingerprint = (h?: string | null) => {
  if (!h) return '—';
  const x = h.replace(/^0x/, '');
  return `${x.slice(0, 16).match(/.{4}/g)!.join(' ')} … ${x.slice(-8).match(/.{4}/g)!.join(' ')}`;
};

export function fmtToken(v: bigint | undefined | null, decimals: number, maxFrac = 6): string {
  if (v === undefined || v === null) return '—';
  const s = formatUnits(v, decimals);
  const [i, f = ''] = s.split('.');
  const int = BigInt(i.replace('-', '')).toLocaleString('en-US');
  const frac = f.slice(0, maxFrac).replace(/0+$/, '');
  return `${s.startsWith('-') ? '-' : ''}${int}${frac ? '.' + frac : ''}`;
}

export function fmtUsd18(v: bigint | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const n = Number(v / 10n ** 12n) / 1e6;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}
export const fmtUsd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n < 10 ? 4 : 2 });
export const fmtFee = (pips: number) => `${(pips / 10_000).toFixed(pips % 100 === 0 ? 2 : 4)}%`;
export const fmtNum = (n: number, d = 2) => n.toLocaleString('en-US', { maximumFractionDigits: d });

export function fmtAgo(ts?: number) {
  if (!ts) return '—';
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export const fmtTime = (ts?: number) => (ts ? new Date(ts * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Strict decimal input parser: returns null on invalid / too many decimals (no float rounding anywhere). */
export function parseAmount(text: string, decimals: number): bigint | null {
  const t = text.trim();
  if (!/^\d*(\.\d*)?$/.test(t) || t === '' || t === '.') return null;
  const frac = t.split('.')[1] ?? '';
  if (frac.length > decimals) return null;
  try { return parseUnits(t, decimals); } catch { return null; }
}

export const fmtCompact = (v: bigint | number) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 });
