// Section 3: oracle failure handling on-chain, using the "fault" instance of QuantumSwapGuardHook.
// !! The feeds of this instance are FaultInjectableAggregator TEST FIXTURES (NOT Chainlink). A live Chainlink feed cannot be forced
// !! stale / invalid / unavailable, so the fail-closed behaviour of the same hook + valuer code is exercised against a feed whose
// !! state the deployer controls. Results here say NOTHING about Chainlink's own availability.
import * as L from './lib.mjs';

const { abi, record, send, sendCall, read, submitOp, buildOp, signOp, decodeRevert, innerError, callRevertData } = L;
const pool = L.pools.fault;
const hook = pool.hook;
const tok = { usd: L.stage1.qUSD, eth: L.stage1.qETH };
const st = JSON.parse(L.readFileSync(L.join(L.ROOT, 'deployments/base-sepolia-wallet-state.json'), 'utf8'));
const wallet = st.wallet;
const key = L.walletKey(st.keyFile);
const PM = L.original.poolManager;
const usdIsC0 = pool.currency0.toLowerCase() === tok.usd.toLowerCase();
const valuer = await read(hook, abi.hook, 'valuer');
const poolKeyTuple = { currency0: pool.currency0, currency1: pool.currency1, fee: 0x800000, tickSpacing: 60, hooks: hook };
const usdUnits = (d) => BigInt(d) * 10n ** 6n;
const feedAbi = abi.feed;

if ((await L.ethBal(wallet)) < 3n * 10n ** 15n) await send(L.deployerWallet, 'top up wallet ETH', { to: wallet, value: 10n ** 16n });

const snapshot = async () => ({
  walletUsd: await L.bal(tok.usd, wallet), walletEth: await L.bal(tok.eth, wallet), pmUsd: await L.bal(tok.usd, PM), pmEth: await L.bal(tok.eth, PM),
  allowance: await read(tok.usd, abi.erc20, 'allowance', [wallet, L.stage1.quantumSwapRouter]), tradeNonce: await read(hook, abi.hook, 'tradeNonce', [wallet]),
});
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

async function swapOp({ amountSpecified, auth = '0x', label }) {
  const amount = -amountSpecified;
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified, limit: 0n, recipient: wallet, tradeAuthorization: auth });
  const op = await signOp(await buildOp({ sender: wallet, callData: L.swapCallData(tok.usd, amount, req), callGas: 3_000_000n }), key);
  return submitOp(label, op);
}
const opText = (r) => `tx ${r.tx.hash} (${r.tx.status}), userOp success=${r.success}`;
const ownFeed = { usd: pool.usdFeed, eth: pool.ethFeed };
const liveUsd = async () => (await read(ownFeed.usd, feedAbi, 'latestRoundData'))[1];
const restore = async (answer) => sendCall(L.deployerWallet, 'restore test USD feed', ownFeed.usd, feedAbi, 'setAnswer', [answer]);

const baseline = await liveUsd();
const feedState = async () => { const [s, u] = await read(valuer, abi.valuer, 'usdValue', [tok.usd, usdUnits(100)]); return `${L.ORACLE_STATUS[s]}${s === 0 ? ` (${Number(u) / 1e18} USD)` : ''}`; };

// A fresh, valid reading: a $100 swap goes through without a trade signature.
{
  const before = await snapshot();
  const r = await swapOp({ amountSpecified: -usdUnits(100), label: 'fault pool: $100 swap with healthy test feed' });
  const after = await snapshot();
  record({ id: 'O00', section: 'oracle', name: '[test feed] Healthy feed: $100 swap executes without a trade signature', expected: 'success', observed: `valuer status ${await feedState()}; ${opText(r)}; wallet qUSD -${before.walletUsd - after.walletUsd}`, pass: r.success === true && before.walletUsd - after.walletUsd === usdUnits(100), txs: [r.tx] });
}

// Each fault: set it, check the valuer's status, then a $100 swap (normally below the threshold) must be treated as needing
// authorisation: rejected without a signature (atomic), accepted with a valid ML-DSA trade signature, rejected via untrusted router.
const faults = [
  { id: 'O01', name: 'STALE price (USD test feed 100,000 s old; limit 90,000 s)', status: 'STALE_PRICE', set: () => sendCall(L.deployerWallet, 'test feed: setAge(100000)', ownFeed.usd, feedAbi, 'setAge', [100_000n]) },
  { id: 'O02', name: 'INVALID price: zero', status: 'NON_POSITIVE_PRICE', set: () => sendCall(L.deployerWallet, 'test feed: setAnswer(0)', ownFeed.usd, feedAbi, 'setAnswer', [0n]) },
  { id: 'O03', name: 'INVALID price: negative', status: 'NON_POSITIVE_PRICE', set: () => sendCall(L.deployerWallet, 'test feed: setAnswer(-1)', ownFeed.usd, feedAbi, 'setAnswer', [-1n]) },
  { id: 'O04', name: 'UNAVAILABLE oracle (latestRoundData reverts)', status: 'FEED_CALL_FAILED', set: () => sendCall(L.deployerWallet, 'test feed: setFailing(true)', ownFeed.usd, feedAbi, 'setFailing', [true]) },
];
for (const f of faults) {
  const setTx = await f.set();
  const status = await feedState();
  const before = await snapshot();
  const r1 = await swapOp({ amountSpecified: -usdUnits(100), label: `[test feed] ${f.name}: $100 swap, NO signature` });
  const after1 = await snapshot();
  const err1 = r1.revertReason ? innerError(r1.revertReason) : 'none';
  const m = r1.revertReason ? decodeRevert(r1.revertReason).match(/TradeAuthorizationRequired\(0x[0-9a-fA-F]+, \d+, \d+, (\d+)\)/) : null;
  const wantStatus = L.ORACLE_STATUS.indexOf(f.status);
  record({ id: `${f.id}-unsigned`, section: 'oracle', name: `[test feed] ${f.name}: swap is treated as needing authorisation and rejected atomically`, expected: `valuer ${f.status}; TradeAuthorizationRequired(oracleStatus=${wantStatus}); no state change`, observed: `valuer: ${status}; ${opText(r1)}; ${r1.revertReason ? decodeRevert(r1.revertReason) : 'no revert'}; state unchanged: ${same(before, after1)}; feed fault tx ${setTx.hash}`, pass: status.startsWith(f.status) && r1.success === false && err1 === 'TradeAuthorizationRequired' && m && Number(m[1]) === wantStatus && same(before, after1), txs: [setTx, r1.tx] });

  if (f.id === 'O01' || f.id === 'O04') {
    const nonce = await read(hook, abi.hook, 'tradeNonce', [wallet]);
    const auth = L.tradeAuthorization({ key, pool, account: wallet, zeroForOne: usdIsC0, exactInput: true, amountIn: usdUnits(100), limit: 0n, recipient: wallet, nonce });
    const before2 = await snapshot();
    const r2 = await swapOp({ amountSpecified: -usdUnits(100), auth, label: `[test feed] ${f.name}: $100 swap WITH trade signature` });
    const after2 = await snapshot();
    record({ id: `${f.id}-signed`, section: 'oracle', name: `[test feed] ${f.name}: a valid ML-DSA-44 trade signature still authorises the swap (fail closed, not fail dead)`, expected: 'executes; trade nonce +1', observed: `${opText(r2)}; wallet qUSD -${before2.walletUsd - after2.walletUsd}; tradeNonce ${before2.tradeNonce}->${after2.tradeNonce}`, pass: r2.success === true && after2.tradeNonce === before2.tradeNonce + 1n && before2.walletUsd - after2.walletUsd === usdUnits(100), txs: [r2.tx] });
  }
  if (f.id === 'O02') {
    // untrusted router during an oracle fault: cannot be authorised at all
    await sendCall(L.deployerWallet, 'approve qUSD to official PoolSwapTest', tok.usd, abi.erc20, 'approve', [L.POOL_SWAP_TEST, 2n ** 255n]);
    const data = L.encodeFunctionData({ abi: abi.poolSwapTest, functionName: 'swap', args: [poolKeyTuple, { zeroForOne: usdIsC0, amountSpecified: -usdUnits(100), sqrtPriceLimitX96: usdIsC0 ? L.MIN_SQRT_PRICE_PLUS_1 : L.MAX_SQRT_PRICE_MINUS_1 }, { takeClaims: false, settleUsingBurn: false }, '0x'] });
    const sim = await callRevertData({ to: L.POOL_SWAP_TEST, data, gas: 3_000_000n }, L.deployer.address);
    const hash = await L.deployerWallet.sendTransaction({ to: L.POOL_SWAP_TEST, data, gas: 3_000_000n });
    await L.publicClient.waitForTransactionReceipt({ hash });
    const tx = await L.txInfo(hash, '[test feed] oracle fault: $100 swap via the untrusted official router');
    record({ id: 'O02-untrusted', section: 'oracle', name: '[test feed] Oracle fault + untrusted router: even a $100 swap is rejected (no way to authorise)', expected: 'LargeSwapRequiresTrustedRouter(oracleStatus 3)', observed: `tx ${hash} ${tx.status}; ${decodeRevert(sim)}`, pass: tx.status === 'reverted' && innerError(sim) === 'LargeSwapRequiresTrustedRouter', txs: [tx] });
  }
  const rs = await restore(baseline);
  if (f.id === 'O04') {
    const fixed = await feedState();
    record({ id: 'O05', section: 'oracle', name: '[test feed] Recovery: after the feed is healthy again, $100 swaps need no signature', expected: 'valuer OK', observed: `valuer ${fixed}; restore tx ${rs.hash}`, pass: fixed.startsWith('OK'), txs: [rs] });
  }
}
{
  const before = await snapshot();
  const r = await swapOp({ amountSpecified: -usdUnits(100), label: 'fault pool: $100 swap after feed recovery' });
  const after = await snapshot();
  record({ id: 'O06', section: 'oracle', name: '[test feed] $100 swap executes again without a signature once the feed recovers', expected: 'success', observed: `${opText(r)}; wallet qUSD -${before.walletUsd - after.walletUsd}`, pass: r.success === true && before.walletUsd - after.walletUsd === usdUnits(100), txs: [r.tx] });
}
console.log('oracle fault section complete');
