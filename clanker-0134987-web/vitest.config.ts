import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { environment: 'node', testTimeout: 120_000, hookTimeout: 300_000, include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts'] },
});
