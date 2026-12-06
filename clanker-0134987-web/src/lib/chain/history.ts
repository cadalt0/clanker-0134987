// Activity history reconstructed from on-chain logs only. Classification rules (never guessed):
//  - "ML-DSA wallet operation": the transaction called the EntryPoint AND the acting account is a factory-created
//    MLDSAAccount (factory.isAccount). Such an account can only act through ML-DSA-validated UserOperations.
//  - "ML-DSA trade authorization": a TradeAuthorized event from the hook in that transaction.
//  - "ML-DSA fee update": DynamicFeeUpdated from the hook (the hook only emits it after verifying an ML-DSA signature;
//    the EOA that sent the transaction only relayed it).
//  - Everything else that moved a pool is an "EOA transaction" (ECDSA-signed): router swaps by EOAs and swaps through
//    PoolSwapTest (a Uniswap TEST router, not the protected path).
import { type Address, type Hex } from 'viem';
import { entryPointAbi, factoryAbi, feeHookAbi, poolManagerAbi, routerAbi, swapGuardAbi } from './abis';
import { readClient } from './clients';
import { getLogsChunked } from './logs';
import { D, POOLS, token, type PoolConfig } from '@/config';

export type ActivityKind = 'mldsa-wallet-swap' | 'eoa-router-swap' | 'eoa-test-router-swap' | 'other-swap' | 'mldsa-fee-update' | 'mldsa-wallet-op' | 'account-created';
export const KIND_LABEL: Record<ActivityKind, string> = {
  'mldsa-wallet-swap': 'Swap · ML-DSA wallet',
  'eoa-router-swap': 'Swap · EOA via QuantumSwapRouter',
  'eoa-test-router-swap': 'Swap · EOA via PoolSwapTest (test router)',
  'other-swap': 'Swap · other caller',
  'mldsa-fee-update': 'Fee update · ML-DSA authorized',
  'mldsa-wallet-op': 'Wallet operation · ML-DSA UserOperation',
  'account-created': 'Smart wallet created',
};
export type AuthType = 'ECDSA (EOA transaction)' | 'ML-DSA-44 UserOperation' | 'ML-DSA-44 UserOperation + trade authorization' | 'ML-DSA-44 fee authorization (EOA-relayed)' | 'none (EOA transaction, factory call)';

export interface Activity {
  id: string; txHash: Hex; blockNumber: bigint; logIndex: number; timestamp?: number;
  kind: ActivityKind; auth: AuthType; poolId?: string; wallet?: Address; actor?: Address;
  pair?: string; amountText?: string; status: 'success' | 'failed'; gasUsed?: bigint; detail?: string;
  tradeAuthorized?: { nonce: bigint; usdValue: bigint };
}

const abs = (x: bigint) => (x < 0n ? -x : x);
const fmtAmt = (v: bigint, dec: number) => {
  const s = Number(v) / 10 ** dec;
  return s >= 1000 ? s.toLocaleString('en-US', { maximumFractionDigits: 2 }) : s.toLocaleString('en-US', { maximumSignificantDigits: 5 });
};

export async function poolActivity(p: PoolConfig): Promise<Activity[]> {
  const from = BigInt(p.deployBlock);
  const [swaps, routed, feeUpdates, tradeAuths] = await Promise.all([
    getLogsChunked({ address: D.official.poolManager as Address, abi: poolManagerAbi, eventName: 'Swap', args: { id: p.poolId }, fromBlock: from }),
    getLogsChunked({ address: D.core.quantumSwapRouter as Address, abi: routerAbi, eventName: 'Swapped', args: { poolId: p.poolId }, fromBlock: BigInt(D.core.quantumSwapRouterBlock) }),
    getLogsChunked({ address: p.hook, abi: feeHookAbi, eventName: 'DynamicFeeUpdated', fromBlock: from }),
    p.kind === 'swap-guard' ? getLogsChunked({ address: p.hook, abi: swapGuardAbi, eventName: 'TradeAuthorized', fromBlock: from }) : Promise.resolve([]),
  ]);
  const routedByTx = new Map(routed.map((r) => [r.transactionHash, r.args.account as Address]));
  const authByTx = new Map(tradeAuths.map((t) => [t.transactionHash, { nonce: t.args.nonce as bigint, usdValue: t.args.usdValue as bigint }]));
  const accounts = [...new Set([...routedByTx.values()])];
  const c = readClient();
  const isAcc = new Map<string, boolean>();
  await Promise.all(accounts.map(async (a) => isAcc.set(a.toLowerCase(), await c.readContract({ address: D.core.accountFactory as Address, abi: factoryAbi, functionName: 'isAccount', args: [a] }))));
  const t0 = token(p.currency0), t1 = token(p.currency1);
  const out: Activity[] = [];
  for (const s of swaps) {
    const a0 = s.args.amount0 as bigint, a1 = s.args.amount1 as bigint; // caller's delta: negative = paid in
    const zeroForOne = a0 < 0n;
    const [tin, tout, ain, aout] = zeroForOne ? [t0, t1, abs(a0), abs(a1)] : [t1, t0, abs(a1), abs(a0)];
    const sender = (s.args.sender as Address).toLowerCase();
    let kind: ActivityKind = 'other-swap';
    let auth: AuthType = 'ECDSA (EOA transaction)';
    let actor: Address | undefined;
    if (sender === D.core.quantumSwapRouter.toLowerCase()) {
      actor = routedByTx.get(s.transactionHash);
      if (actor && isAcc.get(actor.toLowerCase())) { kind = 'mldsa-wallet-swap'; auth = 'ML-DSA-44 UserOperation'; }
      else kind = 'eoa-router-swap';
    } else if (sender === D.official.poolSwapTest.toLowerCase()) kind = 'eoa-test-router-swap';
    const ta = authByTx.get(s.transactionHash);
    if (ta && kind === 'mldsa-wallet-swap') auth = 'ML-DSA-44 UserOperation + trade authorization';
    out.push({
      id: `${s.transactionHash}:${s.logIndex}`, txHash: s.transactionHash, blockNumber: s.blockNumber, logIndex: s.logIndex,
      kind, auth, poolId: p.id, actor, pair: `${tin.symbol} → ${tout.symbol}`,
      amountText: `${fmtAmt(ain, tin.decimals)} ${tin.symbol} → ${fmtAmt(aout, tout.decimals)} ${tout.symbol}`,
      status: 'success', tradeAuthorized: ta, detail: `fee ${(Number(s.args.fee) / 10_000).toFixed(2)}%`,
    });
  }
  for (const f of feeUpdates) {
    out.push({
      id: `${f.transactionHash}:${f.logIndex}`, txHash: f.transactionHash, blockNumber: f.blockNumber, logIndex: f.logIndex,
      kind: 'mldsa-fee-update', auth: 'ML-DSA-44 fee authorization (EOA-relayed)', poolId: p.id,
      pair: `${t0.symbol} / ${t1.symbol}`, amountText: `${f.args.oldFee} → ${f.args.newFee} (nonce ${f.args.nonce})`, status: 'success',
    });
  }
  return out;
}

export interface FeePoint { blockNumber: bigint; timestamp?: number; fee: number; nonce: bigint; txHash: Hex }
export async function feeHistory(p: PoolConfig): Promise<FeePoint[]> {
  const logs = await getLogsChunked({ address: p.hook, abi: feeHookAbi, eventName: 'DynamicFeeUpdated', fromBlock: BigInt(p.deployBlock) });
  return logs.map((l) => ({ blockNumber: l.blockNumber, fee: Number(l.args.newFee), nonce: l.args.nonce as bigint, txHash: l.transactionHash }));
}

/** UserOperations of one smart wallet, including failed executions (success=false). */
export async function walletActivity(wallet: Address, fromBlock: bigint): Promise<Activity[]> {
  const [ops, reasons] = await Promise.all([
    getLogsChunked({ address: D.official.entryPoint as Address, abi: entryPointAbi, eventName: 'UserOperationEvent', args: { sender: wallet }, fromBlock }),
    getLogsChunked({ address: D.official.entryPoint as Address, abi: entryPointAbi, eventName: 'UserOperationRevertReason', args: { sender: wallet }, fromBlock }),
  ]);
  const reasonByOp = new Map(reasons.map((r) => [r.args.userOpHash, r.args.revertReason]));
  return ops.map((o) => ({
    id: `${o.transactionHash}:${o.logIndex}`, txHash: o.transactionHash, blockNumber: o.blockNumber, logIndex: o.logIndex,
    kind: 'mldsa-wallet-op' as const, auth: 'ML-DSA-44 UserOperation' as const, wallet,
    amountText: `nonce ${o.args.nonce}`, status: o.args.success ? 'success' as const : 'failed' as const,
    gasUsed: o.args.actualGasUsed as bigint, detail: `userOpHash ${o.args.userOpHash}${reasonByOp.has(o.args.userOpHash) ? ' · reverted' : ''}`,
  }));
}

/** Fill timestamps (and gas where missing) with a bounded number of RPC calls. */
export async function enrich(rows: Activity[], limit = 80): Promise<Activity[]> {
  const c = readClient();
  const sorted = [...rows].sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1)).slice(0, limit);
  const blocks = [...new Set(sorted.map((r) => r.blockNumber))];
  const ts = new Map<bigint, number>();
  await Promise.all(blocks.map(async (b) => ts.set(b, Number((await c.getBlock({ blockNumber: b })).timestamp))));
  const txs = [...new Set(sorted.filter((r) => r.gasUsed === undefined || r.kind === 'eoa-test-router-swap' || r.kind === 'other-swap' || r.kind === 'eoa-router-swap').map((r) => r.txHash))];
  const rc = new Map<string, { gasUsed: bigint; from: Address; to: Address | null; status: string }>();
  await Promise.all(txs.map(async (h) => { const r = await c.getTransactionReceipt({ hash: h }); rc.set(h, { gasUsed: r.gasUsed, from: r.from, to: r.to, status: r.status }); }));
  return sorted.map((r) => {
    const x = rc.get(r.txHash);
    const row = { ...r, timestamp: ts.get(r.blockNumber) };
    if (x) {
      row.gasUsed = row.gasUsed ?? x.gasUsed;
      if (!row.actor && (r.kind === 'eoa-test-router-swap' || r.kind === 'other-swap')) row.actor = x.from;
      // safety net: an ML-DSA label requires the tx to have gone through the EntryPoint
      if (r.kind === 'mldsa-wallet-swap' && x.to?.toLowerCase() !== D.official.entryPoint.toLowerCase()) { row.kind = 'other-swap'; row.auth = 'ECDSA (EOA transaction)'; }
    }
    return row;
  });
}

export async function allPoolActivity(): Promise<Activity[]> {
  const parts = await Promise.all(POOLS.map((p) => poolActivity(p)));
  return parts.flat();
}
