// Integration-test environment: REAL Base Sepolia (84532). The paying EOA key is read from the local key store
// (~/.clanker-0134987/keys, outside the repository) and is never printed. It only pays gas / relays; it never
// authorizes wallet operations, trades or fee updates (those are ML-DSA-44 only).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createWalletClient, http, type Hex, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { readClient } from '@/lib/chain/clients';
import { network } from '@/config/networks';

export const KEYS = process.env.CLANKER_KEY_DIR || join(homedir(), '.clanker-0134987', 'keys');
const evm = (() => { const k = JSON.parse(readFileSync(join(KEYS, 'base-sepolia-evm.json'), 'utf8')); return k.data || k; })();
export const payer = privateKeyToAccount(evm[0].private_key as Hex);
export const payerWallet = createWalletClient({ account: payer, chain: baseSepolia, transport: http(network(84532).rpcUrl) });
export const client = readClient(84532);
export const REPO = join(__dirname, '../../..');

export async function assertBaseSepolia() {
  const id = await client.getChainId();
  if (id !== 84532) throw new Error(`refusing: RPC chain ${id} is not Base Sepolia`);
}

const RESULTS = join(__dirname, '../results/integration-transactions.json');
export function recordTx(label: string, hash: Hex, extra: Record<string, unknown> = {}) {
  mkdirSync(join(__dirname, '../results'), { recursive: true });
  const prior = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, 'utf8')) : { network: 'Base Sepolia (84532)', transactions: [] };
  prior.transactions.push({ label, hash, at: new Date().toISOString(), ...extra });
  writeFileSync(RESULTS, JSON.stringify(prior, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
}

export async function sendAndWait(label: string, tx: { to: Address; data?: Hex; value?: bigint; gas?: bigint }) {
  const hash = await payerWallet.sendTransaction({ ...tx, chain: baseSepolia });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  recordTx(label, hash, { status: r.status, gasUsed: r.gasUsed, from: payer.address, kind: 'EOA transaction (pays gas only)' });
  return r;
}

export function saveSecretFile(name: string, content: string) {
  const p = join(KEYS, name);
  writeFileSync(p, content, { mode: 0o600, flag: 'wx' });
  return p;
}
