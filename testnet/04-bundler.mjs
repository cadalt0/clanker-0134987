// Section 4: ERC-4337 v0.7 bundler compatibility, using a real PUBLIC bundler for Base Sepolia (Pimlico public endpoint,
// no API key). The wallet's UserOperations are submitted with eth_sendUserOperation instead of calling the EntryPoint directly.
// Every outcome (including rejections) is recorded as observed; nothing is assumed.
import * as L from './lib.mjs';

const { abi, record, read, buildOp, decodeRevert } = L;
const BUNDLER = process.env.BUNDLER_URL || 'https://public.pimlico.io/v2/84532/rpc';
const st = JSON.parse(L.readFileSync(L.join(L.ROOT, 'deployments/base-sepolia-wallet-state.json'), 'utf8'));
const wallet = st.wallet;
const key = L.walletKey(st.keyFile);
const pool = L.pools.chainlink;
const tok = { usd: L.stage1.qUSD, eth: L.stage1.qETH };
const usdIsC0 = pool.currency0.toLowerCase() === tok.usd.toLowerCase();
const hex = (n) => L.toHex(BigInt(n));

async function rpc(method, params) {
  const res = await fetch(BUNDLER, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const body = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
  return body;
}
const unpack = (op, sig) => {
  const al = BigInt(op.accountGasLimits), gf = BigInt(op.gasFees), m = (1n << 128n) - 1n;
  return {
    sender: op.sender, nonce: hex(op.nonce), callData: op.callData,
    callGasLimit: hex(al & m), verificationGasLimit: hex(al >> 128n), preVerificationGas: hex(op.preVerificationGas),
    maxFeePerGas: hex(gf & m), maxPriorityFeePerGas: hex(gf >> 128n), signature: sig ?? op.signature,
  };
};
const withLimits = (op, { vgl, cgl, pvg, maxFee, maxPrio }) => ({
  ...op,
  accountGasLimits: L.toHex((BigInt(vgl) << 128n) | BigInt(cgl), { size: 32 }),
  preVerificationGas: BigInt(pvg), gasFees: L.toHex((BigInt(maxPrio) << 128n) | BigInt(maxFee), { size: 32 }),
});

const info = {};
{
  const chain = await rpc('eth_chainId', []);
  const eps = await rpc('eth_supportedEntryPoints', []);
  const supports = (eps.result || []).map((a) => a.toLowerCase()).includes(L.ENTRYPOINT.toLowerCase());
  info.chain = chain.result; info.supports = supports;
  record({ id: 'B01', section: 'bundler', name: `Public bundler ${new URL(BUNDLER).host}: chain and EntryPoint v0.7 support`, expected: 'chain 84532, canonical EntryPoint v0.7 supported', observed: `eth_chainId ${chain.result} (${parseInt(chain.result, 16)}); eth_supportedEntryPoints ${JSON.stringify(eps.result)}`, pass: parseInt(chain.result, 16) === 84532 && supports, txs: [] });
  if (!supports) process.exit(1);
}

async function viaBundler(id, label, callData, { expectAccept = true } = {}) {
  const notes = [];
  const gp = await rpc('pimlico_getUserOperationGasPrice', []);
  const fast = gp.result?.fast ?? gp.result?.standard;
  const block = await L.publicClient.getBlock();
  const maxFee = fast ? BigInt(fast.maxFeePerGas) : (block.baseFeePerGas ?? 5_000_000n) * 4n + 20_000_000n;
  const maxPrio = fast ? BigInt(fast.maxPriorityFeePerGas) : 1_000_000n;
  notes.push(`gasPrice from bundler: maxFee ${maxFee} maxPriority ${maxPrio}`);

  // dummy signature: a REAL ML-DSA signature of the right layout over a different message, so estimation runs the full verifier
  let op = await buildOp({ sender: wallet, callData });
  op = withLimits(op, { vgl: 3_000_000, cgl: 3_000_000, pvg: 200_000, maxFee, maxPrio });
  const dummy = await L.signOp(op, key); // valid layout; will be replaced by the real signature below
  dummy.signature = '0x' + '00'.repeat(12) + dummy.signature.slice(2 + 24);
  const est = await rpc('eth_estimateUserOperationGas', [unpack(op, dummy.signature), L.ENTRYPOINT]);
  if (est.error) {
    record({ id, section: 'bundler', name: label, expected: 'bundler estimates, accepts and includes the UserOperation', observed: `eth_estimateUserOperationGas REJECTED: ${JSON.stringify(est.error).slice(0, 400)}`, pass: false, txs: [] });
    return null;
  }
  const e = est.result;
  notes.push(`bundler estimate: verificationGasLimit ${BigInt(e.verificationGasLimit)}, callGasLimit ${BigInt(e.callGasLimit)}, preVerificationGas ${BigInt(e.preVerificationGas)}`);
  const lim = {
    vgl: (BigInt(e.verificationGasLimit) * 12n) / 10n, cgl: (BigInt(e.callGasLimit) * 12n) / 10n, pvg: (BigInt(e.preVerificationGas) * 12n) / 10n, maxFee, maxPrio,
  };
  op = withLimits(await buildOp({ sender: wallet, callData }), lim);
  const signed = await L.signOp(op, key);
  const sent = await rpc('eth_sendUserOperation', [unpack(op, signed.signature), L.ENTRYPOINT]);
  if (sent.error) {
    record({ id, section: 'bundler', name: label, expected: 'bundler accepts the UserOperation', observed: `${notes.join('; ')}; eth_sendUserOperation REJECTED: ${JSON.stringify(sent.error).slice(0, 400)}`, pass: false, txs: [] });
    return null;
  }
  const opHash = sent.result;
  notes.push(`accepted, userOpHash ${opHash} (matches EntryPoint hash: ${opHash === (await L.userOpHash(signed))})`);
  let receipt = null;
  for (let i = 0; i < 40 && !receipt; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const r = await rpc('eth_getUserOperationReceipt', [opHash]);
    if (r.result) receipt = r.result;
  }
  if (!receipt) {
    record({ id, section: 'bundler', name: label, expected: 'inclusion', observed: `${notes.join('; ')}; NOT included within 120 s`, pass: false, txs: [] });
    return null;
  }
  const tx = await L.txInfo(receipt.receipt.transactionHash, label);
  record({ id, section: 'bundler', name: label, expected: 'accepted, included, executed on-chain', observed: `${notes.join('; ')}; included in tx ${tx.hash} (block ${tx.block}), userOp success=${receipt.success}, actualGasUsed ${BigInt(receipt.actualGasUsed)}, tx gasUsed ${tx.gasUsed}`, pass: receipt.success === true && tx.status === 'success', txs: [tx] });
  return { receipt, tx, opHash };
}

const recipient = st.recipient;
const bal0 = await L.ethBal(recipient);
const r1 = await viaBundler('B02', 'Native transfer UserOperation sent through the public bundler (eth_sendUserOperation)', L.execCallData(recipient, 5n * 10n ** 13n));
if (r1) {
  const d = (await L.ethBal(recipient)) - bal0;
  record({ id: 'B03', section: 'bundler', name: 'Bundled UserOperation changed on-chain state as signed', expected: 'recipient +0.00005 ETH', observed: `recipient +${d} wei`, pass: d === 5n * 10n ** 13n, txs: [] });

  // a below-threshold swap through the bundler (approve + swap batch)
  const req = L.swapRequest({ pool, zeroForOne: usdIsC0, amountSpecified: -100_000_000n, limit: 0n, recipient: wallet });
  await viaBundler('B04', 'Uniswap v4 swap ($100, approve + swap batch) through the public bundler', L.swapCallData(tok.usd, 100_000_000n, req));

  // a tampered signature must be rejected by the bundler's own simulation
  let op = withLimits(await buildOp({ sender: wallet, callData: L.execCallData(recipient, 10n ** 13n) }), { vgl: 3_000_000, cgl: 300_000, pvg: 200_000, maxFee: 100_000_000n, maxPrio: 1_000_000n });
  const signed = await L.signOp(op, key);
  const bad = signed.signature.slice(0, 2 + 2 * 900) + (signed.signature[2 + 2 * 900] === 'a' ? 'b' : 'a') + signed.signature.slice(2 + 2 * 900 + 1);
  const sent = await rpc('eth_sendUserOperation', [unpack(op, bad), L.ENTRYPOINT]);
  record({ id: 'B05', section: 'bundler', name: 'Bundler rejects a UserOperation with an invalid ML-DSA signature during its own simulation', expected: 'eth_sendUserOperation error (signature validation)', observed: JSON.stringify(sent.error ?? sent.result).slice(0, 300), pass: !!sent.error, txs: [] });
}
console.log('bundler section complete');
