// Import of an existing encrypted backup and the operator-only fee update, through the UI on REAL Base Sepolia.
import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { installWallet, connect, KEYS, pub } from './provider';
import { DEPLOYMENTS as D } from '../../src/config/deployments.generated';

const SHOTS = 'docs/screenshots';
test.describe.configure({ mode: 'serial' });

test('import an encrypted backup and validate it against the deployed account', async ({ page }) => {
  test.setTimeout(300_000);
  const files = readdirSync(KEYS).filter((f) => /^web-it-wallet-0x[0-9a-fA-F]{40}\.json$/.test(f)).sort((a, b) => statSync(join(KEYS, b)).mtimeMs - statSync(join(KEYS, a)).mtimeMs);
  test.skip(!files.length, 'run npm run test:integration first (it creates the backup)');
  const backup = join(KEYS, files[0]);
  const password = readFileSync(backup.replace(/\.json$/, '.password'), 'utf8');
  const account = files[0].match(/0x[0-9a-fA-F]{40}/)![0];

  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Import backup' }).click();
  await page.getByTestId('backup-file').setInputFiles(backup);
  await page.getByLabel('Backup password').fill('wrong password!!');
  await page.getByRole('button', { name: 'Decrypt and validate' }).click();
  await expect(page.getByText(/wrong password or corrupted backup/)).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Backup password').fill(password);
  await page.getByRole('button', { name: 'Decrypt and validate' }).click();
  await expect(page.getByText('deployed · on-chain key matches').first()).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: `${SHOTS}/wallet-import-validated.png`, fullPage: true });
  await page.getByRole('button', { name: 'Use' }).first().click();
  await expect(page.getByText('deployed · key verified')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(new RegExp(`${account.slice(0, 6)}…${account.slice(-4)}`)).first()).toBeVisible();
  await page.waitForTimeout(8000);
  await page.screenshot({ path: `${SHOTS}/wallet-imported-dashboard.png`, fullPage: true });
});

test('pool operator signs a fee update with ML-DSA; the EOA only relays it', async ({ page }) => {
  test.setTimeout(400_000);
  const hookAbi = [{ type: 'function', name: 'currentFee', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint24' }] }, { type: 'function', name: 'lastFeeUpdate', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] }] as const;
  const hook = D.pools.chainlink.hook as `0x${string}`;
  const last = Number(await pub.readContract({ address: hook, abi: hookAbi, functionName: 'lastFeeUpdate' }));
  const wait = last + 65 - Math.floor(Date.now() / 1000);
  if (wait > 0) await page.waitForTimeout(wait * 1000); // respect minUpdateInterval
  const current = await pub.readContract({ address: hook, abi: hookAbi, functionName: 'currentFee' });
  const next = current > 3500 ? current - 500 : current + 500;

  await installWallet(page);
  await page.goto('/pools/chainlink');
  await connect(page);
  await expect(page.getByText('Read-only')).toBeVisible();
  await page.getByRole('button', { name: 'I am the operator' }).click();
  await page.getByTestId('backup-file').setInputFiles(join(KEYS, 'base-sepolia-mldsa.json')); // plaintext CLI key file
  await expect(page.getByText('This key file is NOT encrypted')).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByLabel('New password').fill('operator-e2e-password');
  await page.getByLabel('Confirm password').fill('operator-e2e-password');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Import and encrypt' }).click();
  const enc = JSON.parse(readFileSync(await (await dl).path(), 'utf8'));
  expect(enc.encryptedSeed?.kdf).toBe('scrypt');
  expect(enc.seed).toBeUndefined();

  await expect(page.getByText('Operator key unlocked')).toBeVisible();
  await page.getByLabel('Proposed fee (pips)').fill(String(next));
  await page.getByRole('button', { name: 'Sign with ML-DSA-44 (local)' }).click();
  await expect(page.getByText('= hook.feeUpdateMessage')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('verifies locally')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/fee-operator-signed.png`, fullPage: true });
  await page.getByRole('button', { name: 'Submit via connected EOA (pays gas only)' }).click();
  await expect.poll(async () => Number(await pub.readContract({ address: hook, abi: hookAbi, functionName: 'currentFee' })), { timeout: 180_000, intervals: [3000] }).toBe(next);
  await expect(page.getByText(/Last update:/)).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: `${SHOTS}/fee-operator-applied.png`, fullPage: true });
});
