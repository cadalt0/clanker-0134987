// Section 2: Uniswap v4 on Base Sepolia (live) + the $10,000 ML-DSA-44 trade authorisation, on the pool valued by
// the GENUINE Chainlink USDC/USD and ETH/USD feeds. Tokens are worthless test tokens (qUSD, qETH).
import * as L from './lib.mjs';

const { abi, record, send, sendCall, read, submitOp, buildOp, signOp, decodeRevert, innerError, callRevertData } = L;
const pool = L.pools.chainlink;
const hook = pool.hook;
const tok = { usd: L.stage1.qUSD, eth: L.stage1.qETH };
const st = JSON.parse(L.readFileSync(L.join(L.ROOT, 'deployments/base-sepolia-wallet-state.json'), 'utf8'));
const wallet = st.wallet;
const key = L.walletKey(st.keyFile);
const PM = L.original.poolManager;
const usdIsC0 = pool.currency0.toLowerCase() === tok.usd.toLowerCase();
const valuer = await read(hook, abi.hook, 'valuer');
const TEN_K = 10_000n * 10n ** 18n;
const poolKeyTuple = { currency0: pool.currency0, currency1: pool.currency1, fee: 0x800000, tickSpacing: 60, hooks: hook };
const usdUnits = (d) => BigInt(d) * 10n ** 6n;

// ------------------------------------------------------------------ helpers
async function ensureGas() {
  if ((await L.ethBal(wallet)) < 3n * 10n ** 15n) await send(L.deployerWallet, 'top up wallet ETH', { to: wallet, value: 10n ** 16n });
}
const slot0 = () => read(L.STATE_VIEW, abi.stateView, 'getSlot0', [pool.poolId]);
const snapshot = async () => ({
  walletUsd: await L.bal(tok.usd, wallet), walletEth: await L.bal(tok.eth, wallet),
  pmUsd: await L.bal(tok.usd, PM), pmEth: await L.bal(tok.eth, PM),
  routerUsd: await L.bal(tok.usd, L.stage1.quantumSwapRouter), routerEth: await L.bal(tok.eth, L.stage1.quantumSwapRouter),
  allowance: await read(tok.usd, abi.erc20, 'allowance', [wallet, L.stage1.quantumSwapRouter]),
  tradeNonce: await read(hook, abi.hook, 'tradeNonce', [wallet]), slot0: (await slot0()).slice(0, 2).join(','),
});
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
async function usdValueOf(token, amount) { const [s, u] = await read(valuer, abi.valuer, 'usdValue', [token, amount]); return { status: L.ORACLE_STATUS[s], usd: u }; }
async function usdcAnswer(blockNumber) { return (await read(pool.usdFeed, abi.feed, 'latestRoundData', [], blockNumber ? { blockNumber } : {}))[1]; }
async function amountForDollars(d, round) { const a = await usdcAnswer(); const n = BigInt(d) * 10n ** 14n; return { amount: round === 'up' ? (n + a - 1n) / a : n / a, answer: a }; }

async function swapOp({ amountSpecified, limit = 0n, auth = '0x', approveAmount, callGas = 3_000_000n, recipient = wallet, label }) {
  const exactIn = amountSpecified < 0n;
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified, limit, recipient, tradeAuthorization: auth });
  const approve = approveAmount ?? (exactIn ? -amountSpecified : limit);
  const op = await signOp(await buildOp({ sender: wallet, callData: L.swapCallData(tok.usd, approve, req), callGas }), key);
  return { r: await submitOp(label, op), req, op };
}
const swappedEvent = (r) => {
  for (const log of r.receipt.logs) { try { const ev = L.decodeEventLog({ abi: abi.router, data: log.data, topics: log.topics }); if (ev.eventName === 'Swapped') return ev.args; } catch {} }
  return null;
};
const opText = (r) => `tx ${r.tx.hash} (${r.tx.status}), userOp success=${r.success}, handleOps gas ${r.tx.gasUsed}`;
const fmt = (e) => `${decodeRevert(e)}`;

// ------------------------------------------------------------------ U01 pool initialisation (done by the hook's constructor)
{
  const dt = L.hookDeployTx(hook);
  const receipt = await L.publicClient.getTransactionReceipt({ hash: dt });
  const info = await L.txInfo(dt, 'deploy QuantumSwapGuardHook (Chainlink pool) + initialize pool');
  const [sqrt, tick, , lpFee] = await slot0();
  const key_ = await read(hook, abi.hook, 'poolKey');
  const ok = key_.hooks.toLowerCase() === hook.toLowerCase() && key_.fee === 0x800000 && sqrt > 0n && info.status === 'success';
  record({ id: 'U01', section: 'uniswap', name: 'Initialize new v4 pool on the official PoolManager (hook constructor calls PoolManager.initialize)', expected: 'pool initialised, dynamic-fee key, first fee 3000, hook flags BEFORE_INITIALIZE|AFTER_SWAP', observed: `deploy tx ${dt} block ${info.block} gas ${info.gasUsed}; StateView.getSlot0: tick ${tick}, lpFee ${lpFee}; poolKey.fee=0x${key_.fee.toString(16)}; hook flags 0x${(BigInt(hook) & 0x3fffn).toString(16)}`, pass: ok && lpFee === 3000 && (BigInt(hook) & 0x3fffn) === 0x2040n, txs: [info] });
}

// ------------------------------------------------------------------ U02/U03 liquidity add and remove (official PoolModifyLiquidityTest)
{
  const liq = (delta, salt) => L.encodeFunctionData({ abi: abi.liquidityRouter, functionName: 'modifyLiquidity', args: [poolKeyTuple, { tickLower: -887220, tickUpper: 887220, liquidityDelta: delta, salt }, '0x'] });
  const l0 = await read(L.STATE_VIEW, abi.stateView, 'getLiquidity', [pool.poolId]);
  const t1 = await send(L.deployerWallet, 'add liquidity +9e16 (official PoolModifyLiquidityTest)', { to: L.POOL_MODIFY_LIQUIDITY_TEST, data: liq(9n * 10n ** 16n, L.toHex(2, { size: 32 })), gas: 1_500_000n });
  const l1 = await read(L.STATE_VIEW, abi.stateView, 'getLiquidity', [pool.poolId]);
  record({ id: 'U02', section: 'uniswap', name: 'Add liquidity through the official PoolModifyLiquidityTest', expected: 'pool liquidity +9e16', observed: `liquidity ${l0} -> ${l1}; tx ${t1.hash} gas ${t1.gasUsed}`, pass: t1.status === 'success' && l1 === l0 + 9n * 10n ** 16n, txs: [t1] });

  const a = await send(L.deployerWallet, 'add liquidity +1e15 (temporary position, salt 3)', { to: L.POOL_MODIFY_LIQUIDITY_TEST, data: liq(10n ** 15n, L.toHex(3, { size: 32 })), gas: 1_500_000n });
  const usd0 = await L.bal(tok.usd, L.deployer.address), eth0 = await L.bal(tok.eth, L.deployer.address);
  const lMid = await read(L.STATE_VIEW, abi.stateView, 'getLiquidity', [pool.poolId]);
  const rm = await send(L.deployerWallet, 'remove liquidity -1e15 (salt 3)', { to: L.POOL_MODIFY_LIQUIDITY_TEST, data: liq(-(10n ** 15n), L.toHex(3, { size: 32 })), gas: 1_500_000n });
  const l2 = await read(L.STATE_VIEW, abi.stateView, 'getLiquidity', [pool.poolId]);
  const usd1 = await L.bal(tok.usd, L.deployer.address), eth1 = await L.bal(tok.eth, L.deployer.address);
  record({ id: 'U03', section: 'uniswap', name: 'Remove liquidity (positions are never gated by the hook)', expected: 'liquidity restored; tokens returned to the LP', observed: `liquidity ${lMid} -> ${l2}; LP received ${usd1 - usd0} qUSD units and ${eth1 - eth0} qETH wei; add tx ${a.hash}, remove tx ${rm.hash} gas ${rm.gasUsed}`, pass: rm.status === 'success' && l2 === lMid - 10n ** 15n && usd1 > usd0 && eth1 > eth0, txs: [a, rm] });
}

await ensureGas();

// ------------------------------------------------------------------ T: the $10,000 threshold table (exact-input, genuine oracle)
const rows = [100, 9999, 10000, 10001, 15000, 50000];
const lastAuthSignature = {}; // keep the $15,000 authorisation for the replay test
for (const d of rows) {
  const needsAuth = d > 10_000;
  const { amount, answer } = await amountForDollars(d, needsAuth ? 'up' : 'down');
  const v = await usdValueOf(tok.usd, amount);
  const inRange = needsAuth ? v.usd > TEN_K : v.usd <= TEN_K;
  const id = `T${d}`;
  if (!needsAuth) {
    const before = await snapshot();
    const { r } = await swapOp({ amountSpecified: -amount, label: `$${d} exact-input swap, no trade signature` });
    const after = await snapshot();
    const ev = r.success ? swappedEvent(r) : null;
    const ans2 = await usdcAnswer(r.receipt.blockNumber);
    const ok = r.tx.status === 'success' && r.success === true && ev && ev.amountIn === amount && before.walletUsd - after.walletUsd === amount && after.walletEth - before.walletEth === ev.amountOut && after.pmUsd - before.pmUsd === amount && after.routerUsd === 0n && after.tradeNonce === before.tradeNonce && ans2 === answer;
    record({ id, section: 'threshold', name: `$${d} swap (${d === 10000 ? 'exactly at the threshold' : 'below'}) executes WITHOUT a trade signature`, expected: 'swap executes; no trade authorisation consumed', observed: `input ${amount} qUSD units, oracle value ${Number(v.usd) / 1e18} USD (status ${v.status}), ${opText(r)}; wallet -${before.walletUsd - after.walletUsd} qUSD, +${after.walletEth - before.walletEth} qETH wei, PoolManager +${after.pmUsd - before.pmUsd}, tradeNonce ${before.tradeNonce}->${after.tradeNonce}, oracle answer unchanged during test: ${ans2 === answer}`, pass: !!ok && inRange, txs: [r.tx] });
  } else {
    const before = await snapshot();
    const { r: r1 } = await swapOp({ amountSpecified: -amount, label: `$${d} exact-input swap, NO trade signature (must be rejected)` });
    const after1 = await snapshot();
    const err1 = r1.revertReason ? innerError(r1.revertReason) : 'none';
    const detail1 = r1.revertReason ? fmt(r1.revertReason) : 'no revert reason';
    record({ id: `${id}-unsigned`, section: 'threshold', name: `$${d} swap WITHOUT trade signature is rejected atomically`, expected: 'TradeAuthorizationRequired; no tokens move, approval rolled back, trade nonce unchanged', observed: `oracle value ${Number(v.usd) / 1e18} USD; ${opText(r1)}; ${detail1}; state unchanged (balances, PoolManager, allowance, pool price, nonce): ${same(before, after1)}`, pass: r1.tx.status === 'success' && r1.success === false && err1 === 'TradeAuthorizationRequired' && same(before, after1) && inRange, txs: [r1.tx] });

    const nonce = await read(hook, abi.hook, 'tradeNonce', [wallet]);
    const auth = L.tradeAuthorization({ key, pool, account: wallet, zeroForOne: usdIsC0, exactInput: true, amountIn: amount, limit: 0n, recipient: wallet, nonce });
    if (d === 15000) lastAuthSignature.auth = auth, lastAuthSignature.nonce = nonce;
    const { r: r2 } = await swapOp({ amountSpecified: -amount, auth, label: `$${d} exact-input swap WITH ML-DSA-44 trade signature` });
    const after2 = await snapshot();
    const ev = r2.success ? swappedEvent(r2) : null;
    const ok = r2.tx.status === 'success' && r2.success === true && ev && ev.amountIn === amount && before.walletUsd - after2.walletUsd === amount && after2.walletEth - before.walletEth === ev.amountOut && after2.pmUsd - before.pmUsd === amount && after2.routerUsd === 0n && after2.tradeNonce === before.tradeNonce + 1n;
    record({ id: `${id}-signed`, section: 'threshold', name: `$${d} swap WITH valid ML-DSA-44 trade signature executes`, expected: 'swap executes, trade nonce +1', observed: `${opText(r2)}; wallet -${before.walletUsd - after2.walletUsd} qUSD, +${after2.walletEth - before.walletEth} qETH wei; tradeNonce ${before.tradeNonce}->${after2.tradeNonce}`, pass: !!ok, txs: [r2.tx] });
  }
}

// ------------------------------------------------------------------ X: exact-output swaps
{
  // below threshold: exactly 3 qETH out (about $4,200)
  const out = 3n * 10n ** 18n, maxIn = usdUnits(20_000);
  const before = await snapshot();
  const { r } = await swapOp({ amountSpecified: out, limit: maxIn, approveAmount: maxIn, label: 'exact-OUTPUT swap, 3 qETH out, below threshold' });
  const after = await snapshot(); const ev = r.success ? swappedEvent(r) : null;
  const v = ev ? await usdValueOf(tok.usd, ev.amountIn) : null;
  record({ id: 'X01', section: 'threshold', name: 'Exact-output swap below $10,000 executes without a trade signature', expected: 'exactly 3 qETH received; input valued from the actual swap delta', observed: `${opText(r)}; actual input ${ev?.amountIn} qUSD units (${v ? Number(v.usd) / 1e18 : '?'} USD), received ${after.walletEth - before.walletEth} qETH wei (requested ${out}); user max-input ${maxIn}`, pass: r.success === true && ev && ev.amountOut === out && after.walletEth - before.walletEth === out && before.walletUsd - after.walletUsd === ev.amountIn && ev.amountIn < maxIn && v.usd <= TEN_K, txs: [r.tx] });
}
{
  // above threshold: exactly 8 qETH out (about $11,300 of input) although the user-supplied max input is $30,000
  const out = 8n * 10n ** 18n, maxIn = usdUnits(30_000);
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified: out, limit: maxIn, recipient: wallet });
  const sim = await callRevertData({ to: L.stage1.quantumSwapRouter, data: L.encodeFunctionData({ abi: abi.router, functionName: 'swap', args: [req] }), gas: 6_000_000n }, wallet);
  const innerSel = decodeRevert(sim);
  const m = innerSel.match(/TradeAuthorizationRequired\((0x[0-9a-fA-F]+), (\d+), (\d+), (\d+)\)/);
  const actualIn = m ? BigInt(m[2]) : null;
  const before = await snapshot();
  const { r: r1 } = await swapOp({ amountSpecified: out, limit: maxIn, approveAmount: maxIn, label: 'exact-OUTPUT swap 8 qETH out, NO trade signature (must be rejected)' });
  const after1 = await snapshot();
  record({ id: 'X02-unsigned', section: 'threshold', name: 'Exact-output swap above $10,000 (valued by ACTUAL input, not the max-input the user supplied) is rejected without a signature', expected: 'TradeAuthorizationRequired reporting the actual input; atomic', observed: `simulation: ${innerSel}; actual input ${actualIn} (${m ? Number(BigInt(m[3])) / 1e18 : '?'} USD) vs user max-input ${maxIn}; ${opText(r1)}; state unchanged: ${same(before, after1)}`, pass: !!m && actualIn < maxIn && r1.success === false && innerError(r1.revertReason) === 'TradeAuthorizationRequired' && same(before, after1), txs: [r1.tx] });

  const nonce = await read(hook, abi.hook, 'tradeNonce', [wallet]);
  // a signature that commits to the max input instead of the actual input must fail
  const wrongAmount = L.tradeAuthorization({ key, pool, account: wallet, zeroForOne: usdIsC0, exactInput: false, amountIn: maxIn, limit: maxIn, recipient: wallet, nonce });
  const { r: r2 } = await swapOp({ amountSpecified: out, limit: maxIn, approveAmount: maxIn, auth: wrongAmount, label: 'exact-OUTPUT swap, signature commits to the max input (must be rejected)' });
  const after2 = await snapshot();
  record({ id: 'X02-wrongamount', section: 'threshold', name: 'Exact-output: a trade signature over the max input (not the actual input) is rejected', expected: 'InvalidTradeSignature; atomic', observed: `${opText(r2)}; ${r2.revertReason ? fmt(r2.revertReason) : ''}; state unchanged: ${same(before, after2)}`, pass: r2.success === false && innerError(r2.revertReason) === 'InvalidTradeSignature' && same(before, after2), txs: [r2.tx] });

  const auth = L.tradeAuthorization({ key, pool, account: wallet, zeroForOne: usdIsC0, exactInput: false, amountIn: actualIn, limit: maxIn, recipient: wallet, nonce });
  const { r: r3 } = await swapOp({ amountSpecified: out, limit: maxIn, approveAmount: maxIn, auth, label: 'exact-OUTPUT swap 8 qETH out WITH trade signature over the actual input' });
  const after3 = await snapshot(); const ev = r3.success ? swappedEvent(r3) : null;
  record({ id: 'X02-signed', section: 'threshold', name: 'Exact-output swap above $10,000 with a trade signature over the actual input executes', expected: 'exactly 8 qETH received', observed: `${opText(r3)}; input ${ev?.amountIn}, received ${after3.walletEth - before.walletEth} qETH wei (requested ${out}); tradeNonce ${before.tradeNonce}->${after3.tradeNonce}`, pass: r3.success === true && ev && ev.amountOut === out && ev.amountIn === actualIn && after3.walletEth - before.walletEth === out, txs: [r3.tx] });
}

// ------------------------------------------------------------------ N: rejected trade authorisations ($15,000 exact input)
{
  const { amount } = await amountForDollars(15000, 'up');
  const base = async (overrides = {}, extra = {}) => {
    const nonce = await read(hook, abi.hook, 'tradeNonce', [wallet]);
    return L.tradeAuthorization({ key, pool, account: wallet, zeroForOne: usdIsC0, exactInput: true, amountIn: amount, limit: 0n, recipient: wallet, nonce, overrides, ...extra });
  };
  const other = L.privateKeyToAccount(L.bytesToHex(crypto.getRandomValues(new Uint8Array(32)))).address; // ephemeral, key discarded
  async function negative(id, name, auth, expectErr, extraReq = {}) {
    const before = await snapshot();
    const { r } = await swapOp({ amountSpecified: -amount, auth, label: name, ...extraReq });
    const after = await snapshot();
    const err = r.revertReason ? innerError(r.revertReason) : 'none';
    record({ id, section: 'threshold', name, expected: `${expectErr}; atomic`, observed: `${opText(r)}; ${r.revertReason ? fmt(r.revertReason) : 'no revert'}; state unchanged: ${same(before, after)}`, pass: r.success === false && err === expectErr && same(before, after), txs: [r.tx] });
  }
  const good = await base();
  const tampered = good.slice(0, -400) + (good.at(-400) === 'a' ? 'b' : 'a') + good.slice(-399); // one hex digit inside the ML-DSA signature
  await negative('N01', '$15,000 swap with an INVALID (tampered) trade signature', tampered, 'InvalidTradeSignature');
  await negative('N02', '$15,000 swap with an EXPIRED trade signature', await base({ deadline: Math.floor(Date.now() / 1000) - 120 }), 'TradeAuthorizationExpired');
  await negative('N03', '$15,000 swap with a trade signature for the WRONG ACCOUNT', await base({ account: other }), 'InvalidTradeSignature');
  await negative('N04', '$15,000 swap with a trade signature for the WRONG POOL (the oracle-fault pool\'s real pool id)', await base({ poolId: L.pools.fault.poolId }), 'InvalidTradeSignature');
  await negative('N05', '$15,000 swap with a trade signature for the WRONG RECIPIENT', await base({ recipient: other }), 'InvalidTradeSignature');
  await negative('N06', '$15,000 swap with a trade signature for the WRONG ROUTER', await base({ router: other }), 'InvalidTradeSignature');
  await negative('N07', '$15,000 swap with a trade signature for the WRONG CHAIN (Ethereum Sepolia id)', await base({ chainId: 11155111 }), 'InvalidTradeSignature');
  await negative('N08', '$15,000 swap with a trade signature for the WRONG HOOK address', await base({ hook: L.original.hook }), 'InvalidTradeSignature');
  // replay of the already-used $15,000 authorisation
  await negative('N09', 'REPLAY of a previously used $15,000 trade signature', lastAuthSignature.auth, 'InvalidTradeNonce');
}

// ------------------------------------------------------------------ R: untrusted router / unknown account
{
  const { amount } = await amountForDollars(15000, 'up');
  const swapTest = (amt) => L.encodeFunctionData({ abi: abi.poolSwapTest, functionName: 'swap', args: [poolKeyTuple, { zeroForOne: usdIsC0, amountSpecified: -amt, sqrtPriceLimitX96: usdIsC0 ? L.MIN_SQRT_PRICE_PLUS_1 : L.MAX_SQRT_PRICE_MINUS_1 }, { takeClaims: false, settleUsingBurn: false }, '0x'] });
  const appr = await sendCall(L.deployerWallet, 'approve qUSD to official PoolSwapTest', tok.usd, abi.erc20, 'approve', [L.POOL_SWAP_TEST, 2n ** 255n]);
  // small swap through the official router works
  const small = await send(L.deployerWallet, '$50 swap through the official PoolSwapTest (allowed)', { to: L.POOL_SWAP_TEST, data: swapTest(usdUnits(50)), gas: 1_500_000n });
  record({ id: 'R01', section: 'threshold', name: 'Small swap via the official PoolSwapTest router (not our trusted router) still works', expected: 'success (<= $10,000 needs no authorisation)', observed: `tx ${small.hash} ${small.status} gas ${small.gasUsed}`, pass: small.status === 'success', txs: [appr, small] });
  const data = swapTest(amount);
  const sim = await callRevertData({ to: L.POOL_SWAP_TEST, data, gas: 3_000_000n }, L.deployer.address);
  const hash = await L.deployerWallet.sendTransaction({ to: L.POOL_SWAP_TEST, data, gas: 3_000_000n });
  await L.publicClient.waitForTransactionReceipt({ hash });
  const tx = await L.txInfo(hash, '$15,000 swap via the untrusted official router (must be rejected)');
  record({ id: 'R02', section: 'threshold', name: '$15,000 swap through a router that cannot attest the account (official PoolSwapTest) is rejected', expected: 'LargeSwapRequiresTrustedRouter', observed: `tx ${hash} ${tx.status}; ${decodeRevert(sim)}`, pass: tx.status === 'reverted' && innerError(sim) === 'LargeSwapRequiresTrustedRouter', txs: [tx] });

  // an EOA (not a factory-registered MLDSAAccount) cannot authorise a large swap, even holding a valid wallet signature
  await sendCall(L.deployerWallet, 'approve qUSD to QuantumSwapRouter (deployer EOA)', tok.usd, abi.erc20, 'approve', [L.stage1.quantumSwapRouter, 2n ** 255n]);
  const auth = L.tradeAuthorization({ key, pool, account: L.deployer.address, zeroForOne: usdIsC0, exactInput: true, amountIn: amount, limit: 0n, recipient: L.deployer.address, nonce: 0n });
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified: -amount, recipient: L.deployer.address, tradeAuthorization: auth });
  const d2 = L.encodeFunctionData({ abi: abi.router, functionName: 'swap', args: [req] });
  const sim2 = await callRevertData({ to: L.stage1.quantumSwapRouter, data: d2, gas: 4_000_000n }, L.deployer.address);
  const h2 = await L.deployerWallet.sendTransaction({ to: L.stage1.quantumSwapRouter, data: d2, gas: 4_000_000n });
  await L.publicClient.waitForTransactionReceipt({ hash: h2 });
  const tx2 = await L.txInfo(h2, '$15,000 swap by an EOA (not a registered MLDSAAccount) via the trusted router');
  record({ id: 'R03', section: 'threshold', name: '$15,000 swap by an EOA (not a factory-registered wallet) through the trusted router is rejected (UnknownAccount)', expected: 'UnknownAccount(deployer)', observed: `tx ${h2} ${tx2.status}; ${decodeRevert(sim2)}`, pass: tx2.status === 'reverted' && innerError(sim2) === 'UnknownAccount', txs: [tx2] });
}

// ------------------------------------------------------------------ F: dynamic fee updates with the existing ML-DSA-44 fee mechanism
{
  const nonce = await read(hook, abi.hook, 'nonce');
  const feeBefore = await read(hook, abi.hook, 'currentFee');
  const valid = L.signFeeUpdate({ pool, fee: 3500, nonce });
  const upd = (fee, n, dl, sig) => L.encodeFunctionData({ abi: abi.hook, functionName: 'updateFee', args: [fee, n, BigInt(dl), sig] });
  const t = await send(L.submitterWallet, 'updateFee 3000->3500 with ML-DSA-44 signature', { to: hook, data: upd(3500, nonce, valid.deadline, valid.signature), gas: 3_000_000n });
  const feeAfter = (await slot0())[3];
  record({ id: 'F01', section: 'fee', name: 'Valid ML-DSA-44 fee update (existing QuantumGuard mechanism) changes the LP fee on the new pool', expected: 'fee 3000 -> 3500 in the official PoolManager (StateView)', observed: `tx ${t.hash} ${t.status} gas ${t.gasUsed}; StateView lpFee ${feeBefore} -> ${feeAfter}; hook nonce ${nonce} -> ${await read(hook, abi.hook, 'nonce')}`, pass: t.status === 'success' && feeAfter === 3500, txs: [t] });

  await new Promise((r) => setTimeout(r, 65_000)); // hook's minimum update interval is 60 s
  const failing = async (id, name, fee, n, dl, sig, expectErr) => {
    const data = upd(fee, n, dl, sig);
    const sim = await callRevertData({ to: hook, data, gas: 3_000_000n }, L.submitter.address);
    const hash = await L.submitterWallet.sendTransaction({ to: hook, data, gas: 3_000_000n });
    await L.publicClient.waitForTransactionReceipt({ hash });
    const tx = await L.txInfo(hash, name);
    const feeNow = (await slot0())[3];
    record({ id, section: 'fee', name, expected: `${expectErr}; fee unchanged`, observed: `tx ${hash} ${tx.status}; ${decodeRevert(sim)}; fee still ${feeNow}`, pass: tx.status === 'reverted' && innerError(sim) === expectErr && feeNow === 3500, txs: [tx] });
  };
  const n1 = await read(hook, abi.hook, 'nonce');
  const bad = L.signFeeUpdate({ pool, fee: 4000, nonce: n1, tamper: true });
  await failing('F02', 'Fee update with an INVALID (tampered) ML-DSA signature is rejected', 4000, n1, bad.deadline, bad.signature, 'InvalidSignature');
  await failing('F03', 'REPLAY of the accepted fee update is rejected', 3500, nonce, valid.deadline, valid.signature, 'InvalidNonce');
  const good2 = L.signFeeUpdate({ pool, fee: 4000, nonce: n1 });
  await failing('F04', 'Valid signature submitted with a MODIFIED fee is rejected', 4500, n1, good2.deadline, good2.signature, 'InvalidSignature');
  // cross-hook replay: signature made for the ORIGINAL QuantumGuardHook (same admin key) is useless on this hook
  const origMsgPool = { hook: L.original.hook, poolId: L.original.poolId, publicKeyHash: L.original.publicKeyHash };
  const cross = L.signFeeUpdate({ pool: origMsgPool, fee: 4000, nonce: n1 });
  await failing('F05', 'Signature made for the ORIGINAL QuantumGuardHook (same admin key) is rejected on the new hook', 4000, n1, cross.deadline, cross.signature, 'InvalidSignature');
  const expired = L.signFeeUpdate({ pool, fee: 4000, nonce: n1, deadlineSeconds: -120 });
  await failing('F06', 'EXPIRED fee-update signature is rejected', 4000, n1, expired.deadline, expired.signature, 'SignatureExpired');
}
console.log('uniswap/threshold section complete');
