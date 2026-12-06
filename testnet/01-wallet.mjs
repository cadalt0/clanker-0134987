// Section 1: ML-DSA-44 smart wallet on Base Sepolia (live). Creates a wallet with a NEW key and tests it.
import * as L from './lib.mjs';
import { randomBytes } from 'node:crypto';

const { abi, record, send, sendCall, read, submitOp, simulateOp, buildOp, signOp, execCallData, batchCallData, decodeRevert, innerError } = L;
const stateFile = L.join(L.ROOT, 'deployments/base-sepolia-wallet-state.json');
const KEY_NAME = 'base-sepolia-wallet-mldsa.json';
const keyPath = L.join(L.KEYS, KEY_NAME);
const pkFile = L.join(L.ROOT, 'deployments/base-sepolia-wallet-public-key.hex');
const hex = (b) => L.bhex(b);
const tok = { usd: L.stage1.qUSD, eth: L.stage1.qETH };

// ---------------------------------------------------------------- 1. new keypair, generated and stored locally
if (!L.existsSync(keyPath)) {
  const out = L.execFileSync('node', [L.join(L.ROOT, 'signer/cli.mjs'), 'wallet-new', '--out', keyPath, '--pk-out', pkFile], { encoding: 'utf8' });
  const info = JSON.parse(out);
  record({ id: 'W01', section: 'wallet', name: 'Generate new ML-DSA-44 keypair locally (key file outside repo, mode 0600)', expected: 'key generated, public key written', observed: `publicKeyHash ${info.publicKeyHash}, largeT1Coeffs ${info.largeT1Coeffs}, seed re-derives pk: ${info.seedRederived}`, pass: info.seedRederived === true, txs: [] });
} else console.log('reusing existing wallet key file');
const key = L.walletKey(KEY_NAME);
const pk = hex(key.publicKey);
const pkHash = L.keccak256(pk);

// ---------------------------------------------------------------- 2. blob + account creation
const blobBytes = L.prepareBlob(key.publicKey);
let blobAddr; const txs = [];
const predictedBlobCodehash = L.keccak256(hex(blobBytes));
{
  const len = blobBytes.length;
  const init = L.concatHex(['0x61', L.toHex(len, { size: 2 }), '0x80600c6000396000f3', hex(blobBytes)]);
  const t = await send(L.deployerWallet, 'deploy wallet public-key blob', { data: init, gas: 6_000_000n });
  blobAddr = t.contractAddress; txs.push(t);
  const code = await L.publicClient.getCode({ address: blobAddr });
  record({ id: 'W02', section: 'wallet', name: 'Deploy prepared public-key blob (data contract)', expected: 'code == prepare.py(pk), 20,545 B, starts 0x00', observed: `${blobAddr}: ${(code.length - 2) / 2} B, codehash ${L.keccak256(code)}, matches prepare.py: ${L.keccak256(code) === predictedBlobCodehash}`, pass: L.keccak256(code) === predictedBlobCodehash && (code.length - 2) / 2 === 20545 && code.startsWith('0x00'), txs });
}
const predicted = await read(L.stage1.accountFactory, abi.factory, 'getAddress', [pk, blobAddr]);
// pre-fund the counterfactual address is unnecessary: create first, then fund
const createTx = await sendCall(L.deployerWallet, 'factory.createAccount(pk, blob)', L.stage1.accountFactory, abi.factory, 'createAccount', [pk, blobAddr], { gas: 5_000_000n });
const wallet = predicted;
{
  const code = await L.publicClient.getCode({ address: wallet });
  const checks = {
    createdAtPredictedAddress: createTx.status === 'success' && !!code,
    publicKeyHashOnchain: (await read(wallet, abi.account, 'publicKeyHash')) === pkHash,
    pkBlob: (await read(wallet, abi.account, 'pkBlob')).toLowerCase() === blobAddr.toLowerCase(),
    pkBlobCodehash: (await read(wallet, abi.account, 'pkBlobCodehash')) === predictedBlobCodehash,
    entryPoint: (await read(wallet, abi.account, 'entryPoint')).toLowerCase() === L.ENTRYPOINT.toLowerCase(),
    verifier: (await read(wallet, abi.account, 'verifier')).toLowerCase() === L.original.mldsaVerifier.toLowerCase(),
    registeredByFactory: await read(L.stage1.accountFactory, abi.factory, 'isAccount', [wallet]),
  };
  record({ id: 'W03', section: 'wallet', name: 'Create smart wallet; verify on-chain public key, EntryPoint, verifier, factory registration', expected: 'all configuration matches the new key', observed: `wallet ${wallet}; ${Object.entries(checks).map(([k, v]) => `${k}=${v}`).join(', ')}`, pass: Object.values(checks).every(Boolean), txs: [createTx] });

  const found = L.opcodeScan(code);
  const probes = ['setPublicKey(bytes)', 'transferOwnership(address)', 'recover(address)', 'addGuardian(address)', 'rotateKey(bytes)', 'upgradeTo(address)', 'owner()'];
  const probeResults = [];
  for (const sig of probes) {
    const sel = L.keccak256(L.toHex(sig)).slice(0, 10);
    const r = await L.callRevertData({ to: wallet, data: sel + '00'.repeat(32) }, L.deployer.address);
    probeResults.push(`${sig}:${r === null ? 'CALLABLE' : 'reverts'}`);
  }
  const noRecovery = found.length === 0 && probeResults.every((x) => x.endsWith('reverts'));
  record({ id: 'W04', section: 'wallet', name: 'No ECDSA fallback, recovery, rotation or admin path (deployed runtime scan + selector probes)', expected: 'no SSTORE/DELEGATECALL/CALLCODE/CREATE/SELFDESTRUCT; all admin selectors revert', observed: `dangerous opcodes found: [${found.join(',') || 'none'}]; ${probeResults.join('; ')}; runtime ${(code.length - 2) / 2} B`, pass: noRecovery, txs: [] });
}

// ---------------------------------------------------------------- 3. fund the wallet (gas deposit via plain ETH, tokens are worthless mocks)
const recipient = L.privateKeyToAccount(hex(randomBytes(32))).address; // ephemeral address, key discarded
const fundTx = await send(L.deployerWallet, 'fund wallet 0.01 ETH', { to: wallet, value: 10n ** 16n });
const mints = [];
mints.push(await sendCall(L.deployerWallet, 'mint 2,000,000 qUSD to wallet', tok.usd, abi.erc20, 'mint', [wallet, 2_000_000n * 10n ** 6n]));
mints.push(await sendCall(L.deployerWallet, 'mint 500 qETH to wallet', tok.eth, abi.erc20, 'mint', [wallet, 500n * 10n ** 18n]));
const tokenCheck = [await L.bal(tok.usd, wallet), await L.bal(tok.eth, wallet), await L.ethBal(wallet)];
L.writeFileSync(stateFile, JSON.stringify({ wallet, blob: blobAddr, keyFile: KEY_NAME, publicKeyHash: pkHash, recipient, createdBlock: createTx.block, createTx: createTx.hash, blobTx: txs[0].hash }, null, 2) + '\n');
console.log('wallet funded:', tokenCheck.map(String).join(' '));

async function runOp(id, name, callData, verify, { callGas = 500_000n } = {}) {
  const op = await signOp(await buildOp({ sender: wallet, callData, callGas }), key);
  const r = await submitOp(name, op);
  const v = await verify(r);
  record({ id, section: 'wallet', name, expected: 'UserOperation succeeds (ML-DSA-44 validated on-chain) and state changes', observed: `tx ${r.tx.hash} status ${r.tx.status}, userOp success=${r.success}, handleOps gas ${r.tx.gasUsed}, userOp gas ${r.actualGasUsed}; ${v.text}`, pass: r.tx.status === 'success' && r.success === true && v.ok, txs: [r.tx] });
  return { op, r };
}

// ---------------------------------------------------------------- 4. valid operations
const e0 = await L.ethBal(recipient);
const { op: transferOp } = await runOp('W05', 'Native transfer of 0.0001 ETH via UserOperation', execCallData(recipient, 10n ** 14n), async () => {
  const d = (await L.ethBal(recipient)) - e0; return { ok: d === 10n ** 14n, text: `recipient +${d} wei` };
});
const u0 = await L.bal(tok.usd, recipient);
await runOp('W06', 'ERC-20 transfer (10 qUSD) via UserOperation', execCallData(tok.usd, 0n, L.encodeFunctionData({ abi: abi.erc20, functionName: 'transfer', args: [recipient, 10n * 10n ** 6n] })), async () => {
  const d = (await L.bal(tok.usd, recipient)) - u0; return { ok: d === 10n * 10n ** 6n, text: `recipient +${d} units` };
});
await runOp('W07', 'ERC-20 approval (25 qUSD to recipient) via UserOperation', execCallData(tok.usd, 0n, L.encodeFunctionData({ abi: abi.erc20, functionName: 'approve', args: [recipient, 25n * 10n ** 6n] })), async () => {
  const a = await read(tok.usd, abi.erc20, 'allowance', [wallet, recipient]); return { ok: a === 25n * 10n ** 6n, text: `allowance ${a}` };
});
const w0 = await L.bal(tok.usd, wallet);
await runOp('W08', 'Contract interaction (call qUSD.mint on a third-party contract) via UserOperation', execCallData(tok.usd, 0n, L.encodeFunctionData({ abi: abi.erc20, functionName: 'mint', args: [wallet, 7n * 10n ** 6n] })), async () => {
  const d = (await L.bal(tok.usd, wallet)) - w0; return { ok: d === 7n * 10n ** 6n, text: `wallet qUSD +${d}` };
});
const r0 = [await L.ethBal(recipient), await L.bal(tok.usd, recipient), await L.bal(tok.eth, recipient)];
await runOp('W09', 'Batch of 3 calls (native + qUSD + qETH transfers) in one UserOperation', batchCallData([
  { target: recipient, value: 10n ** 13n },
  { target: tok.usd, data: L.encodeFunctionData({ abi: abi.erc20, functionName: 'transfer', args: [recipient, 1_000_000n] }) },
  { target: tok.eth, data: L.encodeFunctionData({ abi: abi.erc20, functionName: 'transfer', args: [recipient, 10n ** 15n] }) },
]), async () => {
  const d = [(await L.ethBal(recipient)) - r0[0], (await L.bal(tok.usd, recipient)) - r0[1], (await L.bal(tok.eth, recipient)) - r0[2]];
  return { ok: d[0] === 10n ** 13n && d[1] === 1_000_000n && d[2] === 10n ** 15n, text: `recipient +${d.join(' / +')}` };
}, { callGas: 600_000n });

// ---------------------------------------------------------------- 5. ERC-1271
{
  const h = L.keccak256(L.toHex('clanker-0134987 ERC-1271 test message'));
  const sig = hex(L.signPure(L.erc1271Message({ chainId: 84532, account: wallet, hash: h }), key.secretKey));
  const good = await read(wallet, abi.account, 'isValidSignature', [h, sig]);
  const badHash = await read(wallet, abi.account, 'isValidSignature', [L.keccak256(L.toHex('other')), sig]);
  const bad = hex(L.signPure(L.erc1271Message({ chainId: 84532, account: wallet, hash: h }), key.secretKey)); const tampered = bad.slice(0, 2 + 2000) + (bad[2002] === 'a' ? 'b' : 'a') + bad.slice(2003);
  const badSig = await read(wallet, abi.account, 'isValidSignature', [h, tampered]);
  const gas = await L.publicClient.estimateGas({ account: L.deployer.address, to: wallet, data: L.encodeFunctionData({ abi: abi.account, functionName: 'isValidSignature', args: [h, sig] }) });
  record({ id: 'W10', section: 'wallet', name: 'EIP-1271 isValidSignature on the deployed wallet (eth_call; not a transaction)', expected: 'magic 0x1626ba7e for valid; 0xffffffff for other hash / tampered signature', observed: `valid=${good}, otherHash=${badHash}, tampered=${badSig}, call gas ${gas}`, pass: good === '0x1626ba7e' && badHash === '0xffffffff' && badSig === '0xffffffff', txs: [] });
}

// ---------------------------------------------------------------- 6. rejected operations
async function expectRejected(id, name, op, expectErr) {
  const sim = await simulateOp(op);
  const decoded = decodeRevert(sim);
  const before = [await L.ethBal(wallet), await L.ethBal(recipient)];
  const hash = await L.submitterWallet.sendTransaction({ to: L.ENTRYPOINT, data: L.handleOpsData([op]), gas: 4_000_000n });
  await L.publicClient.waitForTransactionReceipt({ hash });
  const tx = await L.txInfo(hash, name);
  const after = [await L.ethBal(wallet), await L.ethBal(recipient)];
  const unchanged = before[0] === after[0] && before[1] === after[1];
  record({ id, section: 'wallet', name, expected: `handleOps reverts with ${expectErr}; nothing executes`, observed: `tx ${hash} status ${tx.status} gasUsed ${tx.gasUsed}; simulation: ${decoded}; wallet/recipient balances unchanged: ${unchanged}`, pass: tx.status === 'reverted' && decoded.includes(expectErr) && unchanged, txs: [tx] });
}
{
  const base = await buildOp({ sender: wallet, callData: execCallData(recipient, 10n ** 14n) });
  const signed = await signOp(base, key);
  const tamperedSig = { ...signed, signature: signed.signature.slice(0, 2 + 2 * 700) + (signed.signature[2 + 2 * 700] === 'a' ? 'b' : 'a') + signed.signature.slice(2 + 2 * 700 + 1) };
  await expectRejected('W11', 'Invalid ML-DSA signature (one hex digit of the signature changed)', tamperedSig, 'AA24 signature error');

  const modified = { ...signed, callData: execCallData(recipient, 5n * 10n ** 14n) };
  await expectRejected('W12', 'Modified UserOperation (callData changed after signing)', modified, 'AA24 signature error');

  const modGas = { ...signed, gasFees: L.toHex((1_000_000n << 128n) | 900_000_000n, { size: 32 }) };
  await expectRejected('W13', 'Modified UserOperation (gas fees changed after signing)', modGas, 'AA24 signature error');

  // replay: the already-executed transfer UserOperation, resubmitted
  await expectRejected('W14', 'Replay of an already executed UserOperation', transferOp, 'AA25 invalid account nonce');

  // a different ML-DSA key (the fee-admin key) cannot authorise this wallet
  const wrongKey = await signOp(await buildOp({ sender: wallet, callData: execCallData(recipient, 10n ** 14n) }), L.adminKey);
  await expectRejected('W15', 'Valid ML-DSA signature from the WRONG key (fee-admin key)', wrongKey, 'AA24 signature error');

  // expired validity window
  const expired = await signOp(await buildOp({ sender: wallet, callData: execCallData(recipient, 10n ** 14n) }), key, { validUntil: Math.floor(Date.now() / 1000) - 120 });
  await expectRejected('W16', 'Expired UserOperation (validUntil in the past)', expired, 'AA22 expired or not due');
}

// ---------------------------------------------------------------- 7. direct unauthorised execution (no EntryPoint)
{
  const data = L.encodeFunctionData({ abi: abi.account, functionName: 'execute', args: [recipient, 10n ** 14n, '0x'] });
  const sims = [];
  const txsD = [];
  for (const [who, w] of [['submitter EOA', L.submitterWallet], ['deployer EOA (holds all test funds)', L.deployerWallet]]) {
    const sim = await L.callRevertData({ to: wallet, data }, w.account.address);
    const hash = await w.sendTransaction({ to: wallet, data, gas: 300_000n });
    await L.publicClient.waitForTransactionReceipt({ hash });
    const tx = await L.txInfo(hash, `direct execute() from ${who}`);
    sims.push(`${who}: ${decodeRevert(sim)}`); txsD.push(tx);
  }
  const eth1 = await L.ethBal(recipient);
  record({ id: 'W17', section: 'wallet', name: 'Direct (non-EntryPoint) calls to execute() are impossible, including from the funded deployer ECDSA account', expected: 'both transactions revert "account: not from EntryPoint"', observed: `${sims.join(' | ')}; txs ${txsD.map((t) => `${t.hash} ${t.status}`).join(', ')}`, pass: txsD.every((t) => t.status === 'reverted') && sims.every((s) => s.includes('account: not from EntryPoint')), txs: txsD });
}
console.log('wallet section complete:', wallet);
