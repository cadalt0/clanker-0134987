import { defineConfig } from '@playwright/test';

// E2E tests drive the production build against REAL Base Sepolia (no mocks). The browser wallet is an injected
// EIP-1193 provider backed by a local test EOA (test/e2e/provider.ts); it only pays gas / relays.
export default defineConfig({
  testDir: 'test/e2e',
  timeout: 420_000,
  expect: { timeout: 60_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list'], ['json', { outputFile: 'test/results/e2e-results.json' }]],
  use: { baseURL: 'http://localhost:3100', viewport: { width: 1440, height: 960 }, acceptDownloads: true, trace: 'retain-on-failure' },
  webServer: { command: 'npx next start -p 3100', url: 'http://localhost:3100', reuseExistingServer: true, timeout: 120_000 },
});
