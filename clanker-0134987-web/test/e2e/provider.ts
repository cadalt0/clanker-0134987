// Injected EIP-1193 wallet for E2E tests. Requests go to Node via page.exposeFunction:
//  - accounts: the local test EOA (key from ~/.clanker-0134987/keys, never printed or sent to the page)
//  - starts on the WRONG chain (Ethereum Sepolia id) so network detection + switching are exercised
//  - eth_sendTransaction signs with the test EOA and broadcasts to Base Sepolia (refused on any other chain)
//  - message signing methods are refused (the app must never ask an EOA to sign authorizations)
import type { Page } from '@playwright/test';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createWalletClient, createPublicClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

export const KEYS = process.env.CLANKER_KEY_DIR || join(homedir(), '.clanker-0134987', 'keys');
const evm = (() => { const k = JSON.parse(readFileSync(join(KEYS, 'base-sepolia-evm.json'), 'utf8')); return k.data || k; })();
export const eoa = privateKeyToAccount(evm[0].private_key as Hex);
const RPC = 'https://sepolia.base.org';
const wallet = createWalletClient({ account: eoa, chain: baseSepolia, transport: http(RPC) });
export const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC) });

const RESULTS_DIR = join(process.cwd(), 'test/results');
const TXFILE = join(RESULTS_DIR, 'e2e-transactions.json');
function record(entry: Record<string, unknown>) {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const prior = existsSync(TXFILE) ? JSON.parse(readFileSync(TXFILE, 'utf8')) : { network: 'Base Sepolia (84532)', transactions: [] };
  prior.transactions.push({ at: new Date().toISOString(), ...entry });
  writeFileSync(TXFILE, JSON.stringify(prior, null, 2) + '\n');
}

export async function installWallet(page: Page, opts: { startChainId?: number } = {}) {
  const state = { chainId: opts.startChainId ?? 11155111, connected: false };
  await page.exposeFunction('__clankerWalletRpc', async (method: string, params: unknown[]) => {
    switch (method) {
      case 'eth_requestAccounts': state.connected = true; return [eoa.address];
      case 'eth_accounts': return state.connected ? [eoa.address] : [];
      case 'eth_chainId': return '0x' + state.chainId.toString(16);
      case 'net_version': return String(state.chainId);
      case 'wallet_switchEthereumChain': {
        const id = parseInt((params[0] as { chainId: string }).chainId, 16);
        if (id !== 84532) throw Object.assign(new Error('test wallet: only Base Sepolia is available'), { code: 4902 });
        state.chainId = id;
        await page.evaluate((h) => (window as unknown as { __clankerEmit: (e: string, v: unknown) => void }).__clankerEmit('chainChanged', h), '0x' + id.toString(16));
        return null;
      }
      case 'wallet_addEthereumChain': return null;
      case 'wallet_requestPermissions': state.connected = true; return [{ parentCapability: 'eth_accounts' }];
      case 'wallet_getPermissions': return state.connected ? [{ parentCapability: 'eth_accounts' }] : [];
      case 'wallet_revokePermissions': state.connected = false; return null;
      case 'personal_sign': case 'eth_sign': case 'eth_signTypedData_v4': case 'eth_signTypedData':
        throw Object.assign(new Error(`test wallet refuses ${method}: the app must not ask the EOA to sign messages`), { code: 4200 });
      case 'eth_sendTransaction': {
        if (state.chainId !== 84532) throw Object.assign(new Error('test wallet: not on Base Sepolia'), { code: 4901 });
        const t = params[0] as { to?: Hex; data?: Hex; value?: Hex; gas?: Hex };
        const hash = await wallet.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined, gas: t.gas ? BigInt(t.gas) : undefined, chain: baseSepolia });
        record({ hash, from: eoa.address, to: t.to, kind: 'EOA transaction (pays gas / relays only)' });
        return hash;
      }
      default: {
        const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        const body = await res.json();
        if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code, data: body.error.data });
        return body.result;
      }
    }
  });
  await page.addInitScript(() => {
    const listeners: Record<string, ((v: unknown) => void)[]> = {};
    const w = window as unknown as Record<string, unknown>;
    const provider = {
      isClankerTestWallet: true,
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        try { return await (w.__clankerWalletRpc as (m: string, p: unknown[]) => Promise<unknown>)(method, params ?? []); }
        catch (e) { const err = e as { message: string; code?: number }; throw Object.assign(new Error(err.message), { code: err.code ?? 4001 }); }
      },
      on: (e: string, f: (v: unknown) => void) => { (listeners[e] ??= []).push(f); return provider; },
      removeListener: (e: string, f: (v: unknown) => void) => { listeners[e] = (listeners[e] ?? []).filter((x) => x !== f); return provider; },
    };
    w.__clankerEmit = (e: string, v: unknown) => (listeners[e] ?? []).forEach((f) => f(v));
    w.ethereum = provider;
    const info = { uuid: '6f1b2c4e-0000-4000-8000-c1a4c3e10000', name: 'Clanker Test Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22/%3E', rdns: 'test.clanker' };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  });
  return state;
}

/** Simulate the user switching their wallet to another chain from inside the wallet. */
export async function walletChangesChain(page: Page, state: { chainId: number }, id: number) {
  state.chainId = id;
  await page.evaluate((h) => (window as unknown as { __clankerEmit: (e: string, v: unknown) => void }).__clankerEmit('chainChanged', h), '0x' + id.toString(16));
}

/** Connect through the RainbowKit modal. */
export async function connect(page: Page) {
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByText(/Clanker Test Wallet|Browser Wallet|Injected/).first().click();
  await page.getByRole('button', { name: 'EOA account menu' }).waitFor({ timeout: 60_000 });
}
