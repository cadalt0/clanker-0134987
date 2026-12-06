// Section 5: the same hook with REAL tokens (Circle testnet USDC, WETH9) valued by the GENUINE Chainlink feeds.
// Real balances (~16 USDC, ~0.3 ETH) cannot reach $10,001+, so the threshold itself is not exercised here (recorded as UNTESTED).
import * as L from './lib.mjs';

const { abi, record, send, sendCall, read, submitOp, buildOp, signOp } = L;
const pool = L.pools.real;
if (!pool) throw new Error('real-asset pool not deployed');
const USDC = pool.currency0, WETH = pool.currency1;
const st = JSON.parse(L.readFileSync(L.join(L.ROOT, 'deployments/base-sepolia-wallet-state.json'), 'utf8'));
const wallet = st.wallet; const key = L.walletKey(st.keyFile);
const hook = pool.hook; const valuer = await read(hook, abi.hook, 'valuer');
const PM = L.original.poolManager;
const usdIsC0 = true; // USDC (0x036C…) < WETH (0x4200…)
const text = (x) => (typeof x === 'bigint' ? x.toString() : x);

{
  const sym0 = await read(USDC, abi.erc20, 'symbol'), dec0 = await read(USDC, abi.erc20, 'decimals');
  const sym1 = await read(WETH, abi.erc20, 'symbol'), dec1 = await read(WETH, abi.erc20, 'decimals');
  const v0 = await read(valuer, abi.valuer, 'usdValue', [USDC, 10n ** 6n]);
  const v1 = await read(valuer, abi.valuer, 'usdValue', [WETH, 10n ** 16n]);
  const d0 = await read(pool.usdFeed, abi.feed, 'description'), d1 = await read(pool.ethFeed, abi.feed, 'description');
  const age = (a) => read(a, abi.feed, 'latestRoundData').then((r) => Math.floor(Date.now() / 1000) - Number(r[3]));
  const ok = sym0 === 'USDC' && d0 === 'USDC / USD' && sym1 === 'WETH' && d1 === 'ETH / USD' && dec0 === 6 && dec1 === 18 && v0[0] === 0 && v1[0] === 0;
  record({ id: 'A01', section: 'real-assets', name: 'Feed suitability: each REAL input token is paired with the Chainlink feed of the same asset', expected: 'USDC token <-> "USDC / USD"; WETH9 <-> "ETH / USD"; valuer status OK', observed: `${USDC}: symbol ${sym0}, ${dec0} dec <-> feed ${pool.usdFeed} "${d0}" (age ${await age(pool.usdFeed)} s); ${WETH}: symbol ${sym1}, ${dec1} dec <-> feed ${pool.ethFeed} "${d1}" (age ${await age(pool.ethFeed)} s); valuer: 1 USDC = ${Number(v0[1]) / 1e18} USD, 0.01 WETH = ${Number(v1[1]) / 1e18} USD`, pass: ok, txs: [] });
}

// give the wallet 5 real USDC, then swap 2 USDC -> WETH through the wallet, the trusted router, the real-asset hook
const t = await sendCall(L.deployerWallet, 'transfer 5 real USDC to the wallet', USDC, abi.erc20, 'transfer', [wallet, 5_000_000n]);
if ((await L.ethBal(wallet)) < 3n * 10n ** 15n) await send(L.deployerWallet, 'top up wallet ETH', { to: wallet, value: 10n ** 16n });
const snap = async () => ({ u: await L.bal(USDC, wallet), w: await L.bal(WETH, wallet), pu: await L.bal(USDC, PM), pw: await L.bal(WETH, PM), ru: await L.bal(USDC, L.stage1.quantumSwapRouter) });
const swappedEvent = (r) => { for (const log of r.receipt.logs) { try { const ev = L.decodeEventLog({ abi: abi.router, data: log.data, topics: log.topics }); if (ev.eventName === 'Swapped') return ev.args; } catch {} } return null; };
async function swap(label, amountSpecified, limit, approve) {
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified, limit, recipient: wallet });
  const op = await signOp(await buildOp({ sender: wallet, callData: L.swapCallData(USDC, approve, req), callGas: 1_000_000n }), key);
  return submitOp(label, op);
}
{
  const b = await snap();
  const r = await swap('REAL assets: exact-input swap 2 USDC -> WETH', -2_000_000n, 0n, 2_000_000n);
  const a = await snap(); const ev = r.success ? swappedEvent(r) : null;
  const ok = r.success === true && ev && ev.amountIn === 2_000_000n && b.u - a.u === 2_000_000n && a.w - b.w === ev.amountOut && a.pu - b.pu === 2_000_000n && a.ru === 0n;
  record({ id: 'A02', section: 'real-assets', name: 'Exact-input swap of 2 real USDC for real WETH through wallet -> trusted router -> real-asset hook (no trade signature needed)', expected: 'success; settlement matches deltas', observed: `tx ${r.tx.hash} ${r.tx.status}, userOp success=${r.success}, handleOps gas ${r.tx.gasUsed}; wallet -${b.u - a.u} USDC units, +${a.w - b.w} WETH wei; PoolManager USDC +${a.pu - b.pu}; router holds ${a.ru}; transfer tx ${t.hash}`, pass: !!ok, txs: [t, r.tx] });
}
{
  const out = 5n * 10n ** 14n, maxIn = 3_000_000n; // exactly 0.0005 WETH out (about $0.70)
  const b = await snap();
  const r = await swap('REAL assets: exact-OUTPUT swap 0.0005 WETH out', out, maxIn, maxIn);
  const a = await snap(); const ev = r.success ? swappedEvent(r) : null;
  const ok = r.success === true && ev && ev.amountOut === out && a.w - b.w === out && b.u - a.u === ev.amountIn && ev.amountIn <= maxIn;
  record({ id: 'A03', section: 'real-assets', name: 'Exact-output swap (0.0005 real WETH out) on the real-asset pool', expected: 'exactly 0.0005 WETH received', observed: `tx ${r.tx.hash} ${r.tx.status}, userOp success=${r.success}; input ${ev?.amountIn} USDC units (max ${maxIn}), received ${a.w - b.w} WETH wei (requested ${out})`, pass: !!ok, txs: [r.tx] });
}
record({ id: 'A04', section: 'real-assets', name: 'Threshold ($10,000) with REAL assets', expected: 'would need > $10,000 of real USDC/WETH', observed: 'UNTESTED: the deployer holds about 16 USDC and 0.3 ETH of testnet assets; Circle testnet USDC cannot be minted programmatically. The threshold was exercised only with the worthless test tokens (section "threshold") against the same genuine feeds.', pass: null, txs: [] });
record({ id: 'A05', section: 'real-assets', name: 'Oracle stale / invalid / unavailable on the GENUINE Chainlink feeds', expected: 'would need a live Chainlink feed in that state', observed: 'UNTESTED on live Chainlink feeds (they cannot be forced into those states). The same hook and valuer code was exercised with a controllable test feed (section "oracle"). A real outage would produce the same fail-closed behaviour only if the feed contract itself reverts or reports a stale/non-positive answer.', pass: null, txs: [] });
console.log('real-asset section complete');
