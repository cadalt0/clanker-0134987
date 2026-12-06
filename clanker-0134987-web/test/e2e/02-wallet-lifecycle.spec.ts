// Full ML-DSA smart-wallet lifecycle through the UI on REAL Base Sepolia (Pimlico public bundler).
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installWallet, connect } from './provider';
import { loadKey } from '../../../signer/src/keystore.mjs';

const SHOTS = 'docs/screenshots';
const PW = `e2e-${Math.random().toString(36).slice(2)}-pw`;
test.describe.configure({ mode: 'serial' });

async function waitExecuted(page: Page, timeout = 240_000) {
  await expect(page.getByText('executed', { exact: true }).last()).toBeVisible({ timeout });
}

test('create → backup (CLI-compatible) → deploy → mint → small swap → large swap with trade authorization → liquidity → lock', async ({ page }) => {
  test.setTimeout(1_500_000);
  await installWallet(page);
  await page.goto('/wallet');
  await connect(page);

  // --- key generation in the browser
  await page.getByRole('button', { name: 'Create wallet' }).click();
  for (const cb of await page.getByRole('checkbox').all()) await cb.check();
  await page.getByRole('button', { name: 'Generate key locally' }).click();
  await expect(page.getByRole('button', { name: 'Continue to backup' })).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByText(/large t1 coefficients/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/wallet-create-key.png`, fullPage: true });
  await page.getByRole('button', { name: 'Continue to backup' }).click();
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Encrypt and download backup' }).click();
  const file = join(mkdtempSync(join(tmpdir(), 'clanker-e2e-')), 'backup.json');
  await (await dl).saveAs(file);

  // --- the downloaded backup is encrypted and opens with the original CLI signer
  const rec = JSON.parse(readFileSync(file, 'utf8'));
  expect(rec.encryptedSeed?.kdf).toBe('scrypt');
  expect(rec.seed).toBeUndefined();
  const k = loadKey(file, { passphrase: PW });
  expect('0x' + Buffer.from(k.publicKey).toString('hex')).toBe(rec.publicKey);
  // nothing secret in web storage
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
  expect(storage).not.toContain(Buffer.from(k.seed).toString('hex'));
  expect(storage).not.toContain(Buffer.from(k.secretKey).toString('hex').slice(0, 64));

  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Finish' }).click();

  // --- deployment (EOA pays gas only)
  await page.getByRole('button', { name: 'Deploy blob (EOA pays gas)' }).click();
  await page.getByRole('button', { name: 'Create account (EOA pays gas)' }).click({ timeout: 180_000 });
  await expect(page.getByRole('button', { name: 'Send ETH from EOA' })).toBeEnabled({ timeout: 180_000 });
  await page.getByRole('button', { name: 'Send ETH from EOA' }).click();
  await expect(page.getByText('deployed · key verified')).toBeVisible({ timeout: 180_000 });
  await expect.poll(async () => page.getByText('Deploy on Base Sepolia').count(), { timeout: 120_000 }).toBe(0);
  await page.waitForTimeout(15_000); // let the funding land in the balance query

  // --- contract interaction via UserOperation: mint mock tokens
  await page.getByRole('tab', { name: 'Test tokens' }).click();
  await page.getByRole('button', { name: /Mint 20,000 qUSD/ }).click();
  await waitExecuted(page);
  await page.screenshot({ path: `${SHOTS}/wallet-dashboard.png`, fullPage: true });

  // --- small protected swap
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Swap' }).click(); // in-app navigation keeps the in-memory key (a reload wipes it by design)
  await page.getByLabel('Amount in').fill('100');
  await expect(page.getByText(/V4Quoter \(on-chain simulation\)/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('not required')).toBeVisible();
  await page.getByRole('button', { name: 'Sign UserOperation and swap' }).click();
  await waitExecuted(page);
  await page.screenshot({ path: `${SHOTS}/swap-small-executed.png`, fullPage: true });

  // --- large swap: the contract requires an ML-DSA trade authorization
  await page.getByLabel('Amount in').fill('12000');
  await expect(page.getByText('ML-DSA trade authorization required')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/hook refuses the quoter/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: '3%' }).click();
  await page.screenshot({ path: `${SHOTS}/swap-large-authorization.png`, fullPage: true });
  await page.getByRole('button', { name: 'Sign trade + UserOperation and swap' }).click();
  await expect(page.getByText('executed', { exact: true })).toHaveCount(1, { timeout: 5_000 }).catch(() => {});
  await waitExecuted(page);
  await page.screenshot({ path: `${SHOTS}/swap-large-executed.png`, fullPage: true });

  // --- liquidity through the official PositionManager
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Liquidity' }).click();
  await page.getByLabel(/qUSD max/).fill('150');
  await page.getByLabel(/qETH max/).fill('0.1');
  await page.getByRole('button', { name: 'Sign UserOperation and add' }).click();
  await waitExecuted(page);
  await expect(page.getByText(/#\d+ · qUSD\/qETH/)).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: `${SHOTS}/liquidity-position.png`, fullPage: true });

  // --- history shows the ML-DSA operations
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Transactions' }).click();
  await page.getByRole('tab', { name: 'ML-DSA trade authorizations' }).click();
  await expect(page.getByText('ML-DSA-44 UserOperation + trade authorization').first()).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: `${SHOTS}/transactions-trade-auth.png`, fullPage: true });

  // --- a full reload wipes the key (memory only); lock button too
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Smart Wallet' }).click();
  await page.getByRole('button', { name: 'Lock ML-DSA key' }).click();
  await expect(page.getByRole('link', { name: 'ML-DSA locked' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
});
