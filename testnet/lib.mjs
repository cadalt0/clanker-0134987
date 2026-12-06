// Live Base Sepolia test driver library. BASE SEPOLIA ONLY. Keys come from the local key store and are never printed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, decodeFunctionResult, decodeEventLog,
  decodeErrorResult, keccak256, toHex, hexToBytes, bytesToHex, encodeAbiParameters, formatEther, getAddress, concatHex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { loadKey } from '../signer/src/keystore.mjs';
import { signPure } from '../signer/src/mldsa.mjs';
import { prepareBlob } from '../signer/src/blob.mjs';
import { userOpMessage, packUserOpSignature, tradeMessage, feeUpdateMessage, erc1271Message, toHex as bhex } from '../signer/src/message.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RPC_URL = process.env.RPC_URL || 'https://sepolia.base.org';
export const KEYS = process.env.CLANKER_KEY_DIR || join(homedir(), '.clanker-0134987', 'keys');
export const ENTRYPOINT = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';
export const STATE_VIEW = '0x571291b572ed32ce6751a2cb2486ebee8defb9b4';
export const POOL_SWAP_TEST = '0x8B5bcC363ddE2614281aD875bad385E0A785D3B9';
export const POOL_MODIFY_LIQUIDITY_TEST = '0x37429cD17Cb1454C34E7F50b09725202Fd533039';
export const ZERO = '0x0000000000000000000000000000000000000000';

const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
export const original = json('deployments/base-sepolia.json');
export const stage1 = json('deployments/base-sepolia-wallet-stage1.json');
export const pools = {
  chainlink: json('deployments/base-sepolia-wallet-pool-chainlink.json'),
  fault: json('deployments/base-sepolia-wallet-pool-fault.json'),
  real: existsSync(join(ROOT, 'deployments/base-sepolia-wallet-pool-real.json')) ? json('deployments/base-sepolia-wallet-pool-real.json') : null,
};

// ------------------------------------------------------------------ clients and accounts
export const publicClient = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
if ((await publicClient.getChainId()) !== 84532) throw new Error('refusing: RPC is not Base Sepolia (84532)');

const evmKeys = (() => { const k = JSON.parse(readFileSync(join(KEYS, 'base-sepolia-evm.json'), 'utf8')); return k.data || k; })();
export const deployer = privateKeyToAccount(evmKeys[0].private_key);
export const submitter = privateKeyToAccount(evmKeys[1].private_key);
const walletClientFor = (account) => createWalletClient({ account, chain: baseSepolia, transport: http(RPC_URL) });
export const deployerWallet = walletClientFor(deployer);
export const submitterWallet = walletClientFor(submitter);
export const adminKey = loadKey(join(KEYS, 'base-sepolia-mldsa.json')); // the permanent fee-admin key

// ------------------------------------------------------------------ ABIs
export const abi = {
  entryPoint: parseAbi([
    'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
    'function handleOps(PackedUserOperation[] ops, address beneficiary)',
    'function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)',
    'function getNonce(address sender, uint192 key) view returns (uint256)',
    'function balanceOf(address account) view returns (uint256)',
    'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
    'event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)',
    'error FailedOp(uint256 opIndex, string reason)',
    'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)',
  ]),
  factory: parseAbi([
    'function createAccount(bytes publicKey, address pkBlob) returns (address)',
    'function getAddress(bytes publicKey, address pkBlob) view returns (address)',
    'function isAccount(address) view returns (bool)',
    'function entryPoint() view returns (address)',
    'function verifier() view returns (address)',
    'function keccakHelper() view returns (address)',
    'event AccountCreated(address indexed account, bytes32 indexed publicKeyHash, address pkBlob)',
  ]),
  account: parseAbi([
    'struct Call { address target; uint256 value; bytes data; }',
    'function execute(address target, uint256 value, bytes data)',
    'function executeBatch(Call[] calls)',
    'function validateUserOp((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) userOp, bytes32 userOpHash, uint256 missingAccountFunds) returns (uint256)',
    'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
    'function entryPoint() view returns (address)',
    'function verifier() view returns (address)',
    'function pkBlob() view returns (address)',
    'function pkBlobCodehash() view returns (bytes32)',
    'function publicKeyHash() view returns (bytes32)',
  ]),
  erc20: parseAbi([
    'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
    'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)',
    'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)',
    'function mint(address,uint256)',
  ]),
  router: parseAbi([
    'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
    'struct SwapRequest { PoolKey key; bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; uint256 limit; address recipient; uint256 deadline; bytes tradeAuthorization; }',
    'function swap(SwapRequest r) returns (uint256 amountIn, uint256 amountOut)',
    'event Swapped(address indexed account, bytes32 indexed poolId, bool zeroForOne, uint256 amountIn, uint256 amountOut, address recipient)',
  ]),
  hook: parseAbi([
    'function poolId() view returns (bytes32)',
    'function poolKey() view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))',
    'function currentFee() view returns (uint24)', 'function nonce() view returns (uint256)',
    'function tradeNonce(address) view returns (uint256)', 'function lastFeeUpdate() view returns (uint256)',
    'function publicKeyHash() view returns (bytes32)', 'function pkBlob() view returns (address)',
    'function updateFee(uint24 newFee, uint256 nonce_, uint256 deadline, bytes signature)',
    'function feeUpdateMessage(uint24 newFee, uint256 nonce_, uint256 deadline) view returns (bytes)',
    'function trustedRouter() view returns (address)', 'function valuer() view returns (address)',
    'event DynamicFeeUpdated(bytes32 indexed poolId, uint256 indexed nonce, uint24 oldFee, uint24 newFee)',
    'event TradeAuthorized(address indexed account, uint256 indexed nonce, uint256 amountIn, uint256 usdValue)',
  ]),
  hookErrors: parseAbi([
    'error WrappedError(address target, bytes4 selector, bytes reason, bytes details)',
    'error TradeAuthorizationRequired(address account, uint256 amountIn, uint256 usdValue, uint8 oracleStatus)',
    'error LargeSwapRequiresTrustedRouter(address sender, uint256 amountIn, uint256 usdValue, uint8 oracleStatus)',
    'error UnknownAccount(address account)', 'error TradeAuthorizationExpired()',
    'error InvalidTradeNonce(uint256 expected, uint256 provided)', 'error InvalidTradeSignature()', 'error TradeLimitViolated()',
    'error InvalidSignature()', 'error InvalidNonce()', 'error SignatureExpired()', 'error FeeOutOfBounds()',
    'error FeeStepTooLarge()', 'error UpdateTooSoon()', 'error SlippageExceeded(uint256 amountIn, uint256 amountOut, uint256 limit)',
    'error DeadlineExpired()', 'error UnexpectedDelta()', 'error NotPoolManager()',
    'error Error(string)',
  ]),
  valuer: parseAbi(['function usdValue(address currency, uint256 amount) view returns (uint8 status, uint256 usd)']),
  feed: parseAbi([
    'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
    'function description() view returns (string)', 'function decimals() view returns (uint8)',
    'function setAnswer(int256)', 'function setAge(uint256)', 'function setFailing(bool)',
  ]),
  stateView: parseAbi([
    'function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
    'function getLiquidity(bytes32) view returns (uint128)',
  ]),
  liquidityRouter: parseAbi([
    'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
    'struct ModifyLiquidityParams { int24 tickLower; int24 tickUpper; int256 liquidityDelta; bytes32 salt; }',
    'function modifyLiquidity(PoolKey key, ModifyLiquidityParams params, bytes hookData) payable returns (int256)',
  ]),
  poolSwapTest: parseAbi([
    'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
    'struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }',
    'struct TestSettings { bool takeClaims; bool settleUsingBurn; }',
    'function swap(PoolKey key, SwapParams params, TestSettings testSettings, bytes hookData) payable returns (int256)',
  ]),
};
export const ORACLE_STATUS = ['OK', 'UNSUPPORTED_CURRENCY', 'FEED_CALL_FAILED', 'NON_POSITIVE_PRICE', 'PRICE_TOO_LARGE', 'INCOMPLETE_ROUND', 'STALE_PRICE', 'FUTURE_TIMESTAMP'];
export const MIN_SQRT_PRICE_PLUS_1 = 4295128740n;
export const MAX_SQRT_PRICE_MINUS_1 = 1461446703485210103287273052203988822378723970341n;

// ------------------------------------------------------------------ result recording
const RESULTS_FILE = join(ROOT, 'deployments/base-sepolia-wallet-test-results.json');
const prior = existsSync(RESULTS_FILE) ? JSON.parse(readFileSync(RESULTS_FILE, 'utf8')) : { results: [], transactions: [] };
export const results = prior.results;
const allTxs = prior.transactions;
function persist() {
  writeFileSync(RESULTS_FILE, JSON.stringify({ updated: new Date().toISOString(), network: 'Base Sepolia (84532)', results, transactions: allTxs }, null, 2) + '\n');
}
export function record(entry) {
  const i = results.findIndex((r) => r.id === entry.id);
  if (i >= 0) results[i] = entry; else results.push(entry);
  console.log(`${entry.pass === null ? 'UNTESTED' : entry.pass ? 'PASS' : 'FAIL'}  [${entry.id}] ${entry.name} -> ${entry.observed}`);
  persist();
  return entry;
}
export const allTransactions = () => allTxs;
export const savePersist = persist;

export async function txInfo(hash, label) {
  const raw = await publicClient.request({ method: 'eth_getTransactionReceipt', params: [hash] });
  const info = {
    label, hash, status: raw.status === '0x1' ? 'success' : 'reverted', block: Number(BigInt(raw.blockNumber)),
    gasUsed: Number(BigInt(raw.gasUsed)), effectiveGasPrice: BigInt(raw.effectiveGasPrice).toString(),
    l1Fee: BigInt(raw.l1Fee || '0x0').toString(), from: raw.from, to: raw.to, contractAddress: raw.contractAddress,
  };
  info.feeWei = (BigInt(info.gasUsed) * BigInt(info.effectiveGasPrice) + BigInt(info.l1Fee)).toString();
  if (!allTxs.find((t) => t.hash === hash)) allTxs.push(info);
  persist();
  return info;
}

// ------------------------------------------------------------------ plain transactions
export async function send(wallet, label, tx) {
  const hash = await wallet.sendTransaction(tx);
  await publicClient.waitForTransactionReceipt({ hash });
  return txInfo(hash, label);
}
export const sendCall = (wallet, label, to, abiDef, functionName, args, extra = {}) =>
  send(wallet, label, { to, data: encodeFunctionData({ abi: abiDef, functionName, args }), ...extra });

export const read = (address, abiDef, functionName, args = [], extra = {}) => publicClient.readContract({ address, abi: abiDef, functionName, args, ...extra });

/** Revert data of an eth_call (null if it does not revert). */
export async function callRevertData(tx, from) {
  try {
    await publicClient.request({ method: 'eth_call', params: [{ ...tx, from, gas: toHex(tx.gas ?? 30_000_000n) }, 'latest'] });
    return null;
  } catch (e) {
    const d = e?.data ?? e?.cause?.data ?? e?.walk?.((x) => x?.data)?.data;
    return typeof d === 'string' ? d : (e?.walk?.((x) => typeof x?.data === 'string')?.data ?? `0x(unparsed: ${String(e.shortMessage || e.message).slice(0, 80)})`);
  }
}

// ------------------------------------------------------------------ error decoding
export function decodeRevert(data) {
  if (!data || data === '0x') return 'empty revert';
  try {
    let d = decodeErrorResult({ abi: abi.hookErrors, data });
    if (d.errorName === 'WrappedError') {
      const [target, selector, reason] = d.args;
      const inner = reason === '0x' ? 'empty' : decodeRevert(reason);
      return `Wrapped(hook call ${selector}: ${inner})`;
    }
    const fmt = (v) => (typeof v === 'bigint' ? v.toString() : v);
    return `${d.errorName}(${(d.args || []).map(fmt).join(', ')})`;
  } catch {
    try {
      const d = decodeErrorResult({ abi: abi.entryPoint, data });
      return `${d.errorName}(${d.args.map((a) => (typeof a === 'bigint' ? a.toString() : a)).join(', ')})`;
    } catch { return `unknown error ${data.slice(0, 74)}`; }
  }
}
/** innermost custom-error name of a (possibly wrapped) hook revert */
export function innerError(data) {
  const s = decodeRevert(data);
  const m = s.match(/Wrapped\(hook call 0x[0-9a-f]+: (\w+)/);
  if (m) return m[1];
  const m2 = s.match(/^(\w+)\(/);
  return m2 ? m2[1] : s;
}

// ------------------------------------------------------------------ smart wallet / UserOperations
const feeFloor = async () => {
  const block = await publicClient.getBlock();
  return (block.baseFeePerGas ?? 5_000_000n) * 4n + 20_000_000n;
};

export function walletKey(name) { return loadKey(join(KEYS, name)); }

export async function buildOp({ sender, callData, verificationGas = 2_000_000n, callGas = 500_000n, preVerificationGas = 100_000n, initCode = '0x' }) {
  const maxFee = await feeFloor();
  const nonce = await read(ENTRYPOINT, abi.entryPoint, 'getNonce', [sender, 0n]);
  return {
    sender, nonce, initCode, callData,
    accountGasLimits: toHex((BigInt(verificationGas) << 128n) | BigInt(callGas), { size: 32 }),
    preVerificationGas: BigInt(preVerificationGas),
    gasFees: toHex((1_000_000n << 128n) | maxFee, { size: 32 }),
    paymasterAndData: '0x', signature: '0x',
  };
}
export const userOpHash = (op) => read(ENTRYPOINT, abi.entryPoint, 'getUserOpHash', [op]);

/** Signs with the wallet's ML-DSA-44 key: signature = validUntil(6) || validAfter(6) || sig(2420). */
export async function signOp(op, key, { validUntil, validAfter = 0 } = {}) {
  const vu = validUntil ?? Math.floor(Date.now() / 1000) + 3600;
  const h = await userOpHash(op);
  const sig = signPure(userOpMessage({ userOpHash: h, validUntil: vu, validAfter }), key.secretKey);
  return { ...op, signature: bhex(packUserOpSignature({ validUntil: vu, validAfter }, sig)) };
}

const opGas = (op) => (BigInt(op.accountGasLimits) >> 128n) + (BigInt(op.accountGasLimits) & ((1n << 128n) - 1n)) + op.preVerificationGas;
export const handleOpsData = (ops) => encodeFunctionData({ abi: abi.entryPoint, functionName: 'handleOps', args: [ops, submitter.address] });

/** Submit one op like a bundler. Returns {tx, success (userop-level), revertReason, actualGasUsed, topLevelRevert}. */
export async function submitOp(label, op) {
  const data = handleOpsData([op]);
  const gas = opGas(op) + 800_000n;
  const hash = await submitterWallet.sendTransaction({ to: ENTRYPOINT, data, gas });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const tx = await txInfo(hash, label);
  const out = { tx, receipt, success: null, revertReason: null, actualGasUsed: null, topLevelRevert: tx.status === 'reverted' };
  const h = await userOpHash(op);
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== ENTRYPOINT.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: abi.entryPoint, data: log.data, topics: log.topics });
      if (ev.args.userOpHash !== h) continue;
      if (ev.eventName === 'UserOperationEvent') { out.success = ev.args.success; out.actualGasUsed = ev.args.actualGasUsed; }
      if (ev.eventName === 'UserOperationRevertReason') out.revertReason = ev.args.revertReason;
    } catch { /* other events */ }
  }
  return out;
}

/** Simulate handleOps via eth_call to learn the top-level revert (FailedOp AA2x) before sending an expected failure. */
export async function simulateOp(op) {
  return callRevertData({ to: ENTRYPOINT, data: handleOpsData([op]), gas: opGas(op) + 800_000n }, submitter.address);
}

export const batchCallData = (calls) => encodeFunctionData({ abi: abi.account, functionName: 'executeBatch', args: [calls.map((c) => ({ target: c.target, value: c.value ?? 0n, data: c.data ?? '0x' }))] });
export const execCallData = (target, value, data = '0x') => encodeFunctionData({ abi: abi.account, functionName: 'execute', args: [target, value, data] });

// ------------------------------------------------------------------ swaps and trade authorisation
export function swapRequest({ pool, zeroForOne, amountSpecified, limit = 0n, recipient, tradeAuthorization = '0x', deadlineSeconds = 3600 }) {
  return {
    key: { currency0: pool.currency0, currency1: pool.currency1, fee: 0x800000, tickSpacing: 60, hooks: pool.hook },
    zeroForOne, amountSpecified, sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE_PLUS_1 : MAX_SQRT_PRICE_MINUS_1,
    limit, recipient, deadline: BigInt(Math.floor(Date.now() / 1000) + deadlineSeconds), tradeAuthorization,
  };
}
export const swapCallData = (tokenIn, approveAmount, req) => batchCallData([
  { target: tokenIn, data: encodeFunctionData({ abi: abi.erc20, functionName: 'approve', args: [stage1.quantumSwapRouter, approveAmount] }) },
  { target: stage1.quantumSwapRouter, data: encodeFunctionData({ abi: abi.router, functionName: 'swap', args: [req] }) },
]);

export function tradeAuthorization({ key, pool, account, zeroForOne, exactInput, amountIn, limit, recipient, nonce, deadlineSeconds = 1800, overrides = {} }) {
  const f = {
    chainId: 84532, hook: pool.hook, router: stage1.quantumSwapRouter, account, poolId: pool.poolId,
    currencyIn: zeroForOne ? pool.currency0 : pool.currency1, currencyOut: zeroForOne ? pool.currency1 : pool.currency0,
    zeroForOne, exactInput, amountIn, limit, recipient, nonce, deadline: Math.floor(Date.now() / 1000) + deadlineSeconds, ...overrides,
  };
  const sig = signPure(tradeMessage(f), key.secretKey);
  return encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }], [BigInt(f.nonce), BigInt(f.deadline), bhex(sig)]);
}

export const signFeeUpdate = ({ pool, fee, nonce, deadlineSeconds = 600, tamper = false }) => {
  const deadline = Math.floor(Date.now() / 1000) + deadlineSeconds;
  const msg = feeUpdateMessage({ chainId: 84532, hook: pool.hook, poolId: pool.poolId, publicKeyHash: pool.publicKeyHash, fee, nonce, deadline });
  const sig = signPure(msg, adminKey.secretKey);
  if (tamper) sig[1000] ^= 1;
  return { deadline, signature: bhex(sig) };
};

// ------------------------------------------------------------------ misc helpers
export const bal = (token, who) => read(token, abi.erc20, 'balanceOf', [who]);
export const ethBal = (who) => publicClient.getBalance({ address: who });
export const fmtEth = formatEther;
export function opcodeScan(code) {
  const b = hexToBytes(code); const found = new Set();
  const bad = { 0x55: 'SSTORE', 0xf4: 'DELEGATECALL', 0xf2: 'CALLCODE', 0xf0: 'CREATE', 0xf5: 'CREATE2', 0xff: 'SELFDESTRUCT' };
  for (let i = 0; i < b.length; i++) {
    const op = b[i];
    if (op >= 0x60 && op <= 0x7f) { i += op - 0x5f; continue; }
    if (bad[op]) found.add(bad[op]);
  }
  return [...found];
}
export { getAddress, keccak256, toHex, concatHex, formatEther, encodeFunctionData, decodeEventLog, bytesToHex, hexToBytes, privateKeyToAccount, signPure, erc1271Message, prepareBlob, bhex, execFileSync, writeFileSync, readFileSync, existsSync, join };

/** Find the transaction that deployed a CREATE2-proxied hook, from the saved forge broadcast records. */
export function hookDeployTx(hookAddress) {
  const dir = join(ROOT, 'broadcast/DeployGuardPoolBaseSepolia.s.sol/84532');
  for (const f of execFileSync('ls', [dir], { encoding: 'utf8' }).split('\n').filter((x) => /^run-\d+\.json$/.test(x))) {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    for (const t of j.transactions) {
      if ((t.contractAddress || '').toLowerCase() === hookAddress.toLowerCase()) return t.hash;
    }
  }
  return null;
}
