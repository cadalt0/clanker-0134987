// ERC-4337 EntryPoint v0.7 UserOperations for the ML-DSA-44 smart account.
//
// Flow: prepare calls -> nonce + gas price -> bundler estimate (with a correctly-shaped but non-matching signature so
// the full ML-DSA verification cost is measured) -> final op -> userOpHash (computed locally AND read from the
// EntryPoint; must match) -> local ML-DSA signature over MLDSAAccount.userOpMessage -> local self-verification ->
// eth_sendUserOperation -> poll eth_getUserOperationReceipt.
// The signature never leaves the browser except inside the UserOperation itself. ECDSA is never used.
import { concat, encodeAbiParameters, encodeFunctionData, keccak256, numberToHex, pad, toHex as vToHex, type Address, type Hex, decodeEventLog } from 'viem';
import { accountAbi, entryPointAbi } from './abis';
import { readClient } from './clients';
import { classifyBundlerError, decodeRevert, UserOpError } from './errors';
import { network, DEFAULT_CHAIN_ID } from '@/config/networks';
import { userOpMessage, packUserOpSignature } from '@/lib/crypto/messages';
import { toHex, fromHex } from '@/lib/crypto/bytes';
import { verifyPure } from '@/lib/crypto/mldsa';

export interface Call { target: Address; value?: bigint; data?: Hex }
export interface UserOp {
  sender: Address; nonce: bigint; factory?: Address; factoryData?: Hex; callData: Hex;
  callGasLimit: bigint; verificationGasLimit: bigint; preVerificationGas: bigint;
  maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; signature: Hex;
}
export interface PackedUserOperation {
  sender: Address; nonce: bigint; initCode: Hex; callData: Hex; accountGasLimits: Hex; preVerificationGas: bigint;
  gasFees: Hex; paymasterAndData: Hex; signature: Hex;
}
export interface Signer {
  /** pure ML-DSA-44 signature (2420 bytes) over `message` */
  sign(message: Uint8Array): Uint8Array;
  publicKey: Uint8Array;
}

const ep = (chainId: number) => network(chainId).deployments.official.entryPoint as Address;

export function callDataFor(calls: Call[]): Hex {
  if (calls.length === 0) throw new Error('no calls');
  if (calls.length === 1) {
    const c = calls[0];
    return encodeFunctionData({ abi: accountAbi, functionName: 'execute', args: [c.target, c.value ?? 0n, c.data ?? '0x'] });
  }
  return encodeFunctionData({ abi: accountAbi, functionName: 'executeBatch', args: [calls.map((c) => ({ target: c.target, value: c.value ?? 0n, data: c.data ?? '0x' }))] });
}

export function pack(op: UserOp): PackedUserOperation {
  return {
    sender: op.sender, nonce: op.nonce,
    initCode: op.factory ? concat([op.factory, op.factoryData ?? '0x']) : '0x',
    callData: op.callData,
    accountGasLimits: pad(numberToHex((op.verificationGasLimit << 128n) | op.callGasLimit), { size: 32 }),
    preVerificationGas: op.preVerificationGas,
    gasFees: pad(numberToHex((op.maxPriorityFeePerGas << 128n) | op.maxFeePerGas), { size: 32 }),
    paymasterAndData: '0x', signature: op.signature,
  };
}

/** EntryPoint v0.7 getUserOpHash, computed locally. */
export function localUserOpHash(op: UserOp, chainId = DEFAULT_CHAIN_ID): Hex {
  const p = pack(op);
  const inner = keccak256(encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }],
    [p.sender, p.nonce, keccak256(p.initCode), keccak256(p.callData), p.accountGasLimits, p.preVerificationGas, p.gasFees, keccak256(p.paymasterAndData)],
  ));
  return keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }], [inner, ep(chainId), BigInt(chainId)]));
}

export const onchainUserOpHash = (op: UserOp, chainId = DEFAULT_CHAIN_ID) =>
  readClient(chainId).readContract({ address: ep(chainId), abi: entryPointAbi, functionName: 'getUserOpHash', args: [pack(op)] });

/** JSON-RPC (unpacked v0.7) representation for the bundler. */
export function toRpc(op: UserOp) {
  const h = (n: bigint) => numberToHex(n);
  return {
    sender: op.sender, nonce: h(op.nonce), ...(op.factory ? { factory: op.factory, factoryData: op.factoryData ?? '0x' } : {}),
    callData: op.callData, callGasLimit: h(op.callGasLimit), verificationGasLimit: h(op.verificationGasLimit),
    preVerificationGas: h(op.preVerificationGas), maxFeePerGas: h(op.maxFeePerGas), maxPriorityFeePerGas: h(op.maxPriorityFeePerGas),
    signature: op.signature,
  };
}

let rpcId = 1;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** JSON-RPC to the ERC-4337 bundler. Retries rate limits (HTTP 429) and transient network failures with backoff. */
export async function bundlerRpc<T>(method: string, params: unknown[], chainId = DEFAULT_CHAIN_ID, attempts = 7): Promise<T> {
  let lastNetworkError: UserOpError | null = null;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(Math.min(1000 * 2 ** (i - 1), 8000) + Math.floor(Math.random() * 400));
    let res: Response;
    try {
      res = await fetch(network(chainId).bundlerUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
      });
    } catch (e) {
      lastNetworkError = new UserOpError('network', `bundler unreachable: ${(e as Error).message}`, e);
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      lastNetworkError = new UserOpError('network', res.status === 429 ? 'bundler rate limit reached (HTTP 429) — retried with backoff; try again shortly' : `bundler returned HTTP ${res.status}`);
      continue;
    }
    const body = await res.json().catch(() => null) as { result?: T; error?: { code?: number; message?: string; data?: unknown } } | null;
    if (!body) throw new UserOpError('network', `bundler returned HTTP ${res.status} without a JSON body`);
    if (body.error) throw classifyBundlerError(body.error);
    return body.result as T;
  }
  throw lastNetworkError ?? new UserOpError('network', 'bundler request failed');
}

export async function gasPrice(chainId = DEFAULT_CHAIN_ID) {
  try {
    const r = await bundlerRpc<{ fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } }>('pimlico_getUserOperationGasPrice', [], chainId);
    return { maxFeePerGas: BigInt(r.fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(r.fast.maxPriorityFeePerGas), source: 'bundler' as const };
  } catch {
    const b = await readClient(chainId).getBlock();
    return { maxFeePerGas: (b.baseFeePerGas ?? 5_000_000n) * 4n + 20_000_000n, maxPriorityFeePerGas: 1_000_000n, source: 'rpc' as const };
  }
}

export interface Validity { validUntil: number; validAfter: number }
const VALIDITY_SECONDS = 15 * 60;

function signatureFor(signer: Signer, hash: Hex, v: Validity): Hex {
  const msg = userOpMessage({ userOpHash: hash, validUntil: v.validUntil, validAfter: v.validAfter });
  const sig = signer.sign(msg);
  if (!verifyPure(sig, msg, signer.publicKey)) throw new UserOpError('invalid-signature', 'local self-check failed: the ML-DSA signature does not verify against the wallet public key');
  return toHex(packUserOpSignature(v, sig));
}

export type Stage = 'prepare' | 'estimate' | 'sign' | 'submit' | 'pending' | 'done';

export interface PreparedOp { op: UserOp; hash: Hex; validity: Validity; requiredPrefund: bigint }

/** Build, estimate and sign. Does not submit. */
export async function prepareUserOp(args: {
  sender: Address; calls: Call[]; signer: Signer; chainId?: number; onStage?: (s: Stage) => void; validitySeconds?: number;
  gasOverrides?: Partial<Pick<UserOp, 'callGasLimit' | 'verificationGasLimit' | 'preVerificationGas'>>;
}): Promise<PreparedOp> {
  const chainId = args.chainId ?? DEFAULT_CHAIN_ID;
  const client = readClient(chainId);
  args.onStage?.('prepare');
  const code = await client.getCode({ address: args.sender });
  if (!code || code === '0x') throw new UserOpError('not-deployed', 'the smart wallet is not deployed yet');
  const callData = callDataFor(args.calls);
  const [nonce, price] = await Promise.all([
    client.readContract({ address: ep(chainId), abi: entryPointAbi, functionName: 'getNonce', args: [args.sender, 0n] }),
    gasPrice(chainId),
  ]);
  let op: UserOp = {
    sender: args.sender, nonce, callData, callGasLimit: 3_000_000n, verificationGasLimit: 3_000_000n, preVerificationGas: 200_000n,
    ...price, signature: '0x',
  };
  const now = Math.floor(Date.now() / 1000);
  const validity: Validity = { validUntil: now + (args.validitySeconds ?? VALIDITY_SECONDS), validAfter: 0 };

  args.onStage?.('estimate');
  // Estimation signature: real ML-DSA signature, correct layout, over a DIFFERENT message (validity zeroed) — the
  // verifier runs to completion and returns false, so the bundler measures the true verification cost.
  const dummyHash = keccak256(vToHex('clanker-0134987 gas estimation'));
  const dummy = signatureFor(args.signer, dummyHash, validity);
  op.signature = dummy;
  const est = await bundlerRpc<{ verificationGasLimit: Hex; callGasLimit: Hex; preVerificationGas: Hex }>('eth_estimateUserOperationGas', [toRpc(op), ep(chainId)], chainId);
  const up = (h: Hex, num = 12n) => (BigInt(h) * num) / 10n;
  op = {
    ...op,
    verificationGasLimit: args.gasOverrides?.verificationGasLimit ?? up(est.verificationGasLimit),
    callGasLimit: args.gasOverrides?.callGasLimit ?? up(est.callGasLimit, 13n),
    preVerificationGas: args.gasOverrides?.preVerificationGas ?? up(est.preVerificationGas),
    signature: '0x',
  };
  const requiredPrefund = (op.verificationGasLimit + op.callGasLimit + op.preVerificationGas) * op.maxFeePerGas;
  const [bal, dep] = await Promise.all([
    client.getBalance({ address: args.sender }),
    client.readContract({ address: ep(chainId), abi: entryPointAbi, functionName: 'balanceOf', args: [args.sender] }),
  ]);
  if (bal + dep < requiredPrefund) {
    throw new UserOpError('insufficient-funds', `the wallet needs at least ${requiredPrefund} wei of ETH (balance + EntryPoint deposit) to prefund this operation; it has ${bal + dep}`);
  }

  args.onStage?.('sign');
  const hash = localUserOpHash(op, chainId);
  const onchain = await onchainUserOpHash(op, chainId);
  if (onchain !== hash) throw new UserOpError('unknown', `userOpHash mismatch (local ${hash} vs EntryPoint ${onchain}); refusing to sign`);
  op.signature = signatureFor(args.signer, hash, validity);
  return { op, hash, validity, requiredPrefund };
}

export interface OpReceipt {
  userOpHash: Hex; txHash: Hex; success: boolean; actualGasUsed: bigint; actualGasCost: bigint; revertReason: string | null; blockNumber: bigint;
}

export async function submitUserOp(p: PreparedOp, opts: { chainId?: number; onStage?: (s: Stage) => void; timeoutMs?: number } = {}): Promise<OpReceipt> {
  const chainId = opts.chainId ?? DEFAULT_CHAIN_ID;
  opts.onStage?.('submit');
  const opHash = await bundlerRpc<Hex>('eth_sendUserOperation', [toRpc(p.op), ep(chainId)], chainId);
  if (opHash.toLowerCase() !== p.hash.toLowerCase()) throw new UserOpError('bundler', `bundler returned an unexpected userOpHash ${opHash}`);
  opts.onStage?.('pending');
  return waitForUserOp(opHash, { chainId, timeoutMs: opts.timeoutMs, onStage: opts.onStage });
}

interface RpcReceipt { success: boolean; actualGasUsed: Hex; actualGasCost: Hex; reason?: Hex; receipt: { transactionHash: Hex; blockNumber: Hex; logs: { address: Address; data: Hex; topics: [Hex, ...Hex[]] }[] } }

export async function waitForUserOp(opHash: Hex, opts: { chainId?: number; timeoutMs?: number; onStage?: (s: Stage) => void } = {}): Promise<OpReceipt> {
  const chainId = opts.chainId ?? DEFAULT_CHAIN_ID;
  const deadline = Date.now() + (opts.timeoutMs ?? 180_000);
  while (Date.now() < deadline) {
    await sleep(3000);
    let r: RpcReceipt | null = null;
    try { r = await bundlerRpc<RpcReceipt | null>('eth_getUserOperationReceipt', [opHash], chainId); } catch (e) {
      if (e instanceof UserOpError && e.kind === 'network') continue;
      throw e;
    }
    if (!r) continue;
    let revertReason: string | null = null;
    for (const log of r.receipt.logs) {
      if (log.address.toLowerCase() !== ep(chainId).toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: entryPointAbi, data: log.data, topics: log.topics });
        if (ev.eventName === 'UserOperationRevertReason' && ev.args.userOpHash.toLowerCase() === opHash.toLowerCase()) revertReason = decodeRevert(ev.args.revertReason).text;
      } catch { /* other events */ }
    }
    if (!r.success && !revertReason && r.reason) revertReason = decodeRevert(r.reason).text;
    opts.onStage?.('done');
    return {
      userOpHash: opHash, txHash: r.receipt.transactionHash, success: r.success, actualGasUsed: BigInt(r.actualGasUsed),
      actualGasCost: BigInt(r.actualGasCost), revertReason, blockNumber: BigInt(r.receipt.blockNumber),
    };
  }
  throw new UserOpError('network', `UserOperation ${opHash} was not included within the timeout; it may still be included — check the Transactions page`);
}

/** Full flow. Throws UserOpError on any failure; resolves with the receipt (which may have success=false: execution reverted). */
export async function sendUserOp(args: Parameters<typeof prepareUserOp>[0]): Promise<OpReceipt> {
  const prepared = await prepareUserOp(args);
  return submitUserOp(prepared, { chainId: args.chainId, onStage: args.onStage });
}

export const signatureHexToBytes = (h: Hex) => fromHex(h);
