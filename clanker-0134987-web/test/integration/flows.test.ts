// REAL Base Sepolia integration tests of the frontend's library code (the same modules the UI calls).
// Nothing is mocked: every assertion is checked against chain state, the public Pimlico bundler or the deployed
// contracts' own views. Transactions are recorded in test/results/integration-transactions.json.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeFunctionData, keccak256, parseEther, parseUnits, decodeEventLog, type Address, type Hex } from 'viem';
import { assertBaseSepolia, client, payer, sendAndWait, recordTx, REPO, KEYS, saveSecretFile } from './env';
import { D, POOLS, pool as poolById, PERIPHERY } from '@/config';
import { randomSeed, keygenFromSeed, verifyPure } from '@/lib/crypto/mldsa';
import { encryptSeed, decryptSeed, parseRecord } from '@/lib/crypto/keystore';
import { keySession } from '@/lib/crypto/session';
import { fromHex, toHex } from '@/lib/crypto/bytes';
import { feeUpdateMessage, userOpMessage, erc1271Message } from '@/lib/crypto/messages';
import { deriveBlob, accountStatus, blobDeployTx, createAccountTx, findAccountsByKey, validateAccountForKey, predictAccount } from '@/lib/chain/smart-account';
import { prepareUserOp, submitUserOp, sendUserOp, bundlerRpc, localUserOpHash, onchainUserOpHash, type Signer, type OpReceipt } from '@/lib/chain/userop';
import { UserOpError, decodeRevert, revertDataOf } from '@/lib/chain/errors';
import { readPoolState, valuation } from '@/lib/chain/pools';
import { quoteExactIn, swapCalls, tradeFields, buildTradeAuthorization, onchainTradeMessage, tradeNonce } from '@/lib/chain/swap';
import { checkFeeUpdate, feeMessageFor, onchainFeeMessage, updateFeeTx } from '@/lib/chain/fee';
import { planMint, mintUnlockData, approvalCalls, modifyLiquiditiesCall, positionsOf, decreaseUnlockData } from '@/lib/chain/liquidity';
import { poolActivity, walletActivity, enrich, feeHistory } from '@/lib/chain/history';
import { accountAbi, erc20Abi, swapGuardAbi, feeHookAbi } from '@/lib/chain/abis';

const PW = `it-${toHex(randomSeed()).slice(2, 26)}`; // random per run; saved only to the 0600 key store
const chainlink = poolById('chainlink');
const qUSD = D.pools.chainlink.currency0 as Address; // 6 decimals
const qETH = D.pools.chainlink.currency1 as Address; // 18 decimals
const RECIPIENT = '0x45a40476Bb96e6bedfB5337f013d6eC390533515' as Address; // registry test recipient
const s: { seed?: Uint8Array; pk?: Uint8Array; account?: Address; blob?: Address; signer?: Signer; startBlock?: bigint; ops: OpReceipt[] } = { ops: [] };

const op = async (label: string, calls: Parameters<typeof sendUserOp>[0]['calls']) => {
  const r = await sendUserOp({ sender: s.account!, calls, signer: s.signer! });
  recordTx(label, r.txHash, { userOpHash: r.userOpHash, success: r.success, actualGasUsed: r.actualGasUsed, kind: 'ML-DSA-44 UserOperation via Pimlico bundler', revertReason: r.revertReason });
  s.ops.push(r);
  return r;
};

// the public Pimlico endpoint rate-limits bursts: space the tests out
afterEach(() => new Promise((r) => setTimeout(r, 6000)));

beforeAll(async () => {
  await assertBaseSepolia();
  s.startBlock = await client.getBlockNumber();
});

describe('01 network + bundler', () => {
  it('RPC is Base Sepolia; the public bundler supports EntryPoint v0.7 on 84532', async () => {
    expect(await client.getChainId()).toBe(84532);
    expect(parseInt(await bundlerRpc<string>('eth_chainId', []), 16)).toBe(84532);
    const eps = await bundlerRpc<string[]>('eth_supportedEntryPoints', []);
    expect(eps.map((x) => x.toLowerCase())).toContain(D.official.entryPoint.toLowerCase());
  });
});

describe('02 pool data (real on-chain reads)', () => {
  it.each(POOLS.map((p) => [p.id, p] as const))('%s pool state is consistent with the registry', async (_, p) => {
    const st = await readPoolState(p);
    expect(st.liquidity).toBeGreaterThan(0n);
    expect(st.lpFee).toBe(st.currentFee);
    expect(st.pkBlobCodehashLive).toBe(st.pkBlobCodehash);
    expect(st.publicKeyHash.toLowerCase()).toBe(p.publicKeyHash.toLowerCase());
    if (p.kind === 'swap-guard') {
      expect(st.trustedRouter!.toLowerCase()).toBe(D.core.quantumSwapRouter.toLowerCase());
      expect(st.thresholdUsd).toBe(10_000n * 10n ** 18n);
      expect(st.feeds.length).toBe(2);
      for (const f of st.feeds) expect(f.answer).toBeGreaterThan(0n);
    }
  });
  it('fee-update message encoder == hook.feeUpdateMessage (all pools)', async () => {
    for (const p of POOLS) {
      const st = await readPoolState(p);
      const dl = 1_900_000_000n;
      expect(toHex(feeMessageFor(p, st, st.currentFee + 1, dl))).toBe(await onchainFeeMessage(p, st.currentFee + 1, st.feeNonce, dl));
    }
  });
});

describe('03 key generation, encrypted backup, import', () => {
  it('generates an ML-DSA-44 key from the CSPRNG and round-trips an encrypted backup', async () => {
    s.seed = randomSeed();
    const { publicKey } = keygenFromSeed(s.seed);
    s.pk = publicKey;
    const rec = await encryptSeed(s.seed.slice(), PW);
    expect(JSON.stringify(rec)).not.toContain(toHex(s.seed).slice(2));
    const back = await decryptSeed(parseRecord(JSON.stringify(rec)), PW);
    expect(toHex(back)).toBe(toHex(s.seed));
    keySession.unlock(back);
    s.signer = { sign: (m) => keySession.sign(m), publicKey: keySession.publicKey()! };
    expect(keySession.publicKeyHash()).toBe(keccak256(publicKey));
  });
});

describe('04 address derivation + existing-wallet detection', () => {
  it('derives blob + account addresses; a fresh key has no account', async () => {
    const dv = deriveBlob(s.pk!);
    s.blob = dv.blobAddress;
    s.account = await predictAccount(dv.publicKey, dv.blobAddress);
    const st = await accountStatus(dv.publicKey, dv.blobAddress, dv.blobCodehash);
    expect(st.blobDeployed).toBe(false);
    expect(st.accountDeployed).toBe(false);
    expect(await findAccountsByKey(dv.publicKeyHash)).toEqual([]);
  });
  it('detects the existing reference wallet from its public key alone (factory AccountCreated events)', async () => {
    const refPk = readFileSync(join(REPO, 'deployments/base-sepolia-wallet-public-key.hex'), 'utf8').trim() as Hex;
    const found = await findAccountsByKey(keccak256(refPk));
    expect(found.map((f) => f.account.toLowerCase())).toContain(D.referenceWallets[0].address.toLowerCase());
    const v = await validateAccountForKey(D.referenceWallets[0].address as Address, refPk);
    expect(v.ok).toBe(true);
    const wrong = await validateAccountForKey(D.referenceWallets[0].address as Address, toHex(s.pk!));
    expect(wrong.ok).toBe(false);
  });
});

describe('05 deployment (EOA pays gas only)', () => {
  it('deploys the key blob (CREATE2) and the account (factory); no duplicates', async () => {
    const dv = deriveBlob(s.pk!);
    const r1 = await sendAndWait('deploy pk blob via CREATE2 deployer', { ...blobDeployTx(dv), gas: 5_500_000n });
    expect(r1.status).toBe('success');
    const r2 = await sendAndWait('factory.createAccount', { ...createAccountTx(dv.publicKey, dv.blobAddress), gas: 3_000_000n });
    expect(r2.status).toBe('success');
    const st = await accountStatus(dv.publicKey, dv.blobAddress, dv.blobCodehash);
    expect(st).toMatchObject({ blobDeployed: true, blobMatches: true, accountDeployed: true, isFactoryAccount: true, keyMatches: true });
    expect(st.account).toBe(s.account);
    const found = await findAccountsByKey(dv.publicKeyHash);
    expect(found.length).toBe(1);
    // calling createAccount again returns the same address without deploying (eth_call)
    const { result } = await client.simulateContract({ address: D.core.accountFactory as Address, abi: [{ type: 'function', name: 'createAccount', stateMutability: 'nonpayable', inputs: [{ type: 'bytes' }, { type: 'address' }], outputs: [{ type: 'address' }] }], functionName: 'createAccount', args: [dv.publicKey, dv.blobAddress], account: payer.address });
    expect(result).toBe(s.account);
    // save the encrypted backup (and its password, separately) to the local 0600 key store for UI/E2E tests
    const rec = await encryptSeed(keySession.exportSeedForEncryption(), PW, { wallet: { chainId: 84532, account: s.account!, pkBlob: dv.blobAddress, factory: D.core.accountFactory as Hex } });
    saveSecretFile(`web-it-wallet-${s.account}.json`, JSON.stringify(rec, null, 2));
    saveSecretFile(`web-it-wallet-${s.account}.password`, PW);
  });
  it('funds the smart wallet with testnet ETH (plain EOA transfer)', async () => {
    const r = await sendAndWait('fund smart wallet 0.004 ETH', { to: s.account!, value: parseEther('0.004') });
    expect(r.status).toBe('success');
  });
});

describe('06 local signing + UserOperation construction', () => {
  it('local userOpHash == EntryPoint.getUserOpHash; signature verifies; message == account.userOpMessage', async () => {
    const p = await prepareUserOp({ sender: s.account!, calls: [{ target: RECIPIENT, value: 1n }], signer: s.signer! });
    expect(localUserOpHash(p.op)).toBe(await onchainUserOpHash(p.op));
    const sig = fromHex(p.op.signature);
    expect(sig.length).toBe(12 + 2420);
    const msg = userOpMessage({ userOpHash: p.hash, validUntil: p.validity.validUntil, validAfter: 0 });
    expect(verifyPure(sig.slice(12), msg, s.pk!)).toBe(true);
    const onchainMsg = await client.readContract({ address: s.account!, abi: accountAbi, functionName: 'userOpMessage', args: [p.hash, p.validity.validUntil, 0] });
    expect(onchainMsg).toBe(toHex(msg));
  });
  it('ERC-1271: isValidSignature accepts an ML-DSA signature over erc1271Message', async () => {
    const h = keccak256(toHex(randomSeed()));
    const msg = erc1271Message({ chainId: 84532, account: s.account!, hash: h });
    expect(await client.readContract({ address: s.account!, abi: accountAbi, functionName: 'erc1271Message', args: [h] })).toBe(toHex(msg));
    const ok = await client.readContract({ address: s.account!, abi: accountAbi, functionName: 'isValidSignature', args: [h, toHex(keySession.sign(msg))] });
    expect(ok).toBe('0x1626ba7e');
  });
});

describe('07 bundler submission: contract interaction, transfers, approvals', () => {
  it('contract interaction: mint mock qUSD + qETH to the wallet (executeBatch UserOperation)', async () => {
    const r = await op('UserOp: mint mock qUSD/qETH (executeBatch)', [
      { target: qUSD, data: encodeFunctionData({ abi: erc20Abi, functionName: 'mint', args: [s.account!, parseUnits('60000', 6)] }) },
      { target: qETH, data: encodeFunctionData({ abi: erc20Abi, functionName: 'mint', args: [s.account!, parseEther('10')] }) },
    ]);
    expect(r.success).toBe(true);
    expect(await client.readContract({ address: qUSD, abi: erc20Abi, functionName: 'balanceOf', args: [s.account!] })).toBe(parseUnits('60000', 6));
  });
  it('native ETH transfer', async () => {
    const before = await client.getBalance({ address: RECIPIENT });
    const r = await op('UserOp: send 0.00001 ETH', [{ target: RECIPIENT, value: parseEther('0.00001') }]);
    expect(r.success).toBe(true);
    expect((await client.getBalance({ address: RECIPIENT })) - before).toBe(parseEther('0.00001'));
  });
  it('ERC-20 transfer + approval', async () => {
    const r = await op('UserOp: transfer 5 qUSD + approve 7 qUSD', [
      { target: qUSD, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [RECIPIENT, parseUnits('5', 6)] }) },
      { target: qUSD, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [RECIPIENT, parseUnits('7', 6)] }) },
    ]);
    expect(r.success).toBe(true);
    expect(await client.readContract({ address: qUSD, abi: erc20Abi, functionName: 'allowance', args: [s.account!, RECIPIENT] })).toBe(parseUnits('7', 6));
  });
  it('balances are read from chain', async () => {
    const eth = await client.getBalance({ address: s.account! });
    expect(eth).toBeGreaterThan(0n);
    expect(await client.readContract({ address: qETH, abi: erc20Abi, functionName: 'balanceOf', args: [s.account!] })).toBe(parseEther('10'));
  });
});

describe('08 rejections', () => {
  it('tampered ML-DSA signature is rejected by the bundler (never reaches the chain)', async () => {
    const p = await prepareUserOp({ sender: s.account!, calls: [{ target: RECIPIENT, value: 1n }], signer: s.signer! });
    const sig = fromHex(p.op.signature); sig[12 + 1000] ^= 0x01;
    const nonceBefore = p.op.nonce;
    await expect(submitUserOp({ ...p, op: { ...p.op, signature: toHex(sig) } })).rejects.toSatisfy((e: unknown) => e instanceof UserOpError && e.kind === 'invalid-signature');
    const p2 = await prepareUserOp({ sender: s.account!, calls: [{ target: RECIPIENT, value: 1n }], signer: s.signer! });
    expect(p2.op.nonce).toBe(nonceBefore); // nothing was executed
  });
  it('expired signature window is rejected (AA22)', async () => {
    const p = await prepareUserOp({ sender: s.account!, calls: [{ target: RECIPIENT, value: 1n }], signer: s.signer!, validitySeconds: -60 });
    await expect(submitUserOp(p)).rejects.toSatisfy((e: unknown) => e instanceof UserOpError && (e.kind === 'expired' || e.kind === 'invalid-signature'));
  });
  it('a large swap WITHOUT a trade authorization is refused during estimation (TradeAuthorizationRequired)', async () => {
    const amountIn = parseUnits('15000', 6);
    const calls = swapCalls({ pool: chainlink, zeroForOne: true, amountIn, minOut: 0n, recipient: s.account!, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) });
    await expect(prepareUserOp({ sender: s.account!, calls, signer: s.signer! })).rejects.toSatisfy((e: unknown) => e instanceof UserOpError && e.kind === 'execution');
  });
});

describe('09 protected swaps through the QuantumSwapRouter', () => {
  it('small swap ($100 qUSD -> qETH) via UserOperation, no trade authorization needed', async () => {
    const st = await readPoolState(chainlink);
    const amountIn = parseUnits('100', 6);
    const v = await valuation(chainlink, qUSD, amountIn);
    expect(v.applicable && v.required).toBe(false);
    const q = await quoteExactIn(chainlink, true, amountIn, st);
    expect(q.source).toBe('v4-quoter');
    const minOut = (q.amountOut * 99n) / 100n;
    const before = await client.readContract({ address: qETH, abi: erc20Abi, functionName: 'balanceOf', args: [s.account!] });
    const r = await op('UserOp: small swap 100 qUSD -> qETH', swapCalls({ pool: chainlink, zeroForOne: true, amountIn, minOut, recipient: s.account!, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) }));
    expect(r.success).toBe(true);
    const got = (await client.readContract({ address: qETH, abi: erc20Abi, functionName: 'balanceOf', args: [s.account!] })) - before;
    expect(got).toBeGreaterThanOrEqual(minOut);
  });
  it('large swap ($15,000 qUSD -> qETH) with an ML-DSA trade authorization; message == hook view', async () => {
    const st = await readPoolState(chainlink);
    const amountIn = parseUnits('15000', 6);
    const v = await valuation(chainlink, qUSD, amountIn);
    expect(v.applicable && v.required).toBe(true);
    const q = await quoteExactIn(chainlink, true, amountIn, st);
    expect(q.source).toBe('estimate');
    const minOut = (q.amountOut * 97n) / 100n;
    const nonce = await tradeNonce(chainlink, s.account!);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const params = { pool: chainlink, zeroForOne: true, amountIn, minOut, recipient: s.account!, deadline: now + 900n };
    const f = tradeFields({ ...params, account: s.account!, nonce, authDeadline: now + 900n });
    const { message, authorization } = buildTradeAuthorization((m) => keySession.sign(m), f);
    expect(toHex(message)).toBe(await onchainTradeMessage(f));
    const r = await op('UserOp: LARGE swap 15,000 qUSD -> qETH with ML-DSA trade authorization', swapCalls({ ...params, tradeAuthorization: authorization }));
    expect(r.success).toBe(true);
    expect(await tradeNonce(chainlink, s.account!)).toBe(nonce + 1n);
    const rc = await client.getTransactionReceipt({ hash: r.txHash });
    const authLogs = rc.logs.filter((l) => l.address.toLowerCase() === chainlink.hook.toLowerCase()).map((l) => { try { return decodeEventLog({ abi: swapGuardAbi, data: l.data, topics: l.topics }); } catch { return null; } }).filter(Boolean);
    expect(authLogs.some((e) => e!.eventName === 'TradeAuthorized')).toBe(true);
  });
});

describe('10 liquidity via the official PositionManager', () => {
  it('mints a full-range position from the smart wallet (Permit2 + MINT_POSITION + SETTLE_PAIR), then removes it', async () => {
    const st = await readPoolState(chainlink);
    const plan = planMint(chainlink, st, parseUnits('200', 6), parseEther('1'), 100);
    expect(plan.liquidity).toBeGreaterThan(0n);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
    const approvals = await approvalCalls(s.account!, [{ address: qUSD, amount: plan.amount0Max }, { address: qETH, amount: plan.amount1Max }]);
    const r = await op('UserOp: PositionManager mint full-range position', [...approvals, modifyLiquiditiesCall(mintUnlockData(chainlink, st, plan, s.account!), deadline)]);
    expect(r.success).toBe(true);
    const positions = await positionsOf(s.account!, s.startBlock!);
    expect(positions.length).toBe(1);
    expect(positions[0].liquidity).toBe(plan.liquidity);
    const pos = positions[0];
    const r2 = await op('UserOp: PositionManager decrease + burn position', [modifyLiquiditiesCall(decreaseUnlockData(chainlink, pos.tokenId, pos.liquidity, 0n, 0n, s.account!, true), deadline)]);
    expect(r2.success).toBe(true);
    expect((await positionsOf(s.account!, s.startBlock!)).length).toBe(0);
  });
});

describe('11 fee update signing (pool operator ML-DSA key; EOA relays)', () => {
  it('signs and applies a fee update on the chainlink pool; a tampered signature is rejected', async () => {
    const admin = parseRecord(readFileSync(join(KEYS, 'base-sepolia-mldsa.json'), 'utf8'));
    const seed = await decryptSeed(admin, null);
    const { publicKey, secretKey } = keygenFromSeed(seed);
    const st = await readPoolState(chainlink);
    expect(keccak256(publicKey)).toBe(st.publicKeyHash); // this key IS the operator for this hook (on-chain check)
    const now = st.blockTimestamp;
    const newFee = st.currentFee > 3500 ? st.currentFee - 500 : st.currentFee + 500; // oscillate around the original level
    const chk = checkFeeUpdate(st, newFee, now);
    if (!chk.ok) throw new Error(`precondition: ${chk.problems.join('; ')}`);
    const deadline = BigInt(now + 600);
    const msg = feeMessageFor(chainlink, st, newFee, deadline);
    expect(toHex(msg)).toBe(await onchainFeeMessage(chainlink, newFee, st.feeNonce, deadline));
    const { signPure } = await import('@/lib/crypto/mldsa');
    const sig = signPure(msg, secretKey);
    const bad = sig.slice(); bad[777] ^= 1;
    const tamperedErr = await client.call({ account: payer.address, ...updateFeeTx(chainlink, newFee, st.feeNonce, deadline, bad) }).then(() => null, (e) => e);
    expect(decodeRevert(revertDataOf(tamperedErr)).name).toBe('InvalidSignature');
    const r = await sendAndWait(`EOA relays ML-DSA-signed updateFee ${st.currentFee} -> ${newFee}`, { ...updateFeeTx(chainlink, newFee, st.feeNonce, deadline, sig), gas: 2_500_000n });
    expect(r.status).toBe('success');
    expect(await client.readContract({ address: chainlink.hook, abi: feeHookAbi, functionName: 'currentFee' })).toBe(newFee);
    secretKey.fill(0); seed.fill(0);
  });
});

describe('12 transaction history from logs', () => {
  it('wallet UserOperations, ML-DSA swaps with trade authorization, fee updates and EOA test-router swaps are classified correctly', async () => {
    const ops = await walletActivity(s.account!, s.startBlock!);
    expect(ops.length).toBeGreaterThanOrEqual(s.ops.length);
    for (const r of s.ops) expect(ops.some((o) => o.txHash === r.txHash)).toBe(true);
    const pa = await poolActivity(chainlink);
    const mine = pa.filter((a) => a.actor?.toLowerCase() === s.account!.toLowerCase());
    expect(mine.length).toBe(2);
    expect(mine.every((a) => a.kind === 'mldsa-wallet-swap')).toBe(true);
    expect(mine.some((a) => a.auth === 'ML-DSA-44 UserOperation + trade authorization')).toBe(true);
    expect(pa.some((a) => a.kind === 'mldsa-fee-update')).toBe(true);
    const enriched = await enrich(pa, 200);
    for (const a of enriched) {
      if (a.kind === 'mldsa-wallet-swap') expect(a.auth.startsWith('ML-DSA')).toBe(true);
      if (a.kind === 'eoa-test-router-swap' || a.kind === 'eoa-router-swap') expect(a.auth).toBe('ECDSA (EOA transaction)');
    }
    const orig = await poolActivity(poolById('original'));
    // the three known PoolSwapTest swaps from the audit are EOA swaps, never ML-DSA
    expect(orig.filter((a) => a.kind === 'eoa-test-router-swap').length).toBeGreaterThanOrEqual(1);
    expect(orig.some((a) => a.kind === 'mldsa-wallet-swap')).toBe(false);
    expect((await feeHistory(chainlink)).length).toBeGreaterThan(0);
  });
  it('lock wipes the key', () => {
    keySession.lock();
    expect(keySession.isUnlocked()).toBe(false);
    expect(() => keySession.sign(new Uint8Array(1))).toThrow(/locked/);
  });
});
