import type { NextConfig } from 'next';

// Content-Security-Policy: the app talks only to the configured RPC / logs RPC / bundler endpoints and wallet
// connectors. No analytics, no third-party scripts, no backend.
const rpcHosts = [
  process.env.NEXT_PUBLIC_RPC_URL || 'https://sepolia.base.org',
  process.env.NEXT_PUBLIC_LOGS_RPC_URL || 'https://base-sepolia-rpc.publicnode.com',
  process.env.NEXT_PUBLIC_BUNDLER_URL || 'https://public.pimlico.io',
].map((u) => new URL(u).origin);

const csp = [
  "default-src 'self'",
  `connect-src 'self' ${rpcHosts.join(' ')} https://*.walletconnect.com wss://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.org https://*.coinbase.com wss://*.coinbase.com`,
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "frame-src https://verify.walletconnect.com https://verify.walletconnect.org https://keys.coinbase.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['pino-pretty', 'lokijs', 'encoding'],
  turbopack: {
    resolveAlias: Object.fromEntries(
      ['@x402/core/client', '@x402/evm', '@x402/evm/exact/client', '@x402/evm/upto/client', '@x402/svm/exact/client'].map((m) => [m, './src/stubs/unavailable.js']),
    ),
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
      ],
    }];
  },
};
export default config;
