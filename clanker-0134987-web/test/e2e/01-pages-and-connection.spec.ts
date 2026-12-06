import { test, expect } from '@playwright/test';
import { installWallet, eoa, walletChangesChain, connect } from './provider';

const SHOTS = 'docs/screenshots';
const pages = [['overview', '/'], ['pools', '/pools'], ['pool-chainlink', '/pools/chainlink'], ['swap', '/swap'], ['liquidity', '/liquidity'], ['transactions', '/transactions'], ['security', '/security']] as const;

test('every page renders real on-chain data', async ({ page }) => {
  for (const [name, path] of pages) {
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    if (name === 'overview') await expect(page.getByText(/1 qETH = [\d,]+\.\d+ qUSD/).first()).toBeVisible();
    if (name === 'pool-chainlink') await expect(page.getByText('Read-only')).toBeVisible();
    if (name === 'security') await expect(page.getByText('ML-DSA-44 verifier code hash')).toBeVisible();
    if (name === 'transactions') await expect(page.getByText(/ML-DSA-44 UserOperation/).first()).toBeVisible();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  }
});

test('fee management controls are hidden from non-operators', async ({ page }) => {
  await page.goto('/pools/chainlink');
  await expect(page.getByText('Only the pool’s ML-DSA operator can change the fee')).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign with ML-DSA-44/ })).toHaveCount(0);
});

test('EOA connection, wrong-network detection, switching, account menu, disconnect', async ({ page }) => {
  const st = await installWallet(page, { startChainId: 11155111 });
  await page.goto('/');
  await connect(page);
  await walletChangesChain(page, st, 11155111); // user moves the wallet to Ethereum Sepolia
  await expect(page.getByText(/clanker-0134987 runs on Base Sepolia \(84532\) only/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/wrong-network.png` });
  await page.getByRole('button', { name: 'Switch to Base Sepolia' }).click();
  await expect(page.getByText(/runs on Base Sepolia \(84532\) only/)).toHaveCount(0);
  await page.getByRole('button', { name: 'EOA account menu' }).click();
  await expect(page.getByText(eoa.address)).toBeVisible();
  await expect(page.getByText(/never used to authorize ML-DSA/)).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/account-menu.png` });
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeVisible();
});
